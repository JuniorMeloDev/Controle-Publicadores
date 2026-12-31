import { Pool } from 'pg';
import { after, NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { readFieldService, mutateFieldService } from '@/app/lib/field-service-server';
import { readFieldOutingBlocks } from '@/app/lib/field-service-batch';
import { registerAuditLog } from '@/app/lib/audit-log';
import { getUserIdFromRequest } from '@/app/lib/server-access';
import { personalAction } from '@/app/lib/personal-territories';
import { fieldId } from '@/app/lib/field-service';
import { prepareFieldMap, saveFieldMap } from '@/app/lib/field-map';
import { deliverBellPushes } from '@/app/lib/bell-push';
import { todayInBrazil } from '@/app/lib/alerts';
import { deliverFieldPushes } from '@/app/lib/field-push';

export const dynamic = 'force-dynamic';
export const maxDuration = 60;
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });

function failure(error) {
  if (error.code === '42703') return NextResponse.json({ message: 'Atualize o banco com npm run migrate:field-service para usar o planejamento de campo.' }, { status: 503 });
  if (error.code === '42P01') return NextResponse.json({ message: 'O Serviço de Campo precisa da migração do banco de dados.' }, { status: 503 });
  if (error.code === '23505') return NextResponse.json({ message: 'Já existe um cadastro igual ou uma designação aberta para este território.' }, { status: 409 });
  if (error.code === '23503') return NextResponse.json({ message: 'Uma seleção não está mais disponível. Atualize a página.' }, { status: 409 });
  if (error.status) return NextResponse.json({ message: error.message }, { status: error.status });
  console.error('Erro no Serviço de Campo:', error.code || error.name);
  return NextResponse.json({ message: 'Não foi possível concluir a solicitação. Tente novamente.' }, { status: 500 });
}
export async function GET(request) {
  const denied = await authorizeRequest(request, 'GET');
  if (denied) return denied;
  let client;
  try {
    client = await pool.connect();
    const outingId = new URL(request.url).searchParams.get('quadrasSaida');
    const data = outingId === null ? await readFieldService(client) : await readFieldOutingBlocks(client, outingId);
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) { return failure(error); }
  finally { client?.release(); }
}
export async function POST(request) {
  const denied = await authorizeRequest(request, 'POST');
  if (denied) return denied;
  let client;
  let transaction = false;
  try {
    let body;
    let map;
    try {
      if (request.headers?.get('content-type')?.includes('multipart/form-data')) {
        const form = await request.formData();
        body = JSON.parse(form.get('dados'));
        if (body.entity !== 'territorios' || body.action !== 'save') return NextResponse.json({ message: 'Anexo não permitido neste cadastro.' }, { status: 400 });
        map = await prepareFieldMap(form.get('arquivo'));
      } else body = await request.json();
    } catch (error) { return NextResponse.json({ message: error.status ? error.message : 'Dados inválidos.' }, { status: 400 }); }
    client = await pool.connect();
    await client.query('BEGIN');
    transaction = true;
    let result;
    try {
      if (body?.entity === 'designacoes' && ['result','blocks'].includes(body.action)) {
        const id = fieldId(body.delivery);
        const data = await personalAction(client, null, body, undefined, id);
        if (body.action === 'blocks') {
          await client.query('COMMIT');
          transaction = false;
          return NextResponse.json(data);
        }
        result = { ...data, id, ids: [id] };
      } else result = await mutateFieldService(client, body);
    }
    catch (error) { if (!error.code && !error.status) error.status = 400; throw error; }
    if (map) await saveFieldMap(client, result.id, map);
    const { pushIds, cancelamento, previousResult, previousDelivery, ...response } = result;
    await registerAuditLog(client, { userId: getUserIdFromRequest(request), action: `campo_${body.entity}_${body.action}`, entity: `campo_${body.entity}`, entityId: result.id, details: { ...body, previousResult, previousDelivery, ids: result.ids, ...(result.transferencia ? { transferencia: result.transferencia } : {}), ...(result.transferencias?.length ? { transferencias_registradas: result.transferencias } : {}), ...(result.entregas_anteriores_removidas ? { entregas_anteriores_removidas: result.entregas_anteriores_removidas } : {}), ...(cancelamento ? { cancelamento } : {}), ...(map ? { mapa: map.name } : {}) } });
    await client.query('COMMIT');
    transaction = false;
    if (body.entity === 'saidas' && ['save', 'batch'].includes(body.action) && result.ids?.length) after(async () => {
      try { await deliverBellPushes(pool, { today: todayInBrazil(), leaderOutings: result.ids }); }
      catch (error) { console.error('Falha no aviso ao dirigente', error.code || error.name); }
    });
    if (result.reminderDelivery) after(async () => {
      try { await deliverBellPushes(pool, { today: todayInBrazil(), fieldOnly: result.reminderDelivery }); }
      catch (error) { console.error('Falha no lembrete de campo:', error.code || error.name); }
    });
    if (pushIds?.length) after(async () => {
      try { await deliverFieldPushes(pool, pushIds); }
      catch (error) { console.error('Falha no envio de Web Push de campo:', error.code || error.name); }
    });
    return NextResponse.json(response);
  } catch (error) {
    if (transaction) await client.query('ROLLBACK');
    return failure(error);
  } finally { client?.release(); }
}
