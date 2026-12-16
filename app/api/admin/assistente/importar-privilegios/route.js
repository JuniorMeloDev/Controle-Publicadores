import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserAccess, getUserIdFromRequest } from '@/app/lib/server-access';
import { registrarImportacao, resolverImportacao } from '@/app/lib/assistente/salvar-importacao';
import { podeConsultar } from '@/app/lib/assistente/politica';

export const runtime = 'nodejs';
export const maxDuration = 60;

const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function responder(dados, status = 200) {
  return NextResponse.json(dados, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request) {
  const negado = await authorizeRequest(request, 'POST');
  if (negado) return negado;
  if (Number(request.headers.get('content-length')) > 32_768) return responder({ message: 'Seleção de importação muito grande.' }, 413);
  const corpo = await request.json().catch(() => null);
  const id = corpo?.conversaId;
  if (typeof id !== 'string' || !uuid.test(id)) return responder({ message: 'Conversa não encontrada.' }, 404);
  const publicadorId = getUserIdFromRequest(request);
  try {
    if (Object.hasOwn(corpo, 'comprovante')) {
      const resultado = await registrarImportacao(pool, id, publicadorId, corpo, request.signal);
      return responder(resultado.dados, resultado.status);
    }
    const acesso = await getUserAccess(pool, publicadorId);
    if (!podeConsultar(acesso?.permissions, 'privilegios')) return responder({ message: 'Acesso negado para importar privilégios.' }, 403);
    const resultado = await resolverImportacao(pool, id, publicadorId, request.signal);
    return responder(resultado.dados, resultado.status);
  } catch (error) {
    console.error('Falha ao importar privilégios por PDF:', error.code || error.name);
    return responder({ message: 'Não foi possível concluir a importação. Tente novamente.' }, 500);
  }
}
