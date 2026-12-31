import { authorizeRequest } from '@/app/lib/request-authorization';
import { NextResponse } from 'next/server';
import { getUserIdFromRequest, getUserPermissions } from '@/app/lib/server-access';
import { isAllowed } from '@/app/lib/access-control';
import { registerAuditLog } from '@/app/lib/audit-log';
import { getCalendarContext, withCalendarState, lockAssignmentMeeting } from '@/app/lib/meeting-calendar-service';
import { validateCleaningGroups } from '@/app/lib/cleaning-groups';
import { Pool } from 'pg';

const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
});

export async function GET(request) {
  const denied = await authorizeRequest(request, 'GET');
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const start = searchParams.get('start');
  const end = searchParams.get('end');
  const group = searchParams.get('group');
  const month = searchParams.get('month');
  const includeYears = searchParams.get('includeYears') === '1';

  const client = await pool.connect();

  try {
    const context = await getCalendarContext(client);
    // Each meeting still has a weekly slot, even when only a general cleaning is saved.
    let query = `SELECT l.*, COALESCE(r.data, l.data) AS data, r.id AS reuniao_id,
        CASE WHEN l.grupos_ids IS NULL THEN l.grupo ELSE COALESCE((
          SELECT string_agg(g.nome_grupo, ', ' ORDER BY g.nome_grupo) FROM grupos g WHERE g.id = ANY(l.grupos_ids)
        ), '') END AS grupo,
        r.tipo, r.cancelada, r.motivo_cancelamento
        FROM (
          SELECT meeting.*, formato.geral FROM reunioes_registro meeting
          CROSS JOIN (VALUES (FALSE), (TRUE)) AS formato(geral)
        ) r FULL OUTER JOIN (
          SELECT l.*, COALESCE(l.reuniao_id, legacy.id) AS calendario_id
          FROM limpeza_semanal l LEFT JOIN reunioes_registro legacy ON legacy.data = l.data
        ) l ON l.calendario_id = r.id AND r.geral = (l.grupos_ids IS NOT NULL)
        WHERE (r.geral IS DISTINCT FROM TRUE OR l.id IS NOT NULL)`;
    const params = [];

    if (start) {
      query += ` AND COALESCE(r.data, l.data) >= $${params.length + 1}`;
      params.push(start);
    }
    if (end) {
      query += ` AND COALESCE(r.data, l.data) <= $${params.length + 1}`;
      params.push(end);
    }
    if (group) {
        const parameter = `$${params.length + 1}`;
        query += ` AND ((l.grupos_ids IS NULL AND l.grupo ILIKE '%' || ${parameter} || '%') OR EXISTS (
          SELECT 1 FROM grupos g WHERE g.id = ANY(l.grupos_ids) AND g.nome_grupo = ${parameter}
        ))`;
        params.push(group);
    }
    if (month) {
      query += ` AND EXTRACT(MONTH FROM COALESCE(r.data, l.data)) = $${params.length + 1}`;
      params.push(Number(month));
    }

    query += ` ORDER BY COALESCE(r.data, l.data) ASC, (l.grupos_ids IS NOT NULL), l.id`;

    const res = await client.query(query, params);
    const items = res.rows.map(row => withCalendarState(row, context));
    if (!includeYears) return NextResponse.json(items);

    const { rows: years } = await client.query(`
      SELECT EXTRACT(YEAR FROM data)::int AS year FROM reunioes_registro
      UNION
      SELECT EXTRACT(YEAR FROM l.data)::int AS year FROM limpeza_semanal l
      WHERE l.reuniao_id IS NULL AND l.data IS NOT NULL
      ORDER BY year DESC
    `);
    return NextResponse.json({ items, years: years.map(row => row.year) });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  } finally {
    client.release();
  }
}

