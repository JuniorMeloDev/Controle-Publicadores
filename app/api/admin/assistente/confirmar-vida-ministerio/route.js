import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserAccess, getUserIdFromRequest } from '@/app/lib/server-access';
import { isAllowed } from '@/app/lib/access-control';
import { registerAuditLog } from '@/app/lib/audit-log';
import { todayInBrazil } from '@/app/lib/alerts';
import { gravarAtribuicoesVidaMinisterio } from '@/app/lib/life-ministry-save';
import { executarConsultaAssistente } from '@/app/lib/assistente/consultas';
import { aplicarAlteracoesVidaMinisterio, correspondePreviaVidaMinisterio, verificarComprovanteVidaMinisterio } from '@/app/lib/assistente/confirmacao-vida-ministerio';
import { podeConsultar } from '@/app/lib/assistente/politica';
import { bloquearRegrasDoResponsavel, responsavelDasRegrasDoAssistente } from '@/app/lib/assistente/regras';

export const runtime = 'nodejs';
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
const conflito = 'A escala mudou desde a prévia. Peça uma nova sugestão no Assistente antes de confirmar.';

function retornar(message, status, extras = {}) {
  return NextResponse.json({ message, ...extras }, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request) {
  const negado = await authorizeRequest(request, 'POST');
  if (negado) return negado;
  if (Number(request.headers.get('content-length')) > 65_536) return retornar('Prévia inválida.', 400);

  const corpo = await request.json().catch(() => null);
  const alteracoes = corpo?.alteracoes ?? [];
  if (!Array.isArray(alteracoes)) return retornar('Alterações inválidas.', 400);
  const userId = getUserIdFromRequest(request);
  const comprovante = verificarComprovanteVidaMinisterio(corpo?.comprovante, userId);
  if (!comprovante) return retornar('Esta prévia é inválida ou expirou. Peça uma nova sugestão no Assistente.', 409);

  let client;
  let transacao = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transacao = true;
    const acesso = await getUserAccess(client, userId);
    if (!podeConsultar(acesso?.permissions, 'vida_ministerio') || !isAllowed(acesso?.permissions, 'designacoes_salvar', 'actions')) {
      return retornar('Acesso negado para confirmar designações de Vida e Ministério.', 403);
    }
    const regrasId = await responsavelDasRegrasDoAssistente(client);
    if (regrasId) await bloquearRegrasDoResponsavel(client, regrasId);

    const { previa, edicao } = await executarConsultaAssistente(
      client,
      acesso.permissions,
      { acao: 'vida_ministerio', inicio: comprovante.semana, fim: comprovante.fim },
      todayInBrazil(),
      { bloquearReunioes: true, responsavelId: regrasId },
    );
    if (!correspondePreviaVidaMinisterio(previa, comprovante)) return retornar(conflito, 409);

    const { vagas, erro } = aplicarAlteracoesVidaMinisterio(previa, edicao, alteracoes);
    if (erro) return retornar(erro, 422);
    if (!await gravarAtribuicoesVidaMinisterio(client, vagas)) return retornar(conflito, 409);

    await registerAuditLog(client, {
      userId,
      action: 'vida_ministerio_atribuidas',
      entity: 'reuniao',
      entityId: previa.inicio,
      details: {
        origem: 'assistente',
        inicio: previa.inicio,
        fim: previa.fim,
        reuniao_ids: [...new Set(vagas.map(vaga => vaga.reuniaoId))],
        total: vagas.length,
      },
    });
    await client.query('COMMIT');
    transacao = false;
    return retornar(
      vagas.length === 1 ? 'Designação de Vida e Ministério salva na escala.' : `${vagas.length} designações de Vida e Ministério salvas na escala.`,
      200,
      { total: vagas.length },
    );
  } catch (error) {
    if (error.code === '40001' || error.code === '23505') return retornar(conflito, 409);
    console.error('Falha ao confirmar Vida e Ministério pelo Assistente:', error.code || error.name);
    return retornar('Não foi possível salvar a escala. Tente novamente.', 500);
  } finally {
    if (transacao) await client.query('ROLLBACK').catch(() => {});
    client?.release();
  }
}
