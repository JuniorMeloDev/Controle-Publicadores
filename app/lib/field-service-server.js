import { fieldId, fieldDate, validateFieldRecord, weeklyDates, usesGroupTerritories, isTerritoryAllowedForOuting } from './field-service.js';
import { mutateFieldBatch } from './field-service-batch.js';
import { transferFieldAssignment } from './field-service-transfer.js';
import { cancelFieldAssignment } from './field-service-cancel.js';
import { fieldTerritoryGroup, fieldTerritoryResponsible } from './field-territory-responsibility.js';
import { manageFieldTracking, activateReservations } from './field-tracking-server.js';
import { sendFieldNotifications } from './field-notifications.js';

const tables = { locais: 'campo_locais', territorios: 'campo_territorios', saidas: 'campo_saidas', designacoes: 'campo_designacoes' };
export function fieldError(message, status = 400) { return Object.assign(new Error(message), { status }); }

export async function readFieldService(client, { planejamento = false } = {}) {
  const result = {};
  // Use one client sequentially; return only the names needed by the selectors.
  result.publicadores = (await client.query(`SELECT id, COALESCE(NULLIF(TRIM(nome_chamado), ''), nome_completo) AS nome
    FROM publicadores ORDER BY nome, id`)).rows;
  result.grupos = (await client.query(`SELECT id, nome_grupo AS nome, COALESCE(ativo, TRUE) AS ativo
    ${planejamento ? ", (to_jsonb(grupos)->>'superintendente_id')::int AS superintendente_id" : ''}
    FROM grupos ORDER BY nome_grupo, id`)).rows;
  result.locais = (await client.query('SELECT * FROM campo_locais ORDER BY nome, id')).rows;
  result.territorios = (await client.query(`SELECT ${planejamento ? 't.id, t.numero, t.periodo, t.ativo, t.mapa_grupo_id' : 't.*'},
    (SELECT MAX(d.data_conclusao)::text FROM campo_designacoes d WHERE d.territorio_id = t.id) AS ultima_conclusao
    FROM campo_territorios t ORDER BY numero`)).rows;
  result.saidas = (await client.query('SELECT s.*, s.data::text AS data FROM campo_saidas s ORDER BY s.data, s.horario, s.id')).rows;
  result.designacoes = (await client.query(`SELECT ${planejamento ? 'd.id, d.territorio_id' : 'd.*'}, d.data_designacao::text AS data_designacao, d.data_conclusao::text AS data_conclusao, d.data_transferencia::text AS data_transferencia, d.data_devolucao::text AS data_devolucao, d.lembrete_manual::text AS lembrete_manual
    FROM campo_designacoes d ORDER BY d.data_designacao DESC, d.id DESC`)).rows;
  if (planejamento) return result;
  result.mapas = (await client.query('SELECT chave, territorio_id, nome, tamanho, atualizado_em FROM campo_mapas ORDER BY chave')).rows;
  result.resultados = (await client.query('SELECT *, data::text AS data FROM campo_saida_resultados ORDER BY campo_saida_resultados.data DESC, id DESC')).rows;
  return result;
}

async function reference(client, table, selected, previous, needsActive = true) {
  if (!selected.length) return;
  const result = await client.query(`SELECT id${needsActive ? ', ativo' : ''} FROM ${table} WHERE id = ANY($1::int[]) FOR SHARE`, [selected]);
  if (selected.some(id => !result.rows.some(row => row.id === id && (!needsActive || row.ativo !== false || previous.includes(id))))) throw fieldError('Uma seleção foi removida ou desativada. Atualize a lista e tente novamente.');
}

function sameIds(selected = [], previous = []) {
  return selected.length === previous.length && selected.every(id => previous.includes(id));
}

function sameTerritoriesByGroup(current, previous) {
  const groups = new Set([...Object.keys(current), ...Object.keys(previous)]);
  return [...groups].every(id => sameIds(current[id], previous[id]));
}

export async function mutateFieldService(client, body, options = {}) {
  const result = await writeField(client, body, options);
  if (!options.validateOutingOnly && (['complete', 'cancel', 'delete', 'result'].includes(body.action) || result.entregas_anteriores_removidas?.length)) {
    await activateReservations(client);
  }
  return result;
}

