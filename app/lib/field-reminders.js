import { ageDays, brDate } from './field-status.js';

export function fieldReminders(rows, today, hour, settings = {}) {
  const groups = new Map();
  for (const row of rows) {
    const days = ageDays(row.data, today);
    if (days < 0) continue;
    const manual = row.personal && row.reminder === today;
    const elapsed = days - (hour < 8 ? 1 : 0);
    const management = row.super_admin ? settings.fieldAdminEnabled !== false
      : row.manager && settings.fieldManagerEnabled !== false;
    const personal = row.personal && (manual || (!row.partial && settings.fieldResultsEnabled !== false));
    const interval = (management ? settings.fieldManagementInterval : settings.fieldResultsInterval) ?? 1;
    const evening = personal && /^\d\d:\d\d$/.test(row.horario) && row.horario < '19:00'
      && (days > 0 || hour >= 19);
    if (!manual && (!row.automatic || (!personal && !management) || (elapsed < 1 && !evening))) continue;
    const stage = manual ? days : elapsed < 1 ? 0 : 1 + Math.floor((elapsed - 1) / interval) * interval;
    const key = personal ? 'entrega-' + row.id : 'resumo-' + row.data;
    const id = 'campo-resultado:' + key + ':' + stage + (manual ? ':manual' : '');
    if (!groups.has(id)) groups.set(id, { id, date: row.data, category: 'campo', overdue: days > 0,
      href: personal ? '/admin/meus-territorios?entrega=' + row.id : row.super_admin || row.canView ? '/admin/designacoes?aba=servico-campo&secao=pendencias' : undefined,
      title: personal ? 'Como ficou o território ' + row.numero + '?' : 'Territórios pendentes',
      detail: personal ? 'Saída de ' + brDate(row.data) + '. Informe se o trabalho foi concluído, parcial ou não realizado.'
        : 'Saída de ' + brDate(row.data) + ' · ' + days + (days === 1 ? ' dia' : ' dias') + ' em aberto. ', list: [] });
    if (!personal) groups.get(id).list.push('Território ' + row.numero + ' · ' + row.nome + (row.partial ? ' (parcial)' : ' (sem resultado)'));
  }
  return [...groups.values()].map(({ list, ...notice }) => ({ ...notice, detail: notice.detail + list.join(' / ') }));
}

export async function readFieldReminders(client, userId, today, settings) {
  const hour = Number(new Intl.DateTimeFormat('pt-BR', { timeZone: 'America/Sao_Paulo', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
  try {
    const { rows } = await client.query(`WITH RECURSIVE entregas AS (
      SELECT id AS atual,id,designacao_anterior_id,observacoes,territorio_id FROM campo_designacoes
      WHERE data_conclusao IS NULL AND data_transferencia IS NULL AND data_devolucao IS NULL AND data_designacao <= $2
      UNION
      SELECT e.atual,p.id,p.designacao_anterior_id,p.observacoes,p.territorio_id FROM entregas e
      JOIN campo_designacoes p ON p.id=e.designacao_anterior_id AND p.territorio_id=e.territorio_id
      WHERE COALESCE(e.observacoes,'') !~ '^Entrega registrada pela saída [0-9]+[.]$'
    )
    SELECT d.id,t.numero,d.data_designacao::text AS data,s.horario,a.super_admin,
      a.permissoes @> '{"pages":{"designacoes":true}}'::jsonb AS "canView",
      COALESCE(gestor.publicador_id=$1, a.permissoes @> '{"pages":{"designacoes":true},"actions":{"servico_campo_editar":true}}'::jsonb) AS manager,
      EXISTS (SELECT FROM campo_saida_resultados r WHERE r.designacao_id=d.id
        OR (r.saida_id=s.id AND r.territorio_id=t.id)) AS partial,
      COALESCE(NULLIF(p.nome_chamado,''),p.nome_completo) AS nome,
      ($1=d.publicador_id OR $1=s.dirigente_publicador_id) AS personal,
      COALESCE(d.lembrete_manual::text,s.acompanhamento->(t.id::text)->>'reminder') AS reminder,
      EXISTS (SELECT FROM entregas e JOIN campo_saidas origem
        ON e.observacoes=concat('Entrega registrada pela saída ',origem.id,'.')
        WHERE e.atual=d.id AND origem.acompanhamento->(t.id::text)->>'automatic'='true') AS automatic
      FROM campo_designacoes d JOIN campo_territorios t ON d.territorio_id=t.id
      LEFT JOIN campo_saidas s ON d.observacoes=concat('Entrega registrada pela saída ',s.id,'.') AND t.id=ANY(s.territorios)
      JOIN publicadores p ON p.id=d.publicador_id LEFT JOIN acessos_app a ON a.publicador_id=$1
      LEFT JOIN designacoes_recusas_responsaveis gestor ON gestor.origem='servico_campo'
      WHERE d.data_conclusao IS NULL AND d.data_transferencia IS NULL AND d.data_devolucao IS NULL AND d.data_designacao <= $2
        AND ($1=d.publicador_id OR $1=s.dirigente_publicador_id OR a.super_admin OR gestor.publicador_id=$1
          OR a.permissoes @> '{"pages":{"designacoes":true},"actions":{"servico_campo_editar":true}}'::jsonb)
      ORDER BY d.data_designacao,t.numero`, [userId, today]);
    return fieldReminders(rows, today, hour, settings);
  } catch (error) {
    if (['42P01','42703'].includes(error.code)) return [];
    throw error;
  }
}
