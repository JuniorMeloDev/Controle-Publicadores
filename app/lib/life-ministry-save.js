import { chairmanshipSlots, getPartTitles, matchLifeMinistrySlots } from './life-ministry-parts.js';
import { lockAssignmentMeeting } from './meeting-calendar-service.js';

export async function gravarAtribuicoesVidaMinisterio(client, vagas) {
  const porReuniao = new Map();
  for (const vaga of vagas) {
    if (!porReuniao.has(vaga.reuniaoId)) porReuniao.set(vaga.reuniaoId, []);
    porReuniao.get(vaga.reuniaoId).push(vaga);
  }

  for (const [reuniaoId, itens] of porReuniao) {
    const meeting = await lockAssignmentMeeting(client, reuniaoId, 'Meio de Semana');
    const { rows: [registro] } = await client.query(
      `SELECT dados_json FROM reunioes_dados
       WHERE data_reuniao = $1 AND (reuniao_id IS NULL OR reuniao_id = $2)
       FOR UPDATE`,
      [meeting.data, reuniaoId],
    );
    const schedule = registro?.dados_json;
    if (!schedule) return false;

    const { rows: gravadas } = await client.query(
      `SELECT d.id, d.data_reuniao, d.nome_parte, d.descricao_semana, d.publicador_id, p.nome_completo, p.nome_chamado
       FROM designacoes_reuniao d JOIN publicadores p ON p.id = d.publicador_id
       WHERE d.data_reuniao = $1 AND (d.reuniao_id IS NULL OR d.reuniao_id = $2) ORDER BY d.id`,
      [meeting.data, reuniaoId],
    );
    const externas = new Set((schedule.participantes_externos || []).map(item => item.parte_id));
    const salvas = matchLifeMinistrySlots(schedule, gravadas);
    const titulos = getPartTitles(schedule);
    const slots = { ...(schedule.designacoes_slots || {}) };
    const semana = schedule.weekDate || 'Semana';

    // Mesma regra da edição manual. Grave os vínculos na transação da presidência.
    const presidente = itens.find(vaga => vaga.slot === 'presidente');
    if (presidente) {
      for (const slot of chairmanshipSlots) {
        if (!presidente.substituida && (externas.has(slot) || salvas.has(slot))) continue;
        if (externas.has(slot)) return false;
        const explicita = itens.find(vaga => vaga.slot === slot);
        if (explicita) {
          if (String(explicita.publicadorId) !== String(presidente.publicadorId)) return false;
          continue;
        }
        const atual = salvas.get(slot);
        if (atual && String(atual.publicador_id) === String(presidente.publicadorId) &&
            atual.nome_parte === titulos[slot]) continue;
        itens.push({ slot, publicadorId: presidente.publicadorId,
          substituida: atual && { id: 'vida-' + atual.id, publicador_id: atual.publicador_id } });
      }
    }

    for (const vaga of itens) {
      const atual = salvas.get(vaga.slot);
      if (externas.has(vaga.slot) || Boolean(atual) !== Boolean(vaga.substituida)) return false;
      const nomeParte = presidente && chairmanshipSlots.includes(vaga.slot)
        ? titulos[vaga.slot] : atual?.nome_parte || titulos[vaga.slot];
      if (!nomeParte) return false;
      if (atual) {
        if (`vida-${atual.id}` !== vaga.substituida.id || String(atual.publicador_id) !== String(vaga.substituida.publicador_id)) return false;
        const removida = await client.query('DELETE FROM designacoes_reuniao WHERE id = $1 AND publicador_id = $2', [atual.id, atual.publicador_id]);
        if (removida.rowCount !== 1) return false;
        delete slots[atual.id];
      }
      const { rows: [saved] } = await client.query(
        `INSERT INTO designacoes_reuniao (publicador_id, data_reuniao, descricao_semana, nome_parte, reuniao_id)
         VALUES ($1, $2, $3, $4, $5) RETURNING id`,
        [vaga.publicadorId, meeting.data, atual?.descricao_semana ?? semana, nomeParte, reuniaoId],
      );
      slots[saved.id] = vaga.slot;
    }

    await client.query(
      `UPDATE reunioes_dados
       SET dados_json = $1::jsonb, reuniao_id = COALESCE(reuniao_id, $2)
       WHERE data_reuniao = $3`,
      [JSON.stringify({ ...schedule, designacoes_slots: slots }), reuniaoId, meeting.data],
    );
  }
  return true;
}
