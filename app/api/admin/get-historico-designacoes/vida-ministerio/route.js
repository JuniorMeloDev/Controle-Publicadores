import { authorizeRequest } from '@/app/lib/request-authorization';
import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { buildLifeMinistryHistory, getLifeMinistryHistory, lifeMinistryHistoryParts } from '@/app/lib/life-ministry-history';

const pool = new Pool({ connectionString: process.env.POSTGRES_URL });

export async function GET(request) {
    const denied = await authorizeRequest(request, 'GET');
    if (denied) return denied;

    const publisherId = new URL(request.url).searchParams.get('publicador');
    if (publisherId !== null && (!/^[1-9]\d{0,9}$/.test(publisherId) || Number(publisherId) > 2147483647)) {
        return NextResponse.json({ message: 'Publicador inválido.' }, { status: 400 });
    }

    let client;
    try {
        client = await pool.connect();
        const designacoes = buildLifeMinistryHistory(await getLifeMinistryHistory(client, publisherId));
        if (publisherId) {
            return NextResponse.json({ designacoes: designacoes.filter(entry => String(entry.publicador_id) === publisherId)
                .map(({ id, data, parte, tema, ajudante, leitor, titular, funcao }) => ({ id, data, parte, tema, ajudante, leitor, titular, funcao })) });
        }
        const { rows: publicadores } = await client.query(`
            SELECT id, COALESCE(NULLIF(trim(nome_chamado), ''), nome_completo) AS nome, nome_completo
            FROM publicadores
        `);
        return NextResponse.json({ publicadores, partes: lifeMinistryHistoryParts,
            designacoes: designacoes.filter(entry => !entry.secundario)
                .map(({ id, data, parte, nome, tema, ajudante, leitor, funcao }) => ({ id, data, parte, nome, tema, ajudante, leitor, funcao })) });
    } catch (error) {
        console.error('Erro ao carregar histórico de Vida e Ministério:', error.code || error.name);
        return NextResponse.json({ message: 'Não foi possível carregar o histórico.' }, { status: 500 });
    } finally {
        client?.release();
    }
}
