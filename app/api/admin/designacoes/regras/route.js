import { Pool } from 'pg';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserIdFromRequest, getUserPermissions } from '@/app/lib/server-access';
import { registerAuditLog } from '@/app/lib/audit-log';
import { bloquearRegrasDoResponsavel, responsavelDasRegrasDoAssistente } from '@/app/lib/assistente/regras';
import { guardarRegrasSetoriais, lerRegrasSetoriais, setoresPermitidosParaRegras } from '@/app/lib/assistente/regras-setoriais';
import { lerRegrasMecanicas } from '@/app/lib/assistente/regras-mecanicas';
import { lerRegrasVidaMinisterio } from '@/app/lib/assistente/regras-vida-ministerio';

const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
const erro = (message, status) => NextResponse.json({ message }, { status });

async function regras(request, editar) {
  const client = await pool.connect();
  try {
    const userId = getUserIdFromRequest(request);
    const permissoes = await getUserPermissions(client, userId);
    const id = new URL(request.url).searchParams.get('setor');
    const setor = setoresPermitidosParaRegras(permissoes).find(item => item.id === id);
    if (!setor) return erro('Sua conta não tem acesso às regras deste setor.', 403);
    const responsavel = await responsavelDasRegrasDoAssistente(client);
    if (!responsavel) return erro('Configure a conta responsável pelas regras da congregação.', 503);
    if (editar) {
      const body = await request.json().catch(() => null);
      if (typeof body?.texto !== 'string' || body.texto.length > 12000 || typeof body.anterior !== 'string') {
        return erro('Informe um texto com até 12.000 caracteres.', 400);
      }
      await client.query('BEGIN');
      await bloquearRegrasDoResponsavel(client, responsavel);
      const [atual] = await lerRegrasSetoriais(client, responsavel, [setor]);
      if ((atual?.textos || []).join('\n') !== body.anterior) {
        await client.query('ROLLBACK');
        return erro('As regras mudaram. Reabra o editor para carregar a versão atual.', 409);
      }
      const textos = body.texto.split(/\r?\n/).map(linha => linha.trim()).filter(Boolean);
      await guardarRegrasSetoriais(client, responsavel, setor, textos, true);
      await registerAuditLog(client, { userId, action: 'designacoes_regras_atualizadas', entity: 'designacoes', entityId: id });
      await client.query('COMMIT');
    }
    const [salvas] = await lerRegrasSetoriais(client, responsavel, [setor]);
    const politica = id === 'privilegios_mecanicos' ? await lerRegrasMecanicas(client, responsavel)
      : id === 'vida_ministerio' ? await lerRegrasVidaMinisterio(client, responsavel, { somenteLeitura: true }) : null;
    return NextResponse.json({ texto: (salvas?.textos || []).join('\n'), regrasDaEscala: politica?.textos || [] },
      { headers: { 'Cache-Control': 'private, no-store' } });
  } catch {
    if (editar) await client.query('ROLLBACK');
    return erro('Não foi possível acessar as regras da congregação.', 500);
  } finally {
    client.release();
  }
}

export async function GET(request) {
  const denied = await authorizeRequest(request, 'GET');
  return denied || regras(request, false);
}

export async function PUT(request) {
  const denied = await authorizeRequest(request, 'PUT');
  return denied || regras(request, true);
}
