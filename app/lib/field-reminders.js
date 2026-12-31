import { ageDays, brDate } from './field-status.js';

export function fieldReminders(rows, today, hour) {
  const groups = new Map();
  for (const row of rows) {
    const days = ageDays(row.data, today);
    if (days < 0) continue;
    const manual = row.personal && row.reminder === today;
    const elapsed = days - (hour < 8 ? 1 : 0);
    const first = row.personal ? 1 : row.super_admin ? 3 : 2;
    const evening = row.personal && /^\d\d:\d\d$/.test(row.horario) && row.horario < '19:00'
      && (days > 0 || hour >= 19);
    if (!manual && (!row.automatic || (elapsed < first && !evening))) continue;
    const stage = manual ? days : elapsed < first ? 0 : first + Math.floor((elapsed - first) / 3) * 3;
    const key = row.personal ? 'entrega-' + row.id : 'resumo-' + row.data;
    const id = 'campo-resultado:' + key + ':' + stage + (manual ? ':manual' : '');
    if (!groups.has(id)) groups.set(id, { id, date: row.data, category: 'campo', overdue: days > 0,
      href: row.personal ? '/admin/meus-territorios?entrega=' + row.id : '/admin/designacoes?aba=servico-campo&secao=pendencias',
      title: row.personal ? 'Como ficou o território ' + row.numero + '?' : 'Territórios aguardando resultado',
      detail: row.personal ? 'Saída de ' + brDate(row.data) + '. Informe se o trabalho foi concluído, parcial ou não realizado.'
        : 'Saída de ' + brDate(row.data) + ' · ' + days + ' dias sem resultado. ', list: [] });
    if (!row.personal) groups.get(id).list.push('Território ' + row.numero + ' · ' + row.nome);
  }
  return [...groups.values()].map(({ list, ...notice }) => ({ ...notice, detail: notice.detail + list.join(' / ') }));
}

export async function readFieldReminders(client, userId, today) {
  const hour = Number(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  try {
    const { rows } = await client.query(`SELECT d.id,t.numero,d.data_designacao::text AS data,s.horario,a.super_admin,
      COALESCE(NULLIF(p.nome_chamado,''),p.nome_completo) AS nome,
      ($1=d.publicador_id OR $1=s.dirigente_publicador_id) AS personal,
      COALESCE(d.lembrete_manual::text,s.acompanhamento->(t.id::text)->>'reminder') AS reminder,
      s.acompanhamento->(t.id::text)->>'automatic'='true' AS automatic
      FROM campo_designacoes d JOIN campo_territorios t ON d.territorio_id=t.id
      LEFT JOIN campo_saidas s ON d.observacoes=concat('Entrega registrada pela saída ',s.id,'.') AND t.id=ANY(s.territorios)
      JOIN publicadores p ON p.id=d.publicador_id LEFT JOIN acessos_app a ON a.publicador_id=$1
      WHERE d.data_conclusao IS NULL AND d.data_transferencia IS NULL AND d.data_devolucao IS NULL AND d.data_designacao <= $2
        AND ($1=d.publicador_id OR $1=s.dirigente_publicador_id OR a.super_admin
          OR a.permissoes @> '{"pages":{"designacoes":true},"actions":{"servico_campo_editar":true}}'::jsonb)
        AND (d.lembrete_manual=$2 OR NOT EXISTS (SELECT FROM campo_saida_resultados r
          WHERE r.designacao_id=d.id OR (r.saida_id=s.id AND r.territorio_id=t.id)))
      ORDER BY s.data,t.numero`, [userId, today]);
    return fieldReminders(rows, today, hour);
  } catch (error) {
    if (['42P01','42703'].includes(error.code)) return [];
    throw error;
  }
}
