import { authorizeRequest } from '@/app/lib/request-authorization';
import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { getUserIdFromRequest, getUserPermissions } from '@/app/lib/server-access';
import { isAllowed } from '@/app/lib/access-control';
import { registerAuditLog } from '@/app/lib/audit-log';
import { getWeekStart } from '@/app/lib/mechanical-assignments';
import { getCalendarContext } from '@/app/lib/meeting-calendar-service';
import { dateOnly, meetingCancellation } from '@/app/lib/meeting-calendar';
import { colunasLegadas, gravarAtribuicaoMecanica } from '@/app/lib/mechanical-assignment-save';

export const dynamic = 'force-dynamic';
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });

export async function DELETE(request) {
    const denied = await authorizeRequest(request, 'DELETE');
    if (denied) return denied;
    const ids = (new URL(request.url).searchParams.get('reuniao_ids') || '').split(',').map(Number);
    if (!ids.length || ids.length > 7 || ids.some(id => !Number.isSafeInteger(id) || id <= 0) || new Set(ids).size !== ids.length) {
        return NextResponse.json({ message: 'Reuniões inválidas.' }, { status: 400 });
    }
    const client = await pool.connect();
    let transaction = false;
    try {
        const userId = getUserIdFromRequest(request);
        const permissions = await getUserPermissions(client, userId);
        if (!isAllowed(permissions, 'privilegios_mecanicos_editar', 'actions')) return NextResponse.json({ message: 'Acesso negado.' }, { status: 403 });
        await client.query('BEGIN'); transaction = true;
        const { rows } = await client.query('SELECT id, data FROM reunioes_registro WHERE id=ANY($1::int[]) AND cancelada=FALSE ORDER BY id FOR UPDATE', [ids]);
        if (rows.length !== ids.length || new Set(rows.map(m => getWeekStart(m.data))).size !== 1) {
            await client.query('ROLLBACK'); transaction = false;
            return NextResponse.json({ message: 'Selecione reuniões ativas de uma mesma semana.' }, { status: 400 });
        }
        await client.query('DELETE FROM reunioes_privilegios WHERE reuniao_id=ANY($1::int[])', [ids]);
        const columns = [...new Set(Object.values(colunasLegadas))];
        await client.query(`UPDATE reunioes_registro SET ${columns.map(column => `${column}=NULL`).join(', ')} WHERE id=ANY($1::int[])`, [ids]);
        await registerAuditLog(client, { userId, action: 'privilegios_excluidos', entity: 'reuniao', entityId: ids.join(','), details: { reuniao_ids: ids } });
        await client.query('COMMIT'); transaction = false;
        return NextResponse.json({ message: 'Privilégios removidos. As reuniões foram preservadas.' });
    } catch {
        if (transaction) await client.query('ROLLBACK');
        return NextResponse.json({ message: 'Não foi possível excluir os privilégios.' }, { status: 500 });
    } finally { client.release(); }
}

export async function GET(request) {
  const denied = await authorizeRequest(request, 'GET');
  if (denied) return denied;
    const url = new URL(request.url);
    const ids = (url.searchParams.get('reuniao_ids') || url.searchParams.get('reuniao_id') || '')
        .split(',').filter(Boolean).map(Number);
    if (!ids.length) return NextResponse.json([]);
    if (!ids.every(id => Number.isInteger(id) && id > 0)) {
        return NextResponse.json({ message: 'Reuniões inválidas.' }, { status: 400 });
    }
    const client = await pool.connect();
    try {
        const result = await client.query(`
            SELECT rp.*, pt.nome AS privilegio_nome, p.nome_completo AS publicador_nome
            FROM reunioes_privilegios rp
            JOIN privilegios_tipos pt ON pt.id = rp.privilegio_tipo_id
            LEFT JOIN publicadores p ON p.id = rp.publicador_id
            WHERE rp.reuniao_id = ANY($1::int[])
        `, [ids]);
        return NextResponse.json(result.rows);
    } catch (error) {
        console.error('Erro ao buscar privilégios:', error);
        return NextResponse.json({ message: 'Erro ao buscar atribuições.' }, { status: 500 });
    } finally {
        client.release();
    }
}

