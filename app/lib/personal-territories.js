import { activateReservations } from './field-tracking-server.js';
import { fieldId, fieldDate, fieldMapUrl } from './field-service.js';
import { fieldToday, fieldStatus } from './field-status.js';
import { mutateFieldService } from './field-service-server.js';
import { savePartialBlocks, readFieldOutingBlocks } from './field-service-batch.js';
import { withTerritoryDrawing } from './territory-map-display.js';
import { territoryBlocks } from './territory-blocks.js';

const fail = (message, status = 403) => Object.assign(new Error(message), { status });

export async function personalTerritories(client, userId, today = fieldToday(), managedId = null) {
  const { rows } = await client.query(`SELECT d.id, d.territorio_id, d.data_designacao::text AS data,
    d.quadras_concluidas, d.orientacoes_continuacao, s.id AS saida_id,s.horario,t.numero,
    t.mapa_share_token,t.mapa_url,r.id AS resultado_id,r.resultado,r.observacoes,r.data::text AS resultado_data, l.nome AS local
    FROM campo_designacoes d JOIN campo_territorios t ON t.id=d.territorio_id
    LEFT JOIN campo_saidas s ON d.observacoes=concat('Entrega registrada pela saída ',s.id,'.') AND t.id=ANY(s.territorios)
    LEFT JOIN campo_locais l ON l.id=s.local_id
    LEFT JOIN LATERAL (SELECT * FROM campo_saida_resultados x WHERE x.territorio_id=t.id AND
      (x.saida_id=s.id OR (s.id IS NULL AND x.designacao_id=d.id)) ORDER BY x.data DESC,x.id DESC LIMIT 1) r ON true
    WHERE d.data_conclusao IS NULL AND d.data_transferencia IS NULL AND d.data_devolucao IS NULL
      AND (d.publicador_id=$1 OR s.dirigente_publicador_id=$1 OR d.id=$2)
    ORDER BY d.data_designacao,t.numero`, [userId, managedId]);
  return rows.map(({ mapa_share_token, mapa_url, ...row }) => {
    let map;
    try { map = mapa_share_token ? '/mapa-territorio/' + encodeURIComponent(mapa_share_token) : fieldMapUrl(mapa_url); } catch { map = null; }
    return { ...row, map, status: row.resultado ? 'parcial' : fieldStatus(row.data, today) };
  });
}

export async function personalAction(client, userId, body, today = fieldToday(), managedId = null) {
  await client.query('SELECT pg_advisory_xact_lock(73428191)');
  const row = (await personalTerritories(client, userId, today, managedId)).find(d => d.id === fieldId(body.delivery));
  if (!row) throw fail('Entrega indisponível para este usuário.');
  const territory = row.territorio_id;
  if (body.action === 'blocks') {
    if (row.saida_id) return { [territory]: (await readFieldOutingBlocks(client, row.saida_id))[territory] };
    const t = (await client.query('SELECT id,limites,mapa_layout FROM campo_territorios WHERE id=$1', [territory])).rows[0];
    const layout = withTerritoryDrawing(t).mapa_layout;
    const blocks = territoryBlocks(layout);
    return { [territory]: { layout, blocks, completed: blocks.map(b => b.id).filter(id => row.quadras_concluidas.includes(id)) } };
  }
  if (body.expected !== (row.resultado || 'open')) throw fail('O resultado mudou. Atualize a página.', 409);
  const date = fieldDate(body.data);
  if (date < row.data || date < row.resultado_data || date > today) throw fail('Confira a data do resultado.', 400);
  const input = body.resultados?.[0];
  if (body.action !== 'result' || body.resultados?.length !== 1 || input?.territorio_id !== territory || input.transferir_de != null) throw fail('Resultado inválido.');
  await client.query('UPDATE campo_designacoes SET lembrete_manual=NULL WHERE id=$1 AND lembrete_manual IS NOT NULL', [row.id]);
  if (row.saida_id && !row.resultado) {
    return mutateFieldService(client, { entity: 'saidas', action: 'result', id: row.saida_id, data: date, resultados: [input] });
  }
  if (!row.saida_id && !row.resultado && input.resultado === 'nao_trabalhado') {
    const notes = String(input.observacoes || '').trim();
    if (!notes || notes.length > 2000) throw fail('Informe o motivo (até 2000 caracteres).', 400);
    if (row.quadras_concluidas?.length) throw fail('Já há quadras trabalhadas. Registre o progresso parcial.', 409);
    await client.query(`INSERT INTO campo_saida_resultados (territorio_id,designacao_id,resultado,data,observacoes)
      VALUES ($1,$2,'nao_trabalhado',$3,$4)`, [territory, row.id, date, notes]);
    if (!row.orientacoes_continuacao) {
      await client.query('UPDATE campo_designacoes SET data_devolucao=$2 WHERE id=$1', [row.id, date]);
      await activateReservations(client);
    }
  } else if (input.resultado === 'concluido') {
    await mutateFieldService(client, { entity: 'designacoes', action: 'complete', id: row.id, data_conclusao: date });
  } else if (input.resultado === 'parcial') {
    let notes = String(input.observacoes || '').trim();
    if (input.quadras_concluidas !== undefined) notes = await savePartialBlocks(client, territory, row.id, input, notes);
    if (!notes || notes.length > 2000) throw fail('Informe o que falta trabalhar.', 400);
    if (!row.saida_id && !row.resultado) {
      await client.query(`INSERT INTO campo_saida_resultados (territorio_id,designacao_id,resultado,data,observacoes)
        VALUES ($1,$2,'parcial',$3,$4)`, [territory, row.id, date, notes]);
    } else if (row.resultado === 'parcial') {
      await client.query("UPDATE campo_saida_resultados SET observacoes=$2, data=$3 WHERE id=$1 AND resultado='parcial'", [row.resultado_id, notes, date]);
    } else {
      await client.query('UPDATE campo_designacoes SET orientacoes_continuacao=$2 WHERE id=$1', [row.id, notes]);
    }
  } else throw fail('Esta entrega precisa de uma atualização parcial ou conclusão.', 400);
  return { resultados: 1 };
}
