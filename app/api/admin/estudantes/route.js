import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserIdFromRequest } from '@/app/lib/server-access';
import { registerAuditLog } from '@/app/lib/audit-log';
import { limparNomeDeEstudante, listarEstudantesAtivos, prepararCadastroDeEstudantes } from '@/app/lib/estudantes-vida-ministerio';
import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';

export const dynamic = 'force-dynamic';
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
const headers = { 'Cache-Control': 'private, no-store' };

export async function GET(request) {
  const negado = await authorizeRequest(request, 'GET');
  if (negado) return negado;
  const client = await pool.connect();
  try {
    await prepararCadastroDeEstudantes(client);
    return NextResponse.json(await listarEstudantesAtivos(client), { headers });
  } catch (error) {
    console.error('Falha ao listar estudantes:', error.code || error.name);
    return NextResponse.json({ message: 'Não foi possível carregar os estudantes.' }, { status: 500 });
  } finally {
    client.release();
  }
}

export async function POST(request) {
  const negado = await authorizeRequest(request, 'POST');
  if (negado) return negado;
  const dados = await request.json().catch(() => null);
  const nomeCompleto = limparNomeDeEstudante(dados?.nome_completo);
  const nomeChamado = limparNomeDeEstudante(dados?.nome_chamado);
  if ([nomeCompleto, nomeChamado].some(nome => !nome || nome.length > 255 || nome.includes('\0'))) {
    return NextResponse.json({ message: 'Informe o nome completo e o nome chamado, com até 255 caracteres cada.' }, { status: 400 });
  }

  const client = await pool.connect();
  let transacao = false;
  try {
    await prepararCadastroDeEstudantes(client);
    await client.query('BEGIN');
    transacao = true;
    const { rows: [estudante] } = await client.query(`INSERT INTO estudantes_vida_ministerio (nome_completo, nome_chamado)
      SELECT $1::text, $2::text WHERE NOT EXISTS (SELECT 1 FROM publicadores WHERE LOWER(nome_completo) = LOWER($1::text))
      ON CONFLICT (LOWER(nome_completo)) WHERE convertido_em IS NULL DO NOTHING
      RETURNING id, nome_completo, nome_chamado`, [nomeCompleto, nomeChamado]);
    if (!estudante) return NextResponse.json({ message: 'Já existe um estudante ou publicador com esse nome completo.' }, { status: 409 });
    await registerAuditLog(client, { userId: getUserIdFromRequest(request), action: 'estudante_criado', entity: 'estudante', entityId: estudante.id });
    await client.query('COMMIT');
    transacao = false;
    return NextResponse.json(estudante, { status: 201, headers });
  } catch (error) {
    console.error('Falha ao cadastrar estudante:', error.code || error.name);
    return NextResponse.json({ message: 'Não foi possível cadastrar o estudante.' }, { status: 500 });
  } finally {
    if (transacao) await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}