export async function POST(request) {
  const denied = await authorizeRequest(request, 'POST');
  if (denied) return denied;
    const body = await request.json();
    // Preserve support for the single-meeting form used elsewhere.
    const meetings = body.reunioes || [{ reuniao_id: body.reuniao_id, assignments: body.assignments }];
    if (!Array.isArray(meetings) || !meetings.length || meetings.some(m =>
        !Number.isInteger(m?.reuniao_id) || m.reuniao_id <= 0 || !Array.isArray(m.assignments) ||
        m.assignments.some(a => !Number.isInteger(a?.tipo_id) || a.tipo_id <= 0 ||
            (a.publicador_id != null && (!Number.isInteger(a.publicador_id) || a.publicador_id <= 0)) ||
            (Object.hasOwn(a, 'publicador_anterior') && a.publicador_anterior !== null && (!Number.isInteger(a.publicador_anterior) || a.publicador_anterior <= 0))) ||
        new Set(m.assignments.map(a => a.tipo_id)).size !== m.assignments.length) ||
        new Set(meetings.map(m => m.reuniao_id)).size !== meetings.length) {
        return NextResponse.json({ message: 'Reuniões ou designações inválidas.' }, { status: 400 });
    }
    const client = await pool.connect();
    let transaction = false;
    try {
        const userId = getUserIdFromRequest(request);
        const permissions = await getUserPermissions(client, userId);
        if (!isAllowed(permissions, 'privilegios_mecanicos_editar', 'actions')) {
            return NextResponse.json({ message: 'Acesso negado.' }, { status: 403 });
        }
        await client.query('BEGIN');
        transaction = true;
        const ids = meetings.map(m => m.reuniao_id);
        const meetingRes = await client.query('SELECT id, data, tipo, cancelada FROM reunioes_registro WHERE id = ANY($1::int[]) AND cancelada = FALSE ORDER BY id FOR UPDATE', [ids]);
        const context = await getCalendarContext(client);
        if (meetingRes.rows.some(m => meetingCancellation(m, context.events, context.configs.get(dateOnly(m.data).slice(0, 4))).cancelado)) {
            await client.query('ROLLBACK');
            transaction = false;
            return NextResponse.json({ message: 'Uma reunião foi cancelada. Atualize a agenda antes de designar.' }, { status: 400 });
        }
        const typeRes = await client.query('SELECT id, nome FROM privilegios_tipos');
        const types = new Map(typeRes.rows.map(t => [t.id, t.nome]));
        const publisherIds = meetings.flatMap(m => m.assignments.map(a => a.publicador_id).filter(Boolean));
        const pubRes = await client.query('SELECT id FROM publicadores WHERE id = ANY($1::int[])', [publisherIds]);
        const publishers = new Set(pubRes.rows.map(p => p.id));
        if (meetingRes.rows.length !== ids.length || new Set(meetingRes.rows.map(m => getWeekStart(m.data))).size > 1 ||
            meetings.some(m => m.assignments.some(a => !types.has(a.tipo_id) || (a.publicador_id && !publishers.has(a.publicador_id))))) {
            await client.query('ROLLBACK');
            transaction = false;
            return NextResponse.json({ message: 'Verifique os publicadores, privilégios e a semana selecionada.' }, { status: 400 });
        }
        if (meetings.some(meeting => meeting.assignments.some(a => Object.hasOwn(a, 'publicador_anterior')))) {
            const atuais = await client.query(`SELECT reuniao_id, privilegio_tipo_id, publicador_id FROM reunioes_privilegios
                WHERE reuniao_id = ANY($1::int[])`, [ids]);
            const porVaga = new Map(atuais.rows.map(a => [`${a.reuniao_id}:${a.privilegio_tipo_id}`, a.publicador_id]));
            if (meetings.some(meeting => meeting.assignments.some(a => Object.hasOwn(a, 'publicador_anterior') &&
                (porVaga.get(`${meeting.reuniao_id}:${a.tipo_id}`) ?? null) !== a.publicador_anterior))) {
                await client.query('ROLLBACK');
                transaction = false;
                return NextResponse.json({ message: 'A escala mudou desde que você abriu o modal. Reabra a edição para carregar as designações atuais.' }, { status: 409 });
            }
        }
        for (const meeting of meetings) {
            // Preserve types that were not submitted, including inactive types.
            await client.query('DELETE FROM reunioes_privilegios WHERE reuniao_id = $1 AND privilegio_tipo_id = ANY($2::int[])',
                [meeting.reuniao_id, meeting.assignments.map(a => a.tipo_id)]);
            for (const assignment of meeting.assignments) {
                await gravarAtribuicaoMecanica(client, {
                    reuniaoId: meeting.reuniao_id, tipoId: assignment.tipo_id,
                    publicadorId: assignment.publicador_id, privilegio: types.get(assignment.tipo_id),
                });
            }
        }
        await registerAuditLog(client, {
            userId, action: 'privilegios_atribuidos', entity: 'reuniao', entityId: ids.join(','),
            details: { reuniao_ids: ids, total: publisherIds.length }
        });
        await client.query('COMMIT');
        transaction = false;
        return NextResponse.json({ message: 'Designações da semana salvas com sucesso.' });
    } catch (error) {
        if (transaction) await client.query('ROLLBACK');
        console.error('Erro ao salvar privilégios:', error);
        return NextResponse.json({ message: 'Erro ao salvar designações.' }, { status: 500 });
    } finally {
        client.release();
    }
}
