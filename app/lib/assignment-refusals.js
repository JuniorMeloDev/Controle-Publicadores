import { ensureResponseTables, assignmentVersion } from './assignment-response';
import { getActiveAssignments } from './alert-service';
import { refusalRecipientCondition } from './assignment-refusal-responsibles.js';
import { todayInBrazil } from './alerts';

export async function getRefusalNotifications(client, userId, { today = todayInBrazil(), versions } = {}) {
  await ensureResponseTables(client);
  const activeVersions = versions ?? (await getActiveAssignments(client, { today })).map(assignmentVersion);
  const { rows } = await client.query(`SELECT n.id, r.dados FROM designacoes_recusas_avisos n
    JOIN designacoes_respostas r ON r.versao=n.versao
    JOIN publicadores p ON p.id=n.destinatario_id
    LEFT JOIN acessos_app a ON a.publicador_id=p.id
    LEFT JOIN grupos g ON g.id=p.grupo_id
    WHERE n.destinatario_id=$1 AND n.versao=ANY($2::text[])
      AND ${refusalRecipientCondition("r.dados->>'origem'")}
    ORDER BY n.criado_em DESC`, [userId, activeVersions]);
  return rows.map(row => ({ id: `recusa:${row.id}`, title: 'Designação recusada',
    detail: `${row.dados.nome_completo || 'Publicador'} — ${row.dados.nome_parte}. Escolha um substituto.`,
    date: String(row.dados.data_reuniao).slice(0, 10), category: 'designacao', href: '/admin/minhas-designacoes', overdue: true }));
}
