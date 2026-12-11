import { authorizeRequest } from '@/app/lib/request-authorization';
import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { getPublisherAssignments } from '@/app/lib/publisher-assignments';
import { todayInBrazil } from '@/app/lib/alerts';
import { addCalendarDays } from '@/app/lib/meeting-calendar';

export const dynamic = 'force-dynamic';

const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
});

export async function GET(request) {
  const denied = await authorizeRequest(request, 'GET');
  if (denied) return denied;
  const origem = new URL(request.url).searchParams.get('origem');
  if (origem !== null && origem !== 'vida_ministerio') {
    return NextResponse.json({ message: 'Origem do histórico inválida.' }, { status: 400 });
  }
  const client = await pool.connect();
  try {
    const hoje = todayInBrazil();
    const assignments = await getPublisherAssignments(client, {
      since: addCalendarDays(hoje, -90),
      ...(origem && { origem, until: hoje }),
    });
    
    return NextResponse.json(assignments.reverse(), { status: 200 });

  } catch (err) {
    console.error('Erro ao buscar histórico:', err);
    return NextResponse.json({ message: 'Erro ao buscar histórico.' }, { status: 500 });
  } finally {
    client.release();
  }
}
