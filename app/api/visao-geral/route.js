import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { getUserIdFromRequest, getUserAccess } from '@/app/lib/server-access';
import { overviewCalendar } from '@/app/lib/overview-calendar';
import { ensureBoardTables, getVisiblePosts } from '@/app/lib/congregation-board-server';
import { getPublisherAssignments } from '@/app/lib/publisher-assignments';
import { recordOverviewChanges, ensureOverviewState } from '@/app/lib/overview-changes-server';
import { getOwnFieldGroup } from '@/app/lib/field-group-server';

const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
export const dynamic = 'force-dynamic';
const reply = (body, status = 200) => NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });

export async function GET(req) {
  const userId = getUserIdFromRequest(req);
  if (!userId) return reply({ message: 'Não autenticado.' }, 401);
  let client;
  try {
    client = await pool.connect();
    if (!await getUserAccess(client, userId)) return reply({ message: 'Conta não encontrada.' }, 401);
    const today = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Sao_Paulo' });
    const { calendar, meetings, cancelled, events } = await overviewCalendar(client, today);
    await ensureBoardTables(client);
    const assignments = await getPublisherAssignments(client, { publisherId: userId, futureOnly: true });
    const changes = await recordOverviewChanges(client, userId, calendar, assignments, today);
    const group = await getOwnFieldGroup(client, userId);
    return reply({ meetings, cancelled, events, posts: await getVisiblePosts(client, userId), changes, group });
  } catch { return reply({ message: 'Não foi possível carregar a agenda da congregação.' }, 500); }
  finally { client?.release(); }
}

export async function POST(req) {
  const userId = getUserIdFromRequest(req);
  if (!userId) return reply({ message: 'Não autenticado.' }, 401);
  const origin = req.headers.get('origin');
  if (origin && origin !== new URL(req.url).origin) return reply({ message: 'Origem da solicitação inválida.' }, 403);
  let body;
  try { body = await req.json(); } catch { return reply({ message: 'Dados inválidos.' }, 400); }
  if (!Array.isArray(body?.ids) || !body.ids.length || body.ids.length > 20 || body.ids.some(id => typeof id !== 'string' || id.length > 200)) return reply({ message: 'Avisos inválidos.' }, 400);
  let client;
  try {
    client = await pool.connect();
    if (!await getUserAccess(client, userId)) return reply({ message: 'Conta não encontrada.' }, 401);
    await ensureOverviewState(client);
    await client.query(`UPDATE visao_geral_estado SET mudancas = COALESCE((
      SELECT jsonb_agg(item) FROM jsonb_array_elements(mudancas) item WHERE NOT (item->>'id' = ANY($2::text[]))
    ), '[]'::jsonb) WHERE publicador_id = $1`, [userId, body.ids]);
    return reply({ message: 'Avisos marcados como vistos.' });
  } catch { return reply({ message: 'Não foi possível marcar os avisos como vistos.' }, 500); }
  finally { client?.release(); }
}
