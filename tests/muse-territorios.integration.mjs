import assert from 'node:assert/strict';
import pg from 'pg';
import { executarTerritorioMuse } from '../app/lib/muse-territorios.js';
import { consultarTerritorios } from '../app/lib/assistente/territorios.js';
import { mutateFieldService } from '../app/lib/field-service-server.js';
import { fieldToday } from '../app/lib/field-status.js';
import { escoposTerritorio } from '../app/lib/muse.js';

const db = new pg.Client({ connectionString: process.env.POSTGRES_URL });
await db.connect();
try {
  await db.query('BEGIN');
  await db.query('SELECT pg_advisory_xact_lock(73428191)');
  await db.query('CREATE TEMP TABLE muse_piloto(publicador_id int, proposta jsonb) ON COMMIT DROP');
  const [owner, other] = (await db.query("SELECT id,nome_completo FROM publicadores WHERE nome_completo IS NOT NULL AND grupo_id IN (SELECT id FROM grupos WHERE ativo) ORDER BY id LIMIT 2")).rows;
  await db.query('INSERT INTO muse_piloto VALUES ($1,null)', [owner.id]);
  const { rows: [t] } = await db.query('INSERT INTO campo_territorios (numero) SELECT max(numero)+1 FROM campo_territorios RETURNING id,numero');
  await mutateFieldService(db, { entity: 'saidas', action: 'save', record: { modalidade: 'territorio', data: '2001-01-01', horario: '04:27',
    dirigente_publicador_id: owner.id, territorios: [t.id] } });
  const numero = t.numero;
  const consultar = visao => consultarTerritorios(db, { visao, numero }, fieldToday());
  const executar = async (pedido, escopos = escoposTerritorio) => {
    const [{ proposta }] = (await db.query('SELECT proposta FROM pg_temp.muse_piloto')).rows;
    return executarTerritorioMuse(db, owner.id, pedido, proposta, !!pedido.propostaId, [], { territorios: escopos });
  };
  const preparar = async dados => {
    const [status, previa] = await executar({ numero, ...dados });
    assert.equal(status, 200);
    assert.equal(previa.confirmada, false);
    return { propostaId: previa.propostaId, confirmar: true };
  };
  assert.equal((await consultar('atrasados')).paginacao.total, 1);
  const lembrete = await preparar({ acao: 'lembrar' });
  assert.equal((await executar(lembrete, ['transferir_campo']))[0], 403);
  assert.equal((await executar(lembrete))[2].length, 1);
  assert.equal((await executar(lembrete))[2], undefined);
  await assert.rejects(preparar({ acao: 'lembrar' }), /hoje/);
  const parcial = await preparar({ acao: 'resultado', resultado: 'parcial', observacoes: 'Falta a quadra 2' });
  await db.query('UPDATE campo_designacoes SET lembrete_manual=null WHERE territorio_id=$1', [t.id]);
  assert.equal((await executar(parcial))[0], 409);
  assert.equal((await executar(await preparar({ acao: 'resultado', resultado: 'parcial', observacoes: 'Falta a quadra 2' })))[0], 200);
  assert.equal((await consultar('parciais')).paginacao.total, 1);
  assert.equal((await executar(await preparar({ acao: 'transferir', responsavel: other.nome_completo })))[0], 200);
  assert.equal((await executar(await preparar({ acao: 'resultado', resultado: 'concluido' })))[0], 200);
  assert.equal((await consultar('pendencias')).paginacao.total, 0);
  assert.equal((await consultar('disponiveis')).paginacao.total, 1);
  assert.equal((await consultar('historico')).paginacao.total, 2);
  console.log('JJ · permissões, lembrete, repetição, prévia desatualizada, parcial, transferência e conclusão OK');
} finally {
  await db.query('ROLLBACK');
  await db.end();
}
