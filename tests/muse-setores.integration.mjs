// node --env-file=.env.local tests/muse-setores.integration.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Pool } from '@neondatabase/serverless';
import { administrarSetores, setoresPessoais } from '../app/lib/muse-setores.js';
import { canAccessRoute } from '../app/lib/route-access.js';

assert.equal(canAccessRoute({ isSuperAdmin: false }, '/api/admin/muse/setores', 'POST'), false);
assert.equal(canAccessRoute({ isSuperAdmin: false }, '/api/admin/muse/meus-setores', 'POST'), true);
assert.equal(canAccessRoute(null, '/api/admin/muse/meus-setores', 'GET'), false);

const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
const db = await pool.connect();
try {
  await db.query('BEGIN');
  await db.query('SET LOCAL search_path = pg_temp');
  await db.query(`
    CREATE TEMP TABLE publicadores(id int PRIMARY KEY,nome_completo text,nome_chamado text,grupo_id int);
    CREATE TEMP TABLE grupos(id int,ativo boolean);
    CREATE TEMP TABLE acessos_app(publicador_id int,super_admin boolean,permissoes jsonb);
    CREATE TEMP TABLE muse_piloto(publicador_id int);
    CREATE TEMP TABLE muse_acessos_planejados(publicador_id int,recursos text[],revisao int);
    CREATE TEMP TABLE designacoes_recusas_responsaveis(publicador_id int,origem text);
    INSERT INTO publicadores(id,nome_completo) VALUES(1,'Admin'),(2,'Ana'),(3,'Bia');
    INSERT INTO acessos_app VALUES(1,true,'{}'),(2,false,'{"pages":{"reunioes":true}}'),(3,false,'{}');
    INSERT INTO muse_piloto VALUES(1);
  `);
  const sql = readFileSync(new URL('../scripts/sql/adicionar-muse-setores.sql', import.meta.url), 'utf8');
  await db.query(sql.replace('BEGIN;', '').replace('COMMIT;', '').replaceAll('CREATE TABLE', 'CREATE TEMP TABLE'));
  const admin = dados => administrarSetores(db, 1, dados);
  const ativar = (codigo, id = 2) => setoresPessoais(db, id, { codigo });
  const novo = { acao: 'criar', nome: 'Som', membros: [2], recursos: ['consultar_presencas', 'registrar_presencas'] };
  await assert.rejects(administrarSetores(db, 2, novo), { statusMuse: 403 });
  const { codigo, setores: [perfil] } = await admin(novo);
  await assert.rejects(ativar(codigo, 3), { statusMuse: 400 });
  assert.deepEqual((await ativar(codigo.toLowerCase())).recursos, ['consultar_presencas']);
  const renovado = await admin({ ...perfil, acao: 'renovar' });
  await assert.rejects(ativar(codigo), { statusMuse: 400 });
  await assert.rejects(admin({ ...perfil, acao: 'editar' }), { statusMuse: 409 });
  assert.deepEqual(renovado.setores[0].ativos, [2]);
  const segundo = await admin({ ...novo, nome: 'Campo' });
  assert.equal((await ativar(segundo.codigo)).setores.length, 2);
  await admin({ ...renovado.setores[0], acao: 'editar', membros: [] });
  await assert.rejects(ativar(renovado.codigo), { statusMuse: 400 });
  assert.equal((await setoresPessoais(db, 2)).setores.length, 1);
  await admin({ ...segundo.setores.find(s => s.nome === 'Campo'), acao: 'excluir' });
  assert.deepEqual((await setoresPessoais(db, 2)).setores, []);
  console.log('Perfis e códigos do Muse verificados.');
} finally {
  await db.query('ROLLBACK');
  db.release();
  await pool.end();
}
