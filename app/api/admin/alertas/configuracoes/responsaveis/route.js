import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { isAllowed } from '@/app/lib/access-control';
import { validateRefusalResponsibles } from '@/app/lib/assignment-refusal-responsibles';
import { ensureResponseTables } from '@/app/lib/assignment-response';
import { registerAuditLog } from '@/app/lib/audit-log';
import { getAbsenceRecipients } from '@/app/lib/meeting-absence-service';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserIdFromRequest, getUserPermissions } from '@/app/lib/server-access';

export const dynamic = 'force-dynamic';
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });

async function handle(request, method) {
  const denied = await authorizeRequest(request, method);
  if (denied) return denied;
  const userId = getUserIdFromRequest(request);
  const client = await pool.connect();
  let transaction = false;
  try {
    const permissions = await getUserPermissions(client, userId);
    if (!isAllowed(permissions, 'designacoes_confirmacoes', 'actions') || (method === 'PUT' && !isAllowed(permissions, 'configuracoes_editar', 'actions'))) {
      return NextResponse.json({ message: 'Sem permissão para configurar responsáveis por recusas.' }, { status: 403 });
    }
    let entries;
    if (method === 'PUT') {
      try { entries = validateRefusalResponsibles(await request.json()); }
      catch (error) { return NextResponse.json({ message: error.message }, { status: 400 }); }
    }
    await ensureResponseTables(client);
    const recipients = (await getAbsenceRecipients(client)).map(({ id, nome_completo }) => ({ id: Number(id), nome: nome_completo }));
    const { rows: campo } = await client.query(`SELECT p.id, p.nome_completo AS nome FROM publicadores p
      JOIN acessos_app a ON a.publicador_id=p.id LEFT JOIN grupos g ON g.id=p.grupo_id
      WHERE g.id IS NULL OR g.ativo ORDER BY p.nome_completo,p.id`);
    if (entries) {
      if (entries.some(([type, id]) => type === 'servico_campo' && !campo.some(person => person.id === id))) {
        return NextResponse.json({ message: 'Selecione um responsável pelo serviço de campo com acesso ao aplicativo.' }, { status: 400 });
      }
      if (entries.some(([type, id]) => type !== 'servico_campo' && !recipients.some(person => person.id === id))) {
        return NextResponse.json({ message: 'Selecione publicadores ativos com e-mail válido cadastrado.' }, { status: 400 });
      }
      await client.query('BEGIN');
      transaction = true;
      await client.query('LOCK TABLE designacoes_recusas_responsaveis IN SHARE ROW EXCLUSIVE MODE');
      const types = entries.map(([type]) => type);
      await client.query('DELETE FROM designacoes_recusas_responsaveis WHERE NOT (origem = ANY($1::text[]))', [types]);
      if (entries.length) {
        await client.query(`INSERT INTO designacoes_recusas_responsaveis (origem, publicador_id)
          SELECT * FROM unnest($1::text[], $2::int[])
          ON CONFLICT (origem) DO UPDATE SET publicador_id = EXCLUDED.publicador_id`,
        [types, entries.map(([, id]) => id)]);
      }
      await registerAuditLog(client, { userId, action: 'alertas_recusas_responsaveis_configurados', entity: 'alertas', details: Object.fromEntries(entries) });
      await client.query('COMMIT');
      transaction = false;
    } else {
      const { rows } = await client.query('SELECT origem, publicador_id FROM designacoes_recusas_responsaveis');
      entries = rows.map(row => [row.origem, row.publicador_id]);
    }
    return NextResponse.json({ responsaveis: Object.fromEntries(entries), publicadores: recipients, campo }, { headers: { 'Cache-Control': 'private, no-store' } });
  } catch (error) {
    if (transaction) await client.query('ROLLBACK');
    console.error('Falha ao configurar responsáveis por recusas:', error.code || error.name);
    return NextResponse.json({ message: 'Não foi possível carregar ou salvar os responsáveis.' }, { status: 500 });
  } finally { client.release(); }
}

export async function GET(request) { return handle(request, 'GET'); }
export async function PUT(request) { return handle(request, 'PUT'); }
