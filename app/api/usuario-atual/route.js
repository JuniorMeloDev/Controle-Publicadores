import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { getUserAccess, getUserIdFromRequest } from '@/app/lib/server-access';

const pool = new Pool({ connectionString: process.env.POSTGRES_URL });

export const dynamic = 'force-dynamic';

function profileResponse(body, status) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function GET(request) {
  const userId = getUserIdFromRequest(request);
  if (!userId) return profileResponse({ message: 'Não autenticado' }, 401);

  let client;
  try {
    client = await pool.connect();
    const access = await getUserAccess(client, userId);
    if (!access) return profileResponse({ message: 'Usuário não encontrado' }, 404);

    const { user, permissions } = access;
    const privilegios = Array.isArray(user.privilegios) ? user.privilegios : [];
    return profileResponse({
      id: String(userId),
      nome_completo: user.nome_completo,
      nome_chamado: user.nome_chamado,
      isAnciao: privilegios.includes('anciao'),
      isServo: privilegios.includes('servo_ministerial'),
      isSuperAdmin: access.isSuperAdmin === true,
      permissions
    }, 200);
  } catch (error) {
    console.error('Falha ao consultar o perfil da sessão:', error.code || error.name);
    return profileResponse({ message: 'Não foi possível consultar seu perfil agora.' }, 503);
  } finally {
    client?.release();
  }
}
