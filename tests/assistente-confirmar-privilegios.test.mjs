import assert from 'node:assert/strict';
import test from 'node:test';
import jwt from 'jsonwebtoken';
import { loadModule, loadRoute } from './helpers/load-source.mjs';

const { gravarAtribuicaoMecanica } = await loadModule('../../app/lib/mechanical-assignment-save.js');
const { aplicarAlteracoesDaPrevia, criarComprovantePrevia, verificarComprovantePrevia, correspondePrevia } = await import('../app/lib/assistente/confirmacao-privilegios.js');
const { podeConsultar } = await import('../app/lib/assistente/politica.js');
const { bloquearRegrasDoResponsavel } = await import('../app/lib/assistente/regras.js');
const { canAccessRoute } = await import('../app/lib/route-access.js');

const semAcesso = { pages: { assistente: true } };
const permissoes = { pages: { assistente: true, designacoes: true }, actions: { privilegios_mecanicos_editar: true } };
const previa = {
  inicio: '2030-01-07', fim: '2030-01-13',
  vagas: [
    { reuniaoId: 1, tipoId: 2, publicadorId: 11, data: '2030-01-09', privilegio: 'Volante', nome: 'Aninha', situacao: 'Sugestão' },
    { reuniaoId: 1, tipoId: 3, publicadorId: 12, privilegio: 'Indicador Interno', nome: 'Beto', situacao: 'Já na escala' },
    { reuniaoId: 1, tipoId: 4, publicadorId: null, privilegio: 'Indicador Externo', nome: '—', situacao: 'Sem candidato' },
  ],
};
process.env.JWT_SECRET = 'jwt-exclusivo-do-teste';
const comprovante = criarComprovantePrevia(previa, 7);

test('a confirmação exige permissões de Assistente e Privilégios Mecânicos', () => {
  const path = '/api/admin/assistente/confirmar-privilegios';
  assert.equal(canAccessRoute({ permissions: permissoes }, path, 'POST'), true);
  assert.equal(canAccessRoute({ permissions: permissoes }, path, 'GET'), false);
  assert.equal(canAccessRoute({ permissions: semAcesso }, path, 'POST'), false);
  assert.equal(canAccessRoute({ permissions: { ...semAcesso, actions: permissoes.actions } }, path, 'POST'), false);
  assert.equal(canAccessRoute({ permissions: { actions: permissoes.actions } }, path, 'POST'), false);
});

test('a prévia é assinada, ligada à conta e expira', () => {
  assert.equal(verificarComprovantePrevia(comprovante, 8), null);
  assert.equal(verificarComprovantePrevia(comprovante + 'X', 7), null);
  assert.ok(correspondePrevia(previa, verificarComprovantePrevia(comprovante, 7)));
  const expirado = jwt.sign({ semana: previa.inicio, assinatura: 'a'.repeat(64) }, process.env.JWT_SECRET, {
    subject: '7', audience: 'assistente:confirmar-privilegios', expiresIn: -1,
  });
  assert.equal(verificarComprovantePrevia(expirado, 7), null);
});

test('uma troca só é confirmada quando respeita o intervalo entre privilégios de semanas vizinhas', () => {
  const [vaga] = previa.vagas;
  const duasSemanas = { vagas: [vaga, { ...vaga, reuniaoId: 2, data: '2030-01-16', publicadorId: 18 }] };
  const edicao = {
    elegiveis: { 2: [11, 15, 16, 18] },
    ocupados: { '2030-01-07': [], '2030-01-14': [] },
    semanasMecanicas: { '2029-12-31': ['15'] },
  };
  const trocar = publicadorId => aplicarAlteracoesDaPrevia(duasSemanas, edicao,
    [{ reuniaoId: 1, tipoId: 2, publicadorId }]);
  assert.match(trocar(15).erro, /semanas consecutivas/);
  assert.match(trocar(18).erro, /semanas consecutivas/);
  assert.deepEqual(trocar(16).vagas.map(item => item.publicadorId), [16, 18]);
});

function handler({ atual = previa, acesso = permissoes, userId = 7, conflito = false, falhaAuditoria = false, negado } = {}) {
  const comandos = [];
  const auditoria = [];
  let conectou = false;
  const client = {
    async query(sql, params) {
      comandos.push({ sql, params });
      return { rowCount: sql.startsWith('INSERT') && conflito ? 0 : 1 };
    },
    release() { comandos.push({ sql: 'RELEASE' }); },
  };
  const route = loadRoute('../../app/api/admin/assistente/confirmar-privilegios/route.js', {
    Pool: class { connect() { conectou = true; return client; } },
    authorizeRequest: async () => negado,
    getUserIdFromRequest: () => userId,
    responsavelDasRegrasDoAssistente: async () => 3,
    getUserAccess: async () => ({ permissions: acesso }),
    todayInBrazil: () => '2030-01-08',
    podeConsultar, aplicarAlteracoesDaPrevia, correspondePrevia, verificarComprovantePrevia, gravarAtribuicaoMecanica, bloquearRegrasDoResponsavel,
    executarConsultaAssistente: async (_client, _permissions, plano, hoje, options) => {
      assert.equal(plano.inicio, previa.inicio);
      assert.equal(plano.fim, previa.fim);
      assert.equal(options.bloquearReunioes, true);
      assert.equal(options.responsavelId, 3);
      assert.equal(hoje, '2030-01-08');
      return { previa: atual, edicao: { elegiveis: { 2: [11, 12, 15] }, ocupados: { '2030-01-07': ['12'] } } };
    },
    registerAuditLog: async (_client, registro) => {
      if (falhaAuditoria) throw new Error('Falha simulada.');
      auditoria.push(registro);
    },
  });
  return {
    comandos, auditoria, conectou: () => conectou,
    confirmar: (body = { comprovante }) => route.POST(new Request('https://local.test/api/admin/assistente/confirmar-privilegios', {
      method: 'POST', body: JSON.stringify(body),
    })),
  };
}

