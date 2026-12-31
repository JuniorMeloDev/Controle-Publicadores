import test from 'node:test';
import assert from 'node:assert/strict';
import { planoMuse, escoposValidos, escoposMuse } from '../app/lib/muse.js';
import { canAccessRoute } from '../app/lib/route-access.js';
import { GET } from '../app/muse-openapi.json/route.js';
import { lerPedidoMuse } from '../app/lib/muse-server.js';

const periodo = { inicio: '2030-01-01', fim: '2030-01-31' };
const plano = dados => planoMuse({ ...periodo, ...dados }, '2030-01-01');

test('Muse restringe configuração a super admin e escopos explícitos', () => {
  for (const method of ['GET', 'PUT']) {
    for (const isSuperAdmin of [false, true]) {
      assert.equal(canAccessRoute({ isSuperAdmin, permissions: {} }, '/api/admin/muse/acessos', method), isSuperAdmin);
    }
  }
  for (const method of ['GET', 'POST', 'PATCH', 'DELETE']) {
    for (const isSuperAdmin of [false, true]) {
      assert.equal(canAccessRoute({ isSuperAdmin, permissions: {} }, '/api/admin/muse', method), isSuperAdmin);
    }
  }
  for (const lista of [[], ['designacoes', 'designacoes'], ['constructor'], ['editar'], [null]]) assert.equal(escoposValidos(lista), false);
});

test('Muse não descarta filtros desconhecidos nem assume escopo maior', () => {
  for (const dados of [
    { operacao: 'designacoes', pagina: 0 }, { operacao: 'confirmacoes', pagina: 1.5 },
    { operacao: 'assistencia', pagina: 1 }, { operacao: 'designacoes', pagina: '2' },
    { operacao: 'assistencia', pessoa: 'Pessoa Fictícia' }, { operacao: 'horas', modo: 'lista', grupo: 'todos' },
    { operacao: 'horas', grupo: 'regular', modo: 'total', inicio: '2030-01-02' },
    { operacao: 'designacoes', parte: '...' }, { operacao: 'confirmacoes', estado: 'qualquer' },
    { operacao: 'confirmacoes', inicio: '2029-12-31' }, { operacao: 'designacoes', fim: '2030-03-05' },
    { operacao: 'assistencia', fim: '2030-02-30' }, { operacao: 'designacoes', acao: 'substitutos' },
    { operacao: 'toString' }, { operacao: 'horas', grupo: 'todos' },
  ]) assert.match(plano(dados).erro, /\?/);
  assert.equal(plano({ operacao: 'designacoes', pessoa: 'Pessoa Fictícia' }).pessoa, 'Pessoa Fictícia');
  assert.equal(plano({ operacao: 'confirmacoes', estado: 'pendentes' }).estado, 'pendentes');
  assert.equal(plano({ operacao: 'assistencia' }).fim, '2030-01-01');
  assert.deepEqual(plano({ operacao: 'horas', grupo: 'regular', modo: 'total' }),
    { acao: 'horas-servico', periodo, grupo: 'regular', modo: 'total' });
});

test('sininho não aceita destinatário, datas nem cursores inválidos', () => {
  const pedido = extra => planoMuse({ operacao: 'avisos_recusas', ...extra }, '2030-01-01');
  assert.equal(pedido({}).apos, undefined);
  assert.equal(pedido({ apos: '9007199254740993' }).apos, '9007199254740993');
  for (const dados of [{ destinatario_id: 2 }, periodo, { apos: -1 }, { apos: null }, { apos: '9223372036854775808' }])
    assert.ok(pedido(dados).erro);
});

test('OpenAPI separa leitura, prévia e confirmação e o corpo é limitado', async () => {
  const spec = await (await GET(new Request('https://example.test/muse-openapi.json'))).json();
  assert.deepEqual(Object.keys(spec.paths).sort(), ['/api/muse/v1/campo/confirmar', '/api/muse/v1/campo/preparar', '/api/muse/v1/consulta', '/api/muse/v1/presencas/abrir', '/api/muse/v1/presencas/confirmar', '/api/muse/v1/presencas/preparar', '/api/muse/v1/substituicoes/confirmar', '/api/muse/v1/substituicoes/preparar', '/api/muse/v1/substituicoes/sugerir', '/api/muse/v1/territorios/confirmar', '/api/muse/v1/territorios/preparar', '/api/muse/v1/vida-ministerio/confirmar']);
  assert.equal(spec.paths['/api/muse/v1/substituicoes/sugerir'].post.operationId, 'sugerirSubstitutos');
  const schema = spec.paths['/api/muse/v1/consulta'].post.requestBody.content['application/json'].schema;
  assert.deepEqual(schema.oneOf.map(op => op.properties.operacao.enum[0]), ['acesso', ...Object.keys(escoposMuse).filter(op => !['registrar_resultado_campo','transferir_campo','lembrar_campo'].includes(op) && op !== 'editar_campo' && op !== 'substituir' && op !== 'gravar_vida_ministerio' && op !== 'registrar_presencas' && op !== 'registrar_visitantes')]);
  assert.ok(plano({ operacao: 'substituir' }).erro);
  assert.ok(plano({ operacao: 'gravar_vida_ministerio' }).erro);
  assert.equal(escoposValidos(['gravar_vida_ministerio']), false);
  assert.equal(escoposValidos(['sugerir_vida_ministerio', 'gravar_vida_ministerio']), true);
  assert.equal(escoposValidos(['acesso']), false);
  const req = new Request('https://example.test', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ pessoa: 'a'.repeat(4096) }) });
  assert.equal(await lerPedidoMuse(req), null);
});

test('a prévia de Vida e Ministério recebe apenas o período e exige permissão própria', async () => {
  const operacao = 'sugerir_vida_ministerio';
  assert.deepEqual(plano({ operacao }), { acao: 'vida_ministerio', ...periodo });
  assert.ok(plano({ operacao, fim: '2030-02-01' }).erro);
  assert.ok(plano({ operacao, gravar: true }).erro);
  assert.ok(planoMuse({ operacao, ...periodo }, '2030-02-01').erro);
  const { acessoMuse } = await import('../app/lib/muse-server.js');
  const titular = { super_admin: true, escopos: ['designacoes'] };
  assert.ok(!(await acessoMuse(null, titular)).consultas.includes(operacao));
  titular.escopos.push(operacao);
  assert.ok((await acessoMuse(null, titular)).consultas.includes(operacao));
});
