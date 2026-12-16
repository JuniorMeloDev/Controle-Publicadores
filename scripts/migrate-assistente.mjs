import nextEnv from '@next/env';
import pg from 'pg';
import { readFile } from 'node:fs/promises';
import { criarTabelaRegras } from '../app/lib/assistente/regras.js';
import { criarTabelaAnexos } from '../app/lib/assistente/conversas.js';

nextEnv.loadEnvConfig(process.cwd());
const connectionString = process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL;
if (!connectionString) throw new Error('Configure POSTGRES_URL_NON_POOLING ou POSTGRES_URL.');

const pool = new pg.Pool({ connectionString });
try {
  const sql = await readFile(new URL('./sql/adicionar-assistente.sql', import.meta.url), 'utf8');
  await pool.query(sql);
  await criarTabelaAnexos(pool);
  await criarTabelaRegras(pool);
  console.log('Tabelas do Assistente prontas.');
} catch (error) {
  console.error('Falha na migração do Assistente. Código:', error.code || error.name);
  process.exitCode = 1;
} finally {
  await pool.end();
}