export async function POST(request) {
  const denied = await authorizeRequest(request, 'POST');
  if (denied) return denied;
  const client = await pool.connect();
  try {
    const userId = getUserIdFromRequest(request);
    const perms = await getUserPermissions(client, userId);
    if (!isAllowed(perms, 'limpeza_semanal_editar', 'actions')) {
      return NextResponse.json({ message: 'Acesso negado' }, { status: 403 });
    }
    const body = await request.json();
    const { tarefas, responsaveis } = body;
    let { data, reuniao_id } = body;
    await client.query('BEGIN');
    const grupos = body.grupos_ids === undefined ? null : await validateCleaningGroups(client, body.grupos_ids);
    const grupo = grupos ? 'Limpeza Geral' : body.grupo;
    if (!tarefas?.trim() || !grupo?.trim()) throw new Error('Informe as tarefas e o grupo.');
    if (!reuniao_id) {
      const match = await client.query('SELECT id FROM reunioes_registro WHERE data = $1', [data]);
      reuniao_id = match.rows[0]?.id;
    }
    if (reuniao_id) {
      const meeting = await lockAssignmentMeeting(client, reuniao_id);
      data = meeting.data;
      if (!grupos) {
        const existing = await client.query('SELECT id FROM limpeza_semanal WHERE grupos_ids IS NULL AND (reuniao_id = $1 OR (reuniao_id IS NULL AND data = $2))', [reuniao_id, data]);
        if (existing.rows.length) throw new Error('Esta reunião já possui uma designação de limpeza semanal. Atualize a lista antes de editar.');
      }
    }

    const query = `
      INSERT INTO limpeza_semanal (data, tarefas, grupo, responsaveis, reuniao_id, grupos_ids)
      VALUES ($1, $2, $3, $4, $5, $6)
      RETURNING *
    `;
    const values = [data, tarefas, grupo, responsaveis, reuniao_id || null, grupos];

    const res = await client.query(query, values);
    await registerAuditLog(client, {
      userId,
      action: 'limpeza_criada',
      entity: 'limpeza',
      entityId: res.rows[0]?.id,
      details: { data, grupo, ...(grupos && { grupos_ids: grupos }) }
    });
    await client.query('COMMIT');
    return NextResponse.json(res.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    return NextResponse.json({ error: error.code ? 'Erro ao salvar limpeza.' : error.message }, { status: error.code ? 500 : 400 });
  } finally {
    client.release();
  }
}

export async function PUT(request) {
  const denied = await authorizeRequest(request, 'PUT');
  if (denied) return denied;
  const client = await pool.connect();
  try {
    const userId = getUserIdFromRequest(request);
    const perms = await getUserPermissions(client, userId);
    if (!isAllowed(perms, 'limpeza_semanal_editar', 'actions')) {
      return NextResponse.json({ message: 'Acesso negado' }, { status: 403 });
    }
    const body = await request.json();
    const { id, tarefas, responsaveis } = body;
    let { data, reuniao_id } = body;
    await client.query('BEGIN');
    const existing = await client.query('SELECT * FROM limpeza_semanal WHERE id = $1', [id]);
    if (!existing.rows.length) throw new Error('Designação de limpeza não encontrada.');
    const grupos = existing.rows[0].grupos_ids === null ? null : await validateCleaningGroups(client, body.grupos_ids);
    const grupo = grupos ? 'Limpeza Geral' : body.grupo;
    if (!tarefas?.trim() || !grupo?.trim()) throw new Error('Informe as tarefas e o grupo.');
    reuniao_id = existing.rows[0].reuniao_id || reuniao_id;
    if (reuniao_id) data = (await lockAssignmentMeeting(client, reuniao_id)).data;

    const query = `
      UPDATE limpeza_semanal
      SET data = $1, tarefas = $2, grupo = $3, responsaveis = $4, reuniao_id = $6, grupos_ids = $7
      WHERE id = $5
      RETURNING *
    `;
    const values = [data, tarefas, grupo, responsaveis, id, reuniao_id || null, grupos];

    const res = await client.query(query, values);
    await registerAuditLog(client, {
      userId,
      action: 'limpeza_atualizada',
      entity: 'limpeza',
      entityId: id,
      details: { data, grupo, ...(grupos && { grupos_ids: grupos }) }
    });
    await client.query('COMMIT');
    return NextResponse.json(res.rows[0]);
  } catch (error) {
    await client.query('ROLLBACK');
    return NextResponse.json({ error: error.code ? 'Erro ao salvar limpeza.' : error.message }, { status: error.code ? 500 : 400 });
  } finally {
    client.release();
  }
}

export async function DELETE(request) {
  const denied = await authorizeRequest(request, 'DELETE');
  if (denied) return denied;
  const { searchParams } = new URL(request.url);
  const id = searchParams.get('id');

  const client = await pool.connect();
  try {
    const userId = getUserIdFromRequest(request);
    const perms = await getUserPermissions(client, userId);
    if (!isAllowed(perms, 'limpeza_semanal_editar', 'actions')) {
      return NextResponse.json({ message: 'Acesso negado' }, { status: 403 });
    }
    await client.query('DELETE FROM limpeza_semanal WHERE id = $1', [id]);
    await registerAuditLog(client, {
      userId,
      action: 'limpeza_excluida',
      entity: 'limpeza',
      entityId: id
    });
    return NextResponse.json({ message: 'Deleted' });
  } catch (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  } finally {
    client.release();
  }
}
