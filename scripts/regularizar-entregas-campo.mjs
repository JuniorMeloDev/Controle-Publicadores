import nextEnv from '@next/env';
import pg from 'pg';
import { readFieldService, mutateFieldService } from '../app/lib/field-service-server.js';
import { fieldDashboard, fieldToday } from '../app/lib/field-status.js';
import { registerAuditLog } from '../app/lib/audit-log.js';

nextEnv.loadEnvConfig(process.cwd());
const apply = process.argv.includes('--aplicar');
const client = new pg.Client({ connectionString: process.env.POSTGRES_URL });
await client.connect();
try {
  await client.query('BEGIN');
  await client.query('SELECT pg_advisory_xact_lock(73428191)');
  const data = await readFieldService(client);
  const today = fieldToday();
  const { current, events } = fieldDashboard(data, today);
  const changes = [];
  for (const event of current) {
    const { id, outing, delivery, date, entry } = event;
    if (!outing || delivery || date > today || !outing.dirigente_publicador_id || entry.queued || entry.review || event.result) continue;
    // Do not infer past group supervision from today's group membership.
    if (Object.values(outing.territorios_por_grupo || {}).some(ids => ids.includes(id))) continue;
    const previous = data.designacoes.filter(d => d.territorio_id === id);
    if (previous.some(d => !(d.data_conclusao || d.data_transferencia || d.data_devolucao) || (d.data_conclusao || d.data_transferencia || d.data_devolucao) >= date)) continue;
    const last = previous.map(d => d.data_conclusao || d.data_transferencia || d.data_devolucao).sort().at(-1) || '';
    if (events.some(e => e !== event && e.id === id && e.outing && e.date > last && !e.entry.review && !e.result)) continue;
    if (data.resultados.some(r => r.territorio_id === id && r.data >= date)) continue;
    const change = { numero: data.territorios.find(t => t.id === id).numero, territorio_id: id,
      saida_id: outing.id, data: date, responsavel: outing.dirigente_publicador_id };
    if (apply) {
      await mutateFieldService(client, { entity: 'saidas', action: 'link', id: outing.id, territorio_id: id });
      await registerAuditLog(client, { action: 'campo_regularizacao_entrega', entity: 'campo_saidas', entityId: outing.id, details: change });
    }
    changes.push(change);
  }
  await client.query(apply ? 'COMMIT' : 'ROLLBACK');
  console.log(apply ? 'Regularizadas' : 'Prévia', changes);
} finally { await client.end(); }
