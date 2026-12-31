import { fieldTerritoryResponsible } from './field-territory-responsibility.js';
import { fieldId } from './field-service.js';
import { todayInBrazil } from './alerts.js';

const fail = message => Object.assign(new Error(message), { status: 409 });

// Recurrences reserve subsequent dates, while only one delivery can be active.
export async function activateReservations(client) {
  await client.query(`WITH candidates AS (
    SELECT DISTINCT ON (t.id) s.id, t.id AS territory, s.data, (a.value->>'owner')::int AS owner
    FROM campo_saidas s CROSS JOIN LATERAL jsonb_each(s.acompanhamento) a
    JOIN campo_territorios t ON t.id=a.key::int
    WHERE a.value->>'queued'='true' AND t.id=ANY(s.territorios)
      AND NOT EXISTS (SELECT FROM campo_saida_resultados r WHERE r.saida_id=s.id AND r.territorio_id=t.id)
      AND NOT EXISTS (SELECT FROM campo_designacoes d WHERE d.territorio_id=t.id
        AND (COALESCE(d.data_conclusao,d.data_transferencia,d.data_devolucao) IS NULL OR COALESCE(d.data_conclusao,d.data_transferencia,d.data_devolucao)>s.data))
    ORDER BY t.id,s.data,s.id
  ), inserted AS (
    INSERT INTO campo_designacoes (territorio_id,publicador_id,data_designacao,observacoes)
    SELECT territory,owner,data,concat('Entrega registrada pela saída ',id,'.') FROM candidates RETURNING territorio_id
  )
  UPDATE campo_saidas s SET acompanhamento=acompanhamento || pending.entries
  FROM (SELECT c.id,jsonb_object_agg(c.territory::text,jsonb_build_object('owner',c.owner,'automatic',true)) entries
    FROM candidates c JOIN inserted i ON i.territorio_id=c.territory GROUP BY c.id) pending
  WHERE s.id=pending.id`);
}

export async function manageFieldTracking(client, body, mutate) {
  await client.query('SELECT pg_advisory_xact_lock(73428191)');
  if (body.action === 'remind' && body.designacao_id) {
    const delivery = fieldId(body.designacao_id);
    const today = todayInBrazil();
    const updated = await client.query(`UPDATE campo_designacoes SET lembrete_manual=$3
      WHERE id=$1 AND territorio_id=$2 AND data_designacao<=$3 AND data_conclusao IS NULL
      AND data_transferencia IS NULL AND data_devolucao IS NULL AND lembrete_manual IS DISTINCT FROM $3 RETURNING id`,
    [delivery, fieldId(body.territorio_id), today]);
    if (!updated.rowCount) throw fail('A entrega mudou ou o lembrete de hoje já foi solicitado.');
    return { id: body.id || delivery, ids: [delivery], reminderDelivery: delivery };
  }
  if (body.action === 'review' && !body.id) {
    const id = fieldId(body.designacao_id);
    const reason = String(body.motivo || '').trim();
    if (!reason || reason.length > 500) throw fail('Informe o motivo da revisão.');
    const updated = await client.query('UPDATE campo_designacoes SET revisado=$2 WHERE id=$1 AND territorio_id=$3 AND revisado IS NULL RETURNING id', [id, reason, fieldId(body.territorio_id)]);
    if (!updated.rowCount) throw fail('Confira a designação.');
    return { id, ids: [id] };
  }
  const id = fieldId(body.id), territory = fieldId(body.territorio_id);
  const outing = (await client.query('SELECT *, data::text FROM campo_saidas WHERE id=$1 AND $2=ANY(territorios) FOR UPDATE', [id, territory])).rows[0];
  if (!outing) throw fail('Saída ou território indisponível.');
  const marker = `Entrega registrada pela saída ${id}.`;
  const result = (await client.query('SELECT * FROM campo_saida_resultados WHERE saida_id=$1 AND territorio_id=$2 FOR UPDATE', [id, territory])).rows[0];
  const delivery = (await client.query('SELECT * FROM campo_designacoes WHERE territorio_id=$1 AND (observacoes=$2 OR id=$3) FOR UPDATE', [territory, marker, result?.designacao_id])).rows[0];
  const entry = { ...outing.acompanhamento[territory] };
  const today = todayInBrazil();
  if (body.action === 'link') {
    if (result || delivery || entry.queued || entry.review || !outing.dirigente_publicador_id) throw fail('A saída mudou. Confira a entrega e o responsável.');
    const owner = await fieldTerritoryResponsible(client, outing, territory);
    await mutate(client, { entity: 'designacoes', action: 'save', record: {
      territorio_id: territory, publicador_id: owner, data_designacao: outing.data, observacoes: marker
    } });
    entry.owner = owner;
    entry.automatic = false;
  } else if (body.action === 'remind') {
    if (!delivery || result || delivery.data_conclusao || delivery.data_transferencia || outing.data > today) throw fail('Confira se a entrega ainda aguarda resultado.');
    if (entry.reminder === today) throw fail('O lembrete de hoje já foi solicitado.');
    entry.reminder = today;
  } else {
    const reason = String(body.motivo || '').trim();
    if (!reason || reason.length > 500) throw fail('Informe o motivo da revisão (até 500 caracteres).');
    if (body.action === 'review') {
      if (entry.queued || (delivery && !delivery.data_conclusao && !delivery.data_transferencia && !delivery.data_devolucao && !delivery.designacao_anterior_id)) throw fail('Use o registro de resultado para entregas abertas.');
      entry.review = reason;
    } else {
      if (!result || result.id !== fieldId(body.resultado_id) || delivery?.data_transferencia || (delivery && delivery.observacoes !== marker)) throw fail('Confira o resultado e as transferências antes de corrigir.');
      if (delivery?.data_conclusao && result.resultado !== 'concluido') throw fail('Existe uma conclusão posterior. Preserve o histórico.');
      if (delivery?.data_conclusao || !delivery) {
        const conflict = await client.query(`SELECT 1 FROM campo_designacoes WHERE territorio_id=$1 AND id<>$2
          AND (COALESCE(data_conclusao,data_transferencia,data_devolucao) IS NULL OR COALESCE(data_conclusao,data_transferencia,data_devolucao)>$3)`, [territory, delivery?.id || 0, outing.data]);
        if (conflict.rowCount) throw fail('Já existe trabalho posterior. Revise as designações antes de reabrir.');
      }
      if (delivery) await client.query('UPDATE campo_designacoes SET data_conclusao=NULL WHERE id=$1', [delivery.id]);
      else await client.query('INSERT INTO campo_designacoes (territorio_id,publicador_id,data_designacao,observacoes) VALUES ($1,$2,$3,$4)', [territory, entry.owner || outing.dirigente_publicador_id, outing.data, marker]);
      await client.query('DELETE FROM campo_saida_resultados WHERE id=$1', [result.id]);
      delete entry.review;
      delete entry.reminder;
    }
  }
  await client.query('UPDATE campo_saidas SET acompanhamento=jsonb_set(acompanhamento, ARRAY[$2::text], $3::jsonb) WHERE id=$1', [id, String(territory), JSON.stringify(entry)]);
  return { id, ids: [id], reminderDelivery: body.action === 'remind' ? delivery.id : null, previousResult: result, previousDelivery: delivery };
}
