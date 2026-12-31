import { fieldId } from './field-service.js';

const fail = (message, status = 409) => Object.assign(new Error(message), { status });

// The caller holds the field-service lock and records the cancellation in the same transaction.
export async function cancelFieldAssignment(client, input) {
  const id = fieldId(input.id);
  const { rows: chain } = await client.query(`WITH RECURSIVE deliveries AS (
    SELECT id, designacao_anterior_id, territorio_id, 0 AS depth, ARRAY[id] AS path
    FROM campo_designacoes WHERE id = $1
    UNION ALL
    SELECT d.id, d.designacao_anterior_id, d.territorio_id, previous.depth + 1, previous.path || d.id
    FROM campo_designacoes d JOIN deliveries previous ON d.id = previous.designacao_anterior_id
    WHERE d.territorio_id = previous.territorio_id AND NOT (d.id = ANY(previous.path))
  )
    SELECT d.* FROM campo_designacoes d JOIN deliveries ON deliveries.id = d.id
    ORDER BY deliveries.depth FOR UPDATE OF d`, [id]);
  if (!chain.length) throw fail('Designação não encontrada. Atualize o Histórico.', 404);
  const [current] = chain;
  if (current.data_transferencia) throw fail('Esta entrega foi transferida. Cancele pela designação que está pendente no Histórico.');
  if (chain.at(-1).designacao_anterior_id != null) throw fail('Não foi possível conferir todas as entregas desta transferência.');
  if (chain.some(row => row.data_devolucao || row.data_conclusao || row.quadras_concluidas?.length || row.origem_importacao)) {
    throw fail('A designação tem conclusão, quadras trabalhadas ou histórico importado. O cancelamento é para territórios que não foram trabalhados.');
  }
  const ids = chain.map(row => row.id);
  const sourceIds = chain.flatMap(row => {
    const marker = /^Entrega registrada pela saída (\d+)\.$/.exec(row.observacoes || '');
    return marker ? [Number(marker[1])] : [];
  });
  const { rows: results } = await client.query(`SELECT * FROM campo_saida_resultados
    WHERE designacao_id = ANY($1::int[]) OR (saida_id = ANY($2::int[]) AND territorio_id = $3)
    ORDER BY id FOR UPDATE`, [ids, sourceIds, current.territorio_id]);
  if (results.some(row => row.resultado !== 'nao_trabalhado')) {
    throw fail('Há trabalho registrado para este território. Use a transferência para dar continuidade à pendência.');
  }

  const outingIds = [...new Set([...sourceIds, ...results.map(row => row.saida_id).filter(Boolean)])];
  const { rows: outings } = await client.query(`SELECT id, territorios, territorios_por_grupo
    FROM campo_saidas WHERE id = ANY($1::int[]) AND $2 = ANY(territorios) ORDER BY id FOR UPDATE`,
  [outingIds, current.territorio_id]);
  for (const outing of outings) {
    const withoutTerritory = territories => territories.filter(territory => territory !== current.territorio_id);
    const groups = Object.fromEntries(Object.entries(outing.territorios_por_grupo || {})
      .map(([group, territories]) => [group, withoutTerritory(territories)]).filter(([, territories]) => territories.length));
    await client.query('UPDATE campo_saidas SET territorios = $2, territorios_por_grupo = $3::jsonb WHERE id = $1',
      [outing.id, withoutTerritory(outing.territorios), JSON.stringify(groups)]);
  }
  if (results.length) await client.query('DELETE FROM campo_saida_resultados WHERE id = ANY($1::int[])', [results.map(row => row.id)]);
  // References are restricted. Remove the most recent delivery first.
  for (const delivery of chain) await client.query('DELETE FROM campo_designacoes WHERE id = $1', [delivery.id]);
  return { id, ids, cancelamento: { territorio_id: current.territorio_id, entregas: chain, resultados: results, saidas: outings } };
}
