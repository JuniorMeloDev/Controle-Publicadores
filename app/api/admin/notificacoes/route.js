import { authorizeRequest } from '@/app/lib/request-authorization';
import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { getUserIdFromRequest } from '@/app/lib/server-access';
import { getBellNotifications } from '@/app/lib/bell-notifications';
import { todayInBrazil } from '@/app/lib/alerts';

export const dynamic = 'force-dynamic';
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });

async function handle(request, method) {
    const denied = await authorizeRequest(request, method);
    if (denied) return denied;
    const userId = getUserIdFromRequest(request);
    if (!userId) return NextResponse.json({ message: 'Não autorizado.' }, { status: 401 });
    let selected;
    if (method !== 'GET') {
        const body = await request.json().catch(() => null);
        if (!Array.isArray(body?.ids) || body.ids.length > 500 || body.ids.some(id => typeof id !== 'string')) {
            return NextResponse.json({ message: 'Notificações inválidas.' }, { status: 400 });
        }
        selected = new Set(body.ids);
    }
    const client = await pool.connect();
    try {
        let notifications = await getBellNotifications(client, userId, todayInBrazil(), { includeBoard: true });
        if (selected?.size) {
            const ids = notifications.filter(n => selected.has(n.id)).map(n => n.id);
            if (ids.length && method === 'DELETE') {
                await client.query(`INSERT INTO alertas_lidos (publicador_id, notificacao_id, excluida_em)
                    SELECT $1, unnest($2::text[]), NOW()
                    ON CONFLICT (publicador_id, notificacao_id) DO UPDATE SET excluida_em = NOW()
                    WHERE alertas_lidos.excluida_em IS NULL`, [userId, ids]);
                notifications = notifications.filter(n => !selected.has(n.id));
            } else if (ids.length) {
                await client.query(`INSERT INTO alertas_lidos (publicador_id, notificacao_id)
                    SELECT $1, unnest($2::text[]) ON CONFLICT DO NOTHING`, [userId, ids]);
                notifications = notifications.map(n => selected.has(n.id) ? { ...n, read: true } : n);
            }
        }
        return NextResponse.json({ notifications, unread: notifications.filter(n => !n.read).length }, { headers: { 'Cache-Control': 'no-store' } });
    } catch (error) {
        console.error('Falha ao carregar notificações:', error.message);
        return NextResponse.json({ message: 'Não foi possível carregar as notificações.' }, { status: 500 });
    } finally { client.release(); }
}

export async function GET(request) {
    return handle(request, 'GET');
}

export async function POST(request) {
    return handle(request, 'POST');
}

export async function DELETE(request) {
    return handle(request, 'DELETE');
}
