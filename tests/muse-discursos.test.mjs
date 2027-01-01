import test from 'node:test';
import assert from 'node:assert/strict';
import { executarDiscursoMuse } from '../app/lib/muse-discursos.js';
import { acessoMuse } from '../app/lib/muse-server.js';
import { GET } from '../app/muse-openapi.json/route.js';

test('Muse oferece as ações de cadastro apenas com a permissão de discursos públicos', async () => {
  const semAcesso = await acessoMuse(null, { super_admin: true, escopos: ['designacoes'] });
  assert.equal(semAcesso.acoes, undefined);
  const acesso = await acessoMuse(null, { super_admin: true, escopos: ['registrar_discursos'] });
  const spec = await (await GET(new Request('https://example.test/muse-openapi.json'))).json();
  assert.deepEqual(acesso.consultas, []);
  assert.deepEqual(acesso.acoes, ['preparar', 'confirmar'].map(etapa =>
    spec.paths['/api/muse/v1/discursos/' + etapa].post.operationId));
});

test('prévia resolve tema e presidente, grava uma vez após confirmação e impede discurso duplicado', async () => {
  const hoje = '2030-01-01';
  const data = '2030-01-05';
  let proposta, cadastrado, auditorias = 0;
  const db = { async query(sql, args) {
    if (sql.includes('FROM reunioes_registro')) return { rows: [{ id: 7, data, tipo: 'Fim de Semana' }] };
    if (sql.includes('FROM discursos_publicos')) return { rows: cadastrado ? [cadastrado] : [] };
    if (sql.includes('FROM temas_discursos')) return { rows: [{ tema: 'Tema de exemplo' }] };
    if (sql.includes('FROM publicadores')) return { rows: [{ id: 9, nome_completo: 'Presidente Fictício', nome_chamado: 'Exemplo' }] };
    if (sql.includes('UPDATE muse_piloto')) {
      proposta = JSON.parse(args[0]);
      return { rows: [] };
    }
    if (sql.includes('INSERT INTO discursos_publicos')) {
      assert.deepEqual(args, [data, 'Orador Fictício', 'Tema de exemplo', 42, 'Congregação de exemplo', 9, 7]);
      cadastrado = { id: 1 };
      return { rows: [cadastrado] };
    }
    if (sql.includes('INSERT INTO auditoria_logs')) auditorias += 1;
    else assert.match(sql, /configuracoes_gerais|eventos_especiais|CREATE TABLE IF NOT EXISTS auditoria_logs/);
    return { rows: [] };
  } };
  const pedido = { data, orador: 'Orador Fictício', numeroTema: 25, cantico: 42, congregacao: 'Congregação de exemplo', presidente: 'exemplo' };
  const [statusPrevia, previa] = await executarDiscursoMuse(db, 12, pedido, null, false, hoje);
  assert.equal(statusPrevia, 200);
  assert.equal(previa.confirmada, false);
  assert.equal(previa.presidente, 'Presidente Fictício');
  assert.equal(previa.tema, 'Tema de exemplo');
  assert.equal(cadastrado, undefined);
  const confirmar = { propostaId: previa.propostaId, confirmar: true };
  const [status, salvo] = await executarDiscursoMuse(db, 12, confirmar, proposta, true, hoje);
  assert.equal(status, 200);
  assert.equal(salvo.confirmada, true);
  assert.deepEqual(await executarDiscursoMuse(db, 12, confirmar, proposta, true, hoje), [200, salvo]);
  assert.equal(auditorias, 1);
  assert.equal((await executarDiscursoMuse(db, 12, pedido, null, false, hoje))[0], 409);
});
