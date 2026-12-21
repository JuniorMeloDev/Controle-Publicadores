import { ensureResponseTables, assignmentVersion } from './assignment-response';
import { getActiveAssignments } from './alert-service';
import { refusalRecipientCondition } from './assignment-refusal-responsibles.js';
import { todayInBrazil } from './alerts';

const refusalsForRecipient = `FROM designacoes_recusas_avisos n
    JOIN designacoes_respostas r ON r.versao=n.versao
    JOIN publicadores p ON p.id=n.destinatario_id
    LEFT JOIN acessos_app a ON a.publicador_id=p.id
    LEFT JOIN grupos g ON g.id=p.grupo_id
    WHERE n.destinatario_id=$1 AND r.resposta='nao'
      AND ${refusalRecipientCondition("r.dados->>'origem'")}`;

export async function getRefusalNotifications(client, userId, { today = todayInBrazil(), versions } = {}) {
  await ensureResponseTables(client);
  const activeVersions = versions ?? (await getActiveAssignments(client, { today })).map(assignmentVersion);
  const { rows } = await client.query(`SELECT n.id, r.dados,
    (SELECT COALESCE(NULLIF(trim(d.nome_chamado), ''), d.nome_completo) FROM publicadores d WHERE d.id=r.publicador_id) AS nome
    ${refusalsForRecipient} AND n.versao=ANY($2::text[])
    ORDER BY n.criado_em DESC`, [userId, activeVersions]);
  return rows.map(row => ({ id: `recusa:${row.id}`, title: 'Designação recusada',
    detail: `${row.nome || row.dados.nome_chamado?.trim() || row.dados.nome_completo || 'Publicador'} — ${row.dados.nome_parte}. Escolha um substituto.`,
    origemRecusa: row.dados.origem,
    date: String(row.dados.data_reuniao).slice(0, 10), category: 'designacao', href: '/admin/minhas-designacoes', overdue: true }));
}

export async function getRefusedAssignment(client, userId, noticeId, today) {
  await ensureResponseTables(client);
  const { rows: [refusal] } = await client.query(`SELECT n.versao, r.publicador_id, r.dados->>'data_reuniao' AS data
    ${refusalsForRecipient} AND n.id=$2`, [userId, noticeId]);
  const date = refusal?.data?.slice(0, 10);
  if (!date || date < today) return null;
  const assignments = await getActiveAssignments(client, { publisherId: refusal.publicador_id, today: date, until: date });
  return assignments.find(assignment => assignmentVersion(assignment) === refusal.versao) ?? null;
}
