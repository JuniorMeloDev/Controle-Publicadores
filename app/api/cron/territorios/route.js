import { Pool } from 'pg';
import { NextResponse } from 'next/server';
import { deliverBellPushes } from '@/app/lib/bell-push';
import { todayInBrazil } from '@/app/lib/alerts';

export const dynamic = 'force-dynamic';
export const maxDuration = 300;
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
export async function GET(request) {
  if (!process.env.CRON_SECRET || request.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ message: 'Não autorizado.' }, { status: 401 });
  }
  const push = await deliverBellPushes(pool, { today: todayInBrazil(), fieldOnly: true });
  return NextResponse.json({ push }, { status: push?.failed ? 503 : 200 });
}
