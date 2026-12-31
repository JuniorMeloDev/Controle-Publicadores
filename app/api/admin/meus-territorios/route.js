import { Pool } from 'pg';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserIdFromRequest } from '@/app/lib/server-access';
import { registerAuditLog } from '@/app/lib/audit-log';
import { personalAction, personalTerritories } from '@/app/lib/personal-territories';

const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
async function handle(request, method) {
  const denied = await authorizeRequest(request, method);
  if (denied) return denied;
  const userId = getUserIdFromRequest(request);
  if (!userId) return NextResponse.json({}, { status: 401 });
  const client = await pool.connect();
  try {
    if (method === 'GET') return NextResponse.json(await personalTerritories(client, userId), { headers: { 'Cache-Control': 'private, no-store' } });
    const body = await request.json();
    await client.query('BEGIN');
    const response = await personalAction(client, userId, body);
    if (body.action !== 'blocks') await registerAuditLog(client, { userId, action: 'campo_resultado_pessoal', entity: 'campo_designacoes', entityId: body.delivery, details: body });
    await client.query('COMMIT');
    return NextResponse.json(response);
  } catch (error) {
    if (method === 'POST') await client.query('ROLLBACK');
    return NextResponse.json({ message: error.status ? error.message : 'Não foi possível acessar a entrega. Atualize a página.' }, { status: error.status || 400 });
  } finally { client.release(); }
}
export const GET = request => handle(request, 'GET');
export const POST = request => handle(request, 'POST');