async function writeField(client, body, { validateOutingOnly = false, reserved } = {}) {
  if (validateOutingOnly && (body?.entity !== 'saidas' || body.action !== 'save' || body.registrar_entrega)) throw fieldError('Prévia inválida.');
  if (body && ['result', 'batch', 'import'].includes(body.action)) return mutateFieldBatch(client, body, writeField);
  if (!body || !Object.hasOwn(tables, body.entity)) throw fieldError('Cadastro inválido.');
  const table = tables[body.entity];
  if (body.entity === 'saidas' && ['remind', 'review', 'reopen', 'link'].includes(body.action)) {
    return manageFieldTracking(client, body, writeField);
  }
  if (!['save', 'delete', 'complete', 'transfer', 'cancel', 'notify'].includes(body.action)) throw fieldError('Ação inválida.');
  // Serializes writes, including recurring batches and checks for concurrent assignments.
  await client.query('SELECT pg_advisory_xact_lock(73428191)');
  if (body.action === 'notify') {
    if (body.entity !== 'saidas') throw fieldError('Registro inválido.');
    return sendFieldNotifications(client, body.id);
  }
  if (body.action === 'transfer') {
    if (body.entity !== 'designacoes') throw fieldError('Registro inválido.');
    return transferFieldAssignment(client, body, mutateFieldService);
  }
  if (body.action === 'cancel') {
    if (body.entity !== 'designacoes') throw fieldError('Registro inválido.');
    return cancelFieldAssignment(client, body);
  }
  if (body.action === 'delete' || body.action === 'complete') {
    const id = fieldId(body.id);
    if (body.action === 'delete') {
      if (body.entity !== 'saidas') throw fieldError('Desative o cadastro para preservar o histórico.');
      const protectedWork = await client.query(`SELECT 1 FROM campo_saida_resultados WHERE saida_id=$1
        UNION ALL SELECT 1 FROM campo_designacoes WHERE observacoes=$2 AND
        (data_conclusao IS NOT NULL OR data_transferencia IS NOT NULL OR designacao_anterior_id IS NOT NULL OR cardinality(quadras_concluidas)>0)`,
      [id, `Entrega registrada pela saída ${id}.`]);
      if (protectedWork.rows.length) throw fieldError('Há trabalho ou transferências nesta saída. Revise o histórico antes de excluir.', 409);
      const deleted = await client.query('DELETE FROM campo_saidas WHERE id = $1 RETURNING id', [id]);
      if (!deleted.rows.length) throw fieldError('Saída não encontrada.', 404);
      // Cancel only unused deliveries created by this outing. Recorded work,
      // including partial results whose outing was detached by the delete, stays.
      const deliveries = await client.query(`DELETE FROM campo_designacoes d
        WHERE d.observacoes = $1 AND d.data_conclusao IS NULL AND d.data_transferencia IS NULL AND d.data_devolucao IS NULL
          AND d.designacao_anterior_id IS NULL
          AND cardinality(d.quadras_concluidas) = 0
          AND NOT EXISTS (SELECT 1 FROM campo_saida_resultados r WHERE r.designacao_id = d.id)
        RETURNING d.*`, [`Entrega registrada pela saída ${id}.`]);
      return { id, ids: [id], entregas_anteriores_removidas: deliveries.rows };
    }
    if (body.entity !== 'designacoes') throw fieldError('Registro inválido.');
    const record = (await client.query('SELECT *, data_designacao::text AS data_designacao FROM campo_designacoes WHERE id = $1 FOR UPDATE', [id])).rows[0];
    if (!record) throw fieldError('Designação não encontrada.', 404);
    if (record.data_conclusao) throw fieldError('Esta designação já foi concluída.', 409);
    if (record.data_devolucao) throw fieldError('Esta entrega já foi devolvida.', 409);
    if (record.data_transferencia) throw fieldError('Esta entrega foi transferida. Registre a conclusão na entrega do responsável atual.', 409);
    const date = fieldDate(body.data_conclusao);
    if (date < record.data_designacao) throw fieldError('A conclusão não pode ser anterior à designação.');
    await client.query('UPDATE campo_designacoes SET data_conclusao = $2 WHERE id = $1', [id, date]);
    return { id, ids: [id] };
  }
  const record = validateFieldRecord(body.entity, body.record);
  if (body.registrar_entrega !== undefined && typeof body.registrar_entrega !== 'boolean') throw fieldError('Opção de entrega inválida.');
  const handover = body.entity === 'saidas' && record.modalidade === 'territorio' && Boolean(record.dirigente_publicador_id && record.territorios.length);
  if (!handover && (body.registrar_entrega === true || (!validateOutingOnly && body.entity === 'saidas' && record.territorios.length))) {
    throw fieldError('Para registrar a entrega, escolha um dirigente e pelo menos um território.');
  }
  const handoverDate = handover ? record.data : null;
  let linkedDeliveries = [];
  let recordedTerritories = new Set();
  let sameOutingPlan = false;
  let old = {};
  if (record.id) {
    old = (await client.query(`SELECT *${body.entity === 'saidas' ? ', data::text AS data' : ''} FROM ${table} WHERE id = $1 FOR UPDATE`, [record.id])).rows[0];
    if (!old) throw fieldError('Registro não encontrado.', 404);
    if (body.entity === 'saidas') {
      const recorded = await client.query('SELECT territorio_id FROM campo_saida_resultados WHERE saida_id = $1', [record.id]);
      recordedTerritories = new Set(recorded.rows.map(row => row.territorio_id));
      const sameDate = record.data === String(old.data).slice(0, 10);
      const sameTerritories = sameIds(record.territorios, old.territorios);
      sameOutingPlan = sameDate && sameTerritories && record.modalidade === old.modalidade && record.dirigente_unico === (old.dirigente_unico !== false) &&
        sameTerritoriesByGroup(record.territorios_por_grupo, old.territorios_por_grupo || {});
      if (recordedTerritories.size && !sameOutingPlan) {
        throw fieldError('Esta saída já tem resultados. Preserve a data e a distribuição dos territórios para manter o histórico.', 409);
      }
      // Exact system-generated source marker also recognizes deliveries already saved.
      linkedDeliveries = (await client.query('SELECT *, data_designacao::text AS data_designacao FROM campo_designacoes WHERE observacoes = $1 FOR UPDATE',
        [`Entrega registrada pela saída ${record.id}.`])).rows;
      if (!sameOutingPlan && linkedDeliveries.some(row => row.data_conclusao || row.quadras_concluidas?.length)) {
        throw fieldError('Preserve a data e os territórios desta saída com trabalho registrado.', 409);
      }
      if (linkedDeliveries.some(row => row.data_transferencia || row.designacao_anterior_id)
        && (!sameDate || !sameTerritories)) {
        throw fieldError('Esta saída tem transferências. Para retirar um território que não foi trabalhado, cancele a designação pendente no Histórico.', 409);
      }
    }
  }
  if (record.grupos) await reference(client, 'grupos', record.grupos, old.grupos || []);
  if (record.local_id) await reference(client, 'campo_locais', [record.local_id], [old.local_id]);
  if (record.publicador_id) await reference(client, 'publicadores', [record.publicador_id], [], false);
  if (record.dirigente_publicador_id) await reference(client, 'publicadores', [record.dirigente_publicador_id], [], false);
  if (record.territorios) await reference(client, 'campo_territorios', record.territorios, old.territorios || []);
  if (record.territorio_id) await reference(client, 'campo_territorios', [record.territorio_id], [old.territorio_id]);
  if (body.entity === 'saidas' && usesGroupTerritories(record) && record.territorios.length
    && !(sameOutingPlan && sameIds(record.grupos, old.grupos))) {
    const territories = (await client.query('SELECT id, mapa_grupo_id FROM campo_territorios WHERE id = ANY($1::int[]) FOR SHARE', [record.territorios])).rows;
    if (record.territorios.some(id => !territories.some(t => t.id === id && isTerritoryAllowedForOuting(t, record)))) {
      throw fieldError('No fim de semana, escolha territórios vinculados no mapa aos grupos desta saída ou ainda sem grupo definido. Confira os grupos e os territórios selecionados.');
    }
    for (const [groupId, selected] of Object.entries(record.territorios_por_grupo)) {
      if (selected.some(id => !territories.some(t => t.id === id && isTerritoryAllowedForOuting(t, { ...record, grupos: [Number(groupId)] })))) {
        throw fieldError('Um território pertence a outro grupo no mapa. Confira os territórios de cada grupo.');
      }
    }
  }
  if (body.entity === 'designacoes') {
    // History is append-only. Corrections require a separately audited workflow.
    if (record.id) throw fieldError('Use Registrar conclusão para atualizar uma designação.');
    if (body.transferir_de != null) {
      if (record.data_conclusao) throw fieldError('Transfira a entrega pendente antes de registrar a conclusão.');
      return transferFieldAssignment(client, { id: body.transferir_de, territorio_id: record.territorio_id,
        publicador_id: record.publicador_id, data_transferencia: record.data_designacao, observacoes: record.observacoes }, mutateFieldService);
    }
    const overlap = await client.query(`SELECT id FROM campo_designacoes WHERE territorio_id = $1
      AND (COALESCE(data_conclusao, data_transferencia, data_devolucao) IS NULL OR COALESCE(data_conclusao, data_transferencia, data_devolucao) > $2::date)
      AND ($3::date IS NULL OR data_designacao < $3::date)`, [record.territorio_id, record.data_designacao, record.data_conclusao]);
    if (overlap.rows.length) throw fieldError('Este território já está designado nesse período. Transfira a pendência ao novo dirigente ou registre a conclusão.', 409);
  }
  const dates = body.entity === 'saidas' ? weeklyDates(record.data, record.semanas) : [null];
  const created = [];
  for (const date of dates) {
    if (date) {
      record.data = date;
      const conflicts = await client.query(`SELECT id FROM campo_saidas WHERE data = $1 AND horario = $2 AND id <> COALESCE($3, 0)
        AND (($4::int IS NOT NULL AND dirigente_publicador_id = $4) OR cardinality(grupos) = 0 OR cardinality($5::int[]) = 0 OR grupos && $5::int[])`,
      [date, record.horario, record.id, record.dirigente_publicador_id, record.grupos]);
      if (conflicts.rows.length) throw fieldError(`Já existe uma saída para o dirigente ou os grupos em ${date.split('-').reverse().join('/')} às ${record.horario}.`, 409);
    }
    if (validateOutingOnly) continue;
    const columns = Object.keys(record).filter(key => !['id', 'semanas'].includes(key));
    const values = columns.map(key => record[key]);
    let sql;
    if (record.id) {
      values.push(record.id);
      sql = `UPDATE ${table} SET ${columns.map((key, index) => `${key} = $${index + 1}`).join(', ')} WHERE id = $${values.length} RETURNING id`;
    } else sql = `INSERT INTO ${table} (${columns.join(', ')}) VALUES (${columns.map((_, index) => `$${index + 1}`).join(', ')}) RETURNING id`;
    created.push((await client.query(sql, values)).rows[0].id);
  }
  if (validateOutingOnly) return { dates };
  const syncDeliveries = body.entity === 'saidas' && linkedDeliveries.length > 0;
  const deliveryChanges = [], transfers = [];
  if (handover || syncDeliveries || (body.entity === 'saidas' && old.acompanhamento && !recordedTerritories.size)) {
    // Only one active delivery per territory. Later dates stay in the queue.
    const responsibilityContextUnchanged = record.dirigente_publicador_id === old.dirigente_publicador_id;

    const targets = record.modalidade === 'territorio' && record.dirigente_publicador_id
      ? record.territorios : [];
    // Saved results may point to pending deliveries, including partial work.
    const retained = new Set([...recordedTerritories, ...linkedDeliveries
      .filter(row => row.data_conclusao || row.data_transferencia).map(row => row.territorio_id)]);
    const firstOuting = { ...record, data: handoverDate || record.data };
    const responsible = new Map();
    for (const delivery of linkedDeliveries.filter(row => !row.data_conclusao && !row.data_transferencia && !row.data_devolucao)) {
      const territoryId = delivery.territorio_id;
      if (recordedTerritories.has(territoryId) || (sameOutingPlan &&
        (delivery.designacao_anterior_id || delivery.quadras_concluidas?.length))) {
        retained.add(territoryId);
        continue;
      }
      if (targets.includes(territoryId)) {
        const sameGroup = fieldTerritoryGroup(firstOuting, territoryId) === fieldTerritoryGroup(old, territoryId);
        const keepResponsible = responsibilityContextUnchanged && sameGroup;
        responsible.set(territoryId, keepResponsible ? delivery.publicador_id : await fieldTerritoryResponsible(client, firstOuting, territoryId));
      }
      if (targets.includes(territoryId) && delivery.publicador_id === responsible.get(territoryId)
        && String(delivery.data_designacao).slice(0, 10) === record.data) {
        retained.add(delivery.territorio_id);
      } else {
        if (delivery.designacao_anterior_id) throw fieldError('Esta saída recebeu uma transferência. Preserve a data e os territórios para manter o histórico.', 409);
        if (delivery.quadras_concluidas?.length) throw fieldError('Esta entrega tem quadras concluídas. Transfira a pendência pelo Histórico para preservar o progresso.', 409);
        await client.query('DELETE FROM campo_designacoes WHERE id = $1 AND data_conclusao IS NULL', [delivery.id]);
        deliveryChanges.push(delivery);
      }
    }
    const tracking = {};
    for (const territory of record.territorios) {
      const existing = linkedDeliveries.find(d => d.territorio_id === territory);
      const previous = old.acompanhamento?.[territory];
      if (previous?.review && !existing && !recordedTerritories.has(territory) && sameOutingPlan) retained.add(territory);
      if (retained.has(territory)) {
        tracking[territory] = previous || { owner: existing?.publicador_id, automatic: false };
      } else if (handover) {
        const owner = responsible.get(territory) ?? await fieldTerritoryResponsible(client, firstOuting, territory);
        responsible.set(territory, owner);
        tracking[territory] = { owner, automatic: !record.id || !old.territorios.includes(territory) || previous?.automatic === true };
        if ((reserved?.has(territory) || previous?.queued) && !body.transferencias?.[territory]) {
          tracking[territory].queued = true;
          retained.add(territory);
        }
      }
    }
    for (const territorioId of targets.filter(id => !retained.has(id))) {
      // A manual transfer for this same day can already be the intended delivery.
      if (!body.transferencias?.[territorioId]) {
        const attached = await client.query(`WITH matched AS (
          UPDATE campo_designacoes SET observacoes=$4 WHERE territorio_id=$1 AND publicador_id=$2
          AND data_designacao=$3 AND data_conclusao IS NULL AND data_transferencia IS NULL AND data_devolucao IS NULL
          AND designacao_anterior_id IS NOT NULL AND COALESCE(observacoes,'')='' RETURNING id
        ) SELECT id FROM matched`, [territorioId, responsible.get(territorioId), handoverDate, `Entrega registrada pela saída ${created[0]}.`]);
        if (attached.rowCount) continue;
      }
      const createdDelivery = await writeField(client, { entity: 'designacoes', action: 'save', transferir_de: body.transferencias?.[territorioId], record: {
        territorio_id: territorioId, publicador_id: responsible.get(territorioId) ?? await fieldTerritoryResponsible(client, firstOuting, territorioId),
        data_designacao: handoverDate || record.data, observacoes: `Entrega registrada pela saída ${created[0]}.`
      } });
      if (createdDelivery.transferencia) transfers.push(createdDelivery.transferencia);
    }
    for (const [index, outingId] of created.entries()) {
      const entries = index ? Object.fromEntries(Object.entries(tracking).map(([id, value]) => [id, { ...value, queued: true }])) : tracking;
      await client.query('UPDATE campo_saidas SET acompanhamento=$2::jsonb WHERE id=$1', [outingId, JSON.stringify(entries)]);
    }
  }
  return { id: created[0], ids: created, transferencias: transfers, ...(handover ? { entregas: record.territorios.filter(id => !recordedTerritories.has(id)).length } : {}),
    ...(syncDeliveries ? { entregas_sincronizadas: true, entregas_anteriores_removidas: deliveryChanges } : {}) };
}
