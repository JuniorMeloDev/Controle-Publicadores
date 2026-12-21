import nodemailer from 'nodemailer';
import { formatDateBR } from './date-format.js';
import { createResponseLink, ensureResponseTables, assignmentVersion, withAssignmentResponses } from './assignment-response';
import { escapeEmailHtml, emailSender } from './email-layout';
import { getActiveAssignments } from './alert-service';
import { todayInBrazil } from './alerts';
import { refusalRecipientCondition } from './assignment-refusal-responsibles.js';

export function applicationOrigin() {
  const value = process.env.APP_URL || (process.env.VERCEL_PROJECT_PRODUCTION_URL ? `https://${process.env.VERCEL_PROJECT_PRODUCTION_URL}` : process.env.NODE_ENV !== 'production' ? 'http://localhost:3000' : '');
  if (!value) throw new Error('Configure APP_URL para enviar confirmações.');
  const url = new URL(value);
  if (!['https:', 'http:'].includes(url.protocol)) throw new Error('APP_URL inválida.');
  return url.origin;
}

export async function confirmationEmailContent(client, assignments) {
  if (!assignments.length) return { html: '', text: '', assignments: [] };
  let current = await withAssignmentResponses(client, assignments, { initialize: false });
  const pending = current.filter(assignment => assignment.resposta === 'sem_resposta');
  const blocks = new Map();
  const origin = pending.length ? applicationOrigin() : null;
  for (const assignment of pending) {
    const link = await createResponseLink(client, assignment, origin);
    const label = `${assignment.nome_parte} — ${formatDateBR(assignment.data_reuniao instanceof Date ? assignment.data_reuniao.toISOString().slice(0, 10) : assignment.data_reuniao)}`;
    const separator = link.includes('#') ? '&' : '?';
    blocks.set(assignment.versao, {
      html: `<p style="margin-bottom:16px;"><strong>${escapeEmailHtml(label)}</strong><br>Caso não possa cumprir com sua designação, clique no botão abaixo:<br><a href="${escapeEmailHtml(link + separator + 'resposta=nao')}" style="display:inline-block;margin-top:6px;padding:8px 18px;background-color:#dc2626;color:#ffffff;text-decoration:none;border-radius:6px;font-weight:bold;font-size:14px;">Não</a></p>`,
      text: `\n${label}\nCaso não possa cumprir com sua designação, clique no botão abaixo:\nNão: ${link + separator + 'resposta=nao'}\n`,
    });
  }
  // A response may have been recorded while the invitation links were being created.
  if (blocks.size) current = await withAssignmentResponses(client, assignments, { initialize: false });
  const activeBlocks = current.filter(assignment => assignment.resposta === 'sem_resposta')
    .map(assignment => blocks.get(assignment.versao)).filter(Boolean);
  return {
    html: activeBlocks.map(block => block.html).join(''),
    text: activeBlocks.map(block => block.text).join(''),
    assignments: current.filter(assignment => assignment.resposta !== 'nao'),
  };
}

export async function deliverRefusalEmails(client) {
  await ensureResponseTables(client);
  if (!process.env.EMAIL_USER || !process.env.EMAIL_PASS) return;
  const currentVersions = (await getActiveAssignments(client, { today: todayInBrazil() })).map(assignmentVersion);
  const transport = nodemailer.createTransport({ service: 'gmail', auth: { user: process.env.EMAIL_USER, pass: process.env.EMAIL_PASS }, connectionTimeout: 10000, greetingTimeout: 10000, socketTimeout: 15000 });
  const { rows } = await client.query(`UPDATE designacoes_recusas_avisos n SET tentativa_em=NOW()
    FROM publicadores p LEFT JOIN acessos_app a ON a.publicador_id=p.id
    LEFT JOIN grupos g ON g.id=p.grupo_id, designacoes_respostas r
    WHERE n.destinatario_id=p.id AND r.versao=n.versao AND n.enviado_em IS NULL
    AND (n.tentativa_em IS NULL OR n.tentativa_em < NOW()-INTERVAL '15 minutes')
    AND n.versao=ANY($1::text[])
    AND ${refusalRecipientCondition("r.dados->>'origem'")}
    AND NULLIF(trim(p.email),'') IS NOT NULL
    RETURNING n.id, p.email, r.dados`, [currentVersions]);
  for (const row of rows) {
    try {
      const a = row.dados;
      const text = `${a.nome_chamado?.trim() || a.nome_completo || 'Publicador'} não poderá cumprir a designação ${a.nome_parte} em ${formatDateBR(a.data_reuniao instanceof Date ? a.data_reuniao.toISOString().slice(0, 10) : a.data_reuniao)}. É necessário escolher um substituto.`;
      const result = await transport.sendMail({ from: emailSender(process.env.EMAIL_USER), to: row.email, subject: 'Designação recusada — substituição necessária', text });
      if (result.rejected?.length) throw new Error('Email rejeitado');
      await client.query('UPDATE designacoes_recusas_avisos SET enviado_em=NOW() WHERE id=$1', [row.id]);
    } catch { /* The durable notification remains available; cron retries failed email deliveries. */ }
  }
}
