import { ensureResponseTables, assignmentVersion } from './assignment-response';
import { getActiveAssignments } from './alert-service';
import { REFUSAL_ASSIGNMENT_TYPES, refusalRecipientCondition } from './assignment-refusal-responsibles.js';
import { todayInBrazil } from './alerts';

const refusalsForRecipient = `FROM designacoes_recusas_avisos n
    JOIN designacoes_respostas r ON r.versao=n.versao
    JOIN publicadores p ON p.id=n.destinatario_id
    LEFT JOIN acessos_app a ON a.publicador_id=p.id
    LEFT JOIN grupos g ON g.id=p.grupo_id
    WHERE n.destinatario_id=$1 AND r.resposta='nao'
      AND ${refusalRecipientCondition("r.dados->>'origem'")}`;

// A primeira leitura fixa o início do acompanhamento sem reenviar o histórico.
// O cursor pertence ao consumidor e não altera a leitura do sininho no aplicativo.
export async function getRefusalUpdates(client, userId, today, after, sugerir) {
  if (after === undefined) {
    const { rows } = await client.query(`SELECT COALESCE(MAX(n.id), 0)::text AS cursor
      FROM designacoes_recusas_avisos n WHERE n.destinatario_id=$1`, [userId]);
    return { cursor: rows[0].cursor, avisos: [], temMais: false };
  }
  const { rows } = await client.query(`SELECT n.id, n.criado_em, n.versao,
    left(r.dados->>'data_reuniao', 10) AS data, r.dados->>'nome_parte' AS parte, r.dados->>'origem' AS origem,
    (SELECT COALESCE(NULLIF(trim(d.nome_chamado), ''), d.nome_completo) FROM publicadores d WHERE d.id=r.publicador_id) AS nome
    ${refusalsForRecipient} AND n.id > $2::bigint AND left(r.dados->>'data_reuniao', 10) >= $3
    ORDER BY n.id LIMIT 51`, [userId, after, today]);
  if (!rows.length) return { cursor: after, avisos: [], temMais: false };
  const batch = rows.slice(0, sugerir ? 3 : 50);
  const dates = batch.map(row => row.data).sort();
  const active = await getActiveAssignments(client, { today: dates[0], until: dates.at(-1) });
  const versions = new Map(active.map(item => [assignmentVersion(item), item]));
  const avisos = [];
  for (const row of batch) {
    const item = versions.get(row.versao);
    if (!item) continue;
    const aviso = {
      id: 'recusa:' + row.id, criadoEm: new Date(row.criado_em).toISOString(),
      area: Object.hasOwn(REFUSAL_ASSIGNMENT_TYPES, row.origem) ? REFUSAL_ASSIGNMENT_TYPES[row.origem] : 'Designações',
      publicador: row.nome || 'Publicador', parte: row.parte, data: row.data, urgente: row.data === today,
    };
    if (sugerir && item.origem === row.origem) {
      const sugestao = await sugerir(item, aviso.area);
      if (sugestao) aviso.substituicao = sugestao;
    }
    avisos.push(aviso);
  }
  return { cursor: String(batch.at(-1).id), temMais: rows.length > batch.length, avisos };
}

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
