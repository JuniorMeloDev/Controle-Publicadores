import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { ensureGroupLeadership } from '@/app/lib/field-group-server';
import { organizePublisherGroups, publisherGroupsPdf } from '@/app/lib/publisher-groups-pdf';

export const dynamic = 'force-dynamic';
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });

export async function GET(request) {
    const denied = await authorizeRequest(request, 'GET');
    if (denied) return denied;
    const groupName = new URL(request.url).searchParams.get('grupo') || null;
    let client;
    try {
        client = await pool.connect();
        await ensureGroupLeadership(client);
        const { rows } = await client.query(`SELECT g.id AS grupo_id, g.nome_grupo, to_jsonb(g)->>'cor_mapa' AS cor_mapa,
            g.superintendente_id, g.ajudante_id, p.id AS publicador_id,
            p.nome_chamado, p.nome_completo
            FROM grupos g LEFT JOIN publicadores p ON p.grupo_id = g.id
            WHERE g.ativo = TRUE AND lower(trim(g.nome_grupo)) NOT IN ('inativos', 'removidos')
              AND ($1::text IS NULL OR g.nome_grupo = $1)
            UNION ALL
            SELECT NULL, 'Sem grupo', NULL, NULL, NULL, p.id, p.nome_chamado, p.nome_completo
            FROM publicadores p WHERE p.grupo_id IS NULL AND ($1::text IS NULL OR $1 = '—')`, [groupName]);
        if (groupName && !rows.length) return NextResponse.json({ message: 'O grupo selecionado está indisponível para exportação.' }, { status: 404 });
        const pdf = publisherGroupsPdf(organizePublisherGroups(rows));
        return new NextResponse(pdf, { headers: {
            'Content-Type': 'application/pdf',
            'Content-Disposition': 'attachment; filename="publicadores-por-grupo.pdf"',
            'Cache-Control': 'private, no-store',
            'X-Content-Type-Options': 'nosniff',
        }});
    } catch (error) {
        console.error('Falha ao exportar publicadores por grupo:', error.code || error.name);
        return NextResponse.json({ message: 'Não foi possível exportar os publicadores.' }, { status: 500 });
    } finally { client?.release(); }
}