test('confirma apenas as vagas sugeridas pelo servidor e audita o responsável na mesma transação', async () => {
  const route = handler();
  const response = await route.confirmar({ comprovante, vagas: [{ reuniaoId: 2, tipoId: 2, publicadorId: 999 }] });
  assert.equal(response.status, 200);
  assert.equal(response.body.total, 1);
  assert.equal(route.comandos[0].sql, 'BEGIN');
  assert.ok(route.comandos.some(query => query.sql.includes('FOR NO KEY UPDATE') && query.params[0] === 3));
  const inserts = route.comandos.filter(query => query.sql.startsWith('INSERT'));
  assert.deepEqual(inserts.map(query => query.params), [[1, 2, 11]]);
  assert.match(inserts[0].sql, /WHERE reunioes_privilegios.publicador_id IS NULL/);
  assert.ok(route.comandos.some(query => query.sql.includes('volante_id IS NULL')));
  assert.ok(route.comandos.some(query => query.sql === 'COMMIT'));
  assert.equal(route.auditoria[0].userId, 7);
  assert.equal(route.auditoria[0].details.origem, 'assistente');
});

test('confirma uma troca válida e rejeita uma pessoa ocupada ou uma vaga já salva', async () => {
  const route = handler();
  const response = await route.confirmar({ comprovante, alteracoes: [{ reuniaoId: 1, tipoId: 2, publicadorId: 15 }] });
  assert.equal(response.status, 200);
  assert.deepEqual(route.comandos.filter(query => query.sql.startsWith('INSERT')).map(query => query.params), [[1, 2, 15]]);
  for (const alteracao of [
    { reuniaoId: 1, tipoId: 2, publicadorId: 12 },
    { reuniaoId: 1, tipoId: 2, publicadorId: 999 },
    { reuniaoId: 1, tipoId: 3, publicadorId: 15 },
  ]) {
    const tentativa = handler();
    assert.equal((await tentativa.confirmar({ comprovante, alteracoes: [alteracao] })).status, 422);
    assert.ok(!tentativa.comandos.some(query => query.sql.startsWith('INSERT')));
  }
});

test('aceita a troca de duas sugestões quando a escolha final é elegível para as duas vagas', () => {
  const duas = { ...previa, vagas: [...previa.vagas, {
    reuniaoId: 1, tipoId: 5, publicadorId: 15, data: '2030-01-09', privilegio: 'Microfone', situacao: 'Sugestão',
  }] };
  const edicao = { elegiveis: { 2: [11, 15], 5: [11, 15] }, ocupados: { '2030-01-07': ['12'] } };
  const alteracoes = [{ reuniaoId: 1, tipoId: 2, publicadorId: 15 }, { reuniaoId: 1, tipoId: 5, publicadorId: 11 }];
  assert.deepEqual(aplicarAlteracoesDaPrevia(duas, edicao, alteracoes).vagas.map(vaga => vaga.publicadorId), [15, 11]);
  assert.match(aplicarAlteracoesDaPrevia(duas, edicao, alteracoes.slice(0, 1)).erro, /mais de uma designação/);
});

test('expiração, outra conta, revogação e escala modificada impedem gravações', async () => {
  const mudanca = { ...previa, vagas: previa.vagas.map((vaga, i) => i ? vaga : { ...vaga, publicadorId: 17 }) };
  const casos = [
    [handler({ userId: 8 }), 409],
    [handler({ negado: { status: 403 } }), 403],
    [handler({ acesso: semAcesso }), 403],
    [handler({ atual: mudanca }), 409],
    [handler({ atual: null }), 409],
  ];
  for (const [route, status] of casos) {
    assert.equal((await route.confirmar()).status, status);
    assert.ok(!route.comandos.some(query => /^(INSERT|UPDATE|COMMIT)/.test(query.sql)));
    assert.equal(route.auditoria.length, 0);
  }
  assert.equal(casos[0][0].conectou(), false);
});

test('vaga ocupada ou falha na auditoria reverte a confirmação', async () => {
  for (const [options, status] of [[{ conflito: true }, 409], [{ falhaAuditoria: true }, 500]]) {
    const route = handler(options);
    assert.equal((await route.confirmar()).status, status);
    assert.equal(route.comandos.at(-2).sql, 'ROLLBACK');
    assert.equal(route.comandos.some(query => query.sql === 'COMMIT'), false);
  }
});
