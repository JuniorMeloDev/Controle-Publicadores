export async function prepararCadastroDeEstudantes(client) {
  const { rows } = await client.query("SELECT to_regclass('estudantes_vida_ministerio') AS tabela");
  if (rows[0]?.tabela) return;
  await client.query('BEGIN');
  try {
    await client.query("SELECT pg_advisory_xact_lock(hashtext('estudantes_vida_ministerio/schema'))");
    await client.query(`CREATE TABLE IF NOT EXISTS estudantes_vida_ministerio (
      id INTEGER GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      nome_completo VARCHAR(255) NOT NULL,
      nome_chamado VARCHAR(255) NOT NULL,
      publicador_id INTEGER UNIQUE REFERENCES publicadores(id) ON DELETE SET NULL,
      convertido_em TIMESTAMPTZ
    )`);
    await client.query(`CREATE UNIQUE INDEX IF NOT EXISTS estudantes_vida_ministerio_nome_ativo
      ON estudantes_vida_ministerio (LOWER(nome_completo)) WHERE convertido_em IS NULL`);
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    throw error;
  }
}

export async function listarEstudantesAtivos(client) {
  const { rows } = await client.query(`SELECT id, nome_completo, nome_chamado FROM estudantes_vida_ministerio
    WHERE convertido_em IS NULL ORDER BY nome_completo, id`);
  return rows;
}

export async function localizarEstudantesPorNome(client, nomes) {
  if (!nomes.length) return [];
  const { rows: [registro] } = await client.query("SELECT to_regclass('estudantes_vida_ministerio') AS tabela");
  if (!registro?.tabela) return [];
  const { rows } = await client.query(`SELECT id, nome_completo, nome_chamado FROM estudantes_vida_ministerio
    WHERE convertido_em IS NULL AND LOWER(nome_completo) = ANY($1::text[])`, [nomes]);
  return rows;
}

export function limparNomeDeEstudante(valor) {
  return typeof valor === 'string' ? valor.normalize('NFC').trim().replace(/\s+/gu, ' ') : '';
}
