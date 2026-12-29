// Executar com node --env-file=.env.local tests/muse.integration.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import pg from 'pg';
import { loadRoute } from './helpers/load-source.mjs';
import * as muse from '../app/lib/muse.js';
import * as server from '../app/lib/muse-server.js';

const db = new pg.Client({ connectionString: process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL.replace('-pooler.', '.') });
await db.connect();
try {
  await db.query('SET search_path TO pg_temp');
  await db.query('CREATE TEMP TABLE acessos_app(publicador_id int PRIMARY KEY, super_admin boolean)');
  await db.query('INSERT INTO acessos_app VALUES (1,true), (2,false)');
  const sql = readFileSync(new URL('../scripts/sql/adicionar-muse.sql', import.meta.url), 'utf8').replaceAll('CREATE TABLE', 'CREATE TEMP TABLE');
  await db.query(sql);
  await db.query('UPDATE acessos_app SET super_admin = true');
  await db.query(sql);
  let id = 1;
  const deps = {
    ...server, ...muse, randomBytes, getUserIdFromRequest: () => id,
    poolMuse: { connect: async () => ({ query: db.query.bind(db), release() {} }) },
    executarConsultaAssistente: async (client, permissoes, plano) => {
      assert.equal((await client.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on');
      assert.equal(permissoes.actions.s21_visualizar, false);
      assert.equal(plano.acao, 'designacoes');
      return { texto: 'Resultado [Escala](/admin/designacoes?highlight=1)', interno: true };
    },
  };
  const admin = loadRoute('../../app/api/admin/muse/route.js', deps);
  const api = loadRoute('../../app/api/muse/v1/consulta/route.js', deps);
  const req = (method, dados, chave) => new Request('https://example.test/', { method, headers: {
    'Content-Type': 'application/json', 'X-Muse-Config': '1', Authorization: 'Bearer ' + chave,
  }, body: JSON.stringify(dados) });
  const criar = () => admin.POST(req('POST', { escopos: ['designacoes'] }));
  id = 2;
  assert.equal((await criar()).status, 403);
  assert.equal((await admin.GET(req('GET'))).status, 403);
  assert.equal((await admin.DELETE(req('DELETE'))).status, 403);
  id = 1;
  const ativacao = await criar();
  assert.equal(ativacao.status, 200);
  const { chave } = await ativacao.json();
  assert.equal((await criar()).status, 409);
  assert.equal((await (await admin.GET(req('GET'))).text()).includes(chave), false);
  const consulta = (operacao, token = chave) => api.POST(req('POST', {
    operacao, inicio: '2030-01-07', fim: '2030-01-31',
  }, token));
  assert.equal((await consulta('designacoes', 'invalida')).status, 401);
  assert.equal((await consulta('assistencia')).status, 403);
  assert.equal((await consulta('editar')).status, 400);
  assert.deepEqual(await (await consulta('designacoes')).json(), { operacao: 'designacoes', texto: 'Resultado' });
  await db.query('UPDATE acessos_app SET super_admin = false WHERE publicador_id = 1');
  assert.equal((await consulta('designacoes')).status, 401);
  await db.query('UPDATE acessos_app SET super_admin = true');
  await db.query("UPDATE muse_piloto SET consultas = 30, minuto = date_trunc('minute', now())");
  assert.equal((await consulta('designacoes')).status, 429);
  await db.query('UPDATE muse_piloto SET expira_em = now()');
  assert.equal((await consulta('designacoes')).status, 401);
  const nova = await (await criar()).json();
  assert.equal((await consulta('designacoes')).status, 401);
  assert.equal((await admin.DELETE(req('DELETE'))).status, 200);
  assert.equal((await consulta('designacoes', nova.chave)).status, 401);
  assert.deepEqual((await db.query('SELECT evento FROM muse_auditoria ORDER BY id')).rows.map(x => x.evento),
    ['ativacao', 'assistencia', 'invalida', 'designacoes', 'limite', 'ativacao', 'revogacao']);
  console.log('Muse — integração com PostgreSQL concluída em tabelas temporárias.');
} finally { await db.end(); }
