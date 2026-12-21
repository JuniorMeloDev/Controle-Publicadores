export const colunasLegadas = {
  'Leitor de A Sentinela': 'leitor_id',
  'Indicador Interno': 'indicador_interno_id',
  'Ind. Externo / Volante': 'indicador_externo_volante_id',
  'Indicador Externo': 'indicador_externo_id',
  'Volante': 'volante_id',
  'Ancião de Apoio': 'anciao_apoio_id',
};

export async function gravarAtribuicaoMecanica(client, { reuniaoId, tipoId, publicadorId, privilegio }, { somenteVaga = false } = {}) {
  if (publicadorId) {
    const conflito = somenteVaga ? `
      ON CONFLICT (reuniao_id, privilegio_tipo_id) DO UPDATE SET publicador_id = EXCLUDED.publicador_id
      WHERE reunioes_privilegios.publicador_id IS NULL` : '';
    const result = await client.query(`INSERT INTO reunioes_privilegios (reuniao_id, privilegio_tipo_id, publicador_id)
      VALUES ($1, $2, $3)${conflito}`, [reuniaoId, tipoId, publicadorId]);
    if (somenteVaga && result.rowCount !== 1) return false;
  }

  if (Object.hasOwn(colunasLegadas, privilegio)) {
    const coluna = colunasLegadas[privilegio];
    const vaga = somenteVaga ? ` AND (${coluna} IS NULL OR ${coluna} = $1)` : '';
    const result = await client.query(`UPDATE reunioes_registro SET ${coluna} = $1 WHERE id = $2${vaga}`, [publicadorId || null, reuniaoId]);
    if (somenteVaga && result.rowCount !== 1) return false;
  }
  return true;
}

export async function substituirAtribuicaoMecanica(client, vaga, designacao) {
  const removida = await client.query(`DELETE FROM reunioes_privilegios
    WHERE id=$1 AND reuniao_id=$2 AND privilegio_tipo_id=$3 AND publicador_id=$4`,
  [designacao.id.slice('mecanico-'.length), vaga.reuniaoId, vaga.tipoId, designacao.publicador_id]);
  if (removida.rowCount !== 1) return false;
  return gravarAtribuicaoMecanica(client, { ...vaga, privilegio: designacao.nome_parte });
}

// O chamador mantém a transação e reverte o lote inteiro se alguma vaga tiver sido preenchida.
export async function preencherVagasMecanicas(client, vagas) {
  const inseridas = await client.query(`INSERT INTO reunioes_privilegios (reuniao_id, privilegio_tipo_id, publicador_id)
    SELECT * FROM unnest($1::int[], $2::int[], $3::int[])
    ON CONFLICT (reuniao_id, privilegio_tipo_id) DO UPDATE SET publicador_id = EXCLUDED.publicador_id
    WHERE reunioes_privilegios.publicador_id IS NULL`, [
    vagas.map(vaga => vaga.reuniaoId), vagas.map(vaga => vaga.tipoId), vagas.map(vaga => vaga.publicadorId),
  ]);
  if (inseridas.rowCount !== vagas.length) return false;

  for (const [privilegio, coluna] of Object.entries(colunasLegadas)) {
    const itens = vagas.filter(vaga => vaga.privilegio === privilegio);
    if (!itens.length) continue;
    const atualizadas = await client.query(`UPDATE reunioes_registro r SET ${coluna} = nova.publicador_id
      FROM unnest($1::int[], $2::int[]) AS nova(reuniao_id, publicador_id)
      WHERE r.id = nova.reuniao_id AND (r.${coluna} IS NULL OR r.${coluna} = nova.publicador_id)`, [
      itens.map(item => item.reuniaoId), itens.map(item => item.publicadorId),
    ]);
    if (atualizadas.rowCount !== itens.length) return false;
  }
  return true;
}
