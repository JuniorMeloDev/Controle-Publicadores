import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserAccess, getUserIdFromRequest } from '@/app/lib/server-access';
import { getRefusedAssignment } from '@/app/lib/assignment-refusals';
import { todayInBrazil } from '@/app/lib/alerts';
import { addCalendarDays, calendarWeekStart } from '@/app/lib/meeting-calendar';
import { substituirAtribuicaoMecanica } from '@/app/lib/mechanical-assignment-save';
import { gravarAtribuicoesVidaMinisterio } from '@/app/lib/life-ministry-save';
import { registerAuditLog } from '@/app/lib/audit-log';
import { executarConsultaAssistente, planoDaSubstituicao } from '@/app/lib/assistente/consultas';
import { lerConversa } from '@/app/lib/assistente/conversas';
import { bloquearRegrasDoResponsavel, responsavelDasRegrasDoAssistente } from '@/app/lib/assistente/regras';
import { acaoParaSubstituirRecusa, marcarSubstituicaoConfirmada, ofertaDeSubstituicao, podeConfirmarSubstituicao } from '@/app/lib/assistente/politica';

export const runtime = 'nodejs';
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const conflito = 'A designação ou a disponibilidade mudou. Peça uma nova sugestão no Assistente.';

function retornar(message, status) {
  return NextResponse.json({ message }, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request) {
  const negado = await authorizeRequest(request, 'POST');
  if (negado) return negado;
  if (Number(request.headers?.get('content-length')) > 65_536) return retornar('Sugestão inválida.', 400);
  const corpo = await request.json().catch(() => null);
  const { conversaId, ofertaId, autorizarExcecao } = corpo || {};
  if (![conversaId, ofertaId].every(id => typeof id === 'string' && uuid.test(id))) {
    return retornar('Sugestão inválida.', 400);
  }
  const userId = getUserIdFromRequest(request);
  let client;
  let transacao = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transacao = true;
    const acesso = await getUserAccess(client, userId);
    const permissoes = acesso?.permissions;
    const conversa = await lerConversa(client, userId, conversaId);
    const mensagem = conversa?.mensagens.find(msg => ofertaDeSubstituicao(msg, permissoes)?.id === ofertaId);
    const oferta = ofertaDeSubstituicao(mensagem, permissoes);
    if (!oferta) return retornar('Sugestão indisponível para sua conta.', 404);
    if (oferta.confirmada) return retornar('Substituição confirmada na escala.', 200);
    if (oferta.excecao && autorizarExcecao !== true) return retornar('Confirme também a exceção ao intervalo entre semanas.', 400);

    const regrasId = await responsavelDasRegrasDoAssistente(client);
    if (regrasId) await bloquearRegrasDoResponsavel(client, regrasId);
    const semana = calendarWeekStart(oferta.data);
    await client.query('SELECT id FROM reunioes_registro WHERE data BETWEEN $1::date AND $2::date ORDER BY id FOR UPDATE',
      [addCalendarDays(semana, -7), addCalendarDays(semana, 13)]);
    const hoje = todayInBrazil();
    const recusada = await getRefusedAssignment(client, userId, oferta.recusaId, hoje);
    if (!recusada || recusada.id !== oferta.designacaoId || acaoParaSubstituirRecusa(recusada.origem) !== oferta.acao) {
      return retornar(conflito, 409);
    }
    const plano = planoDaSubstituicao(recusada);
    if (plano.inicio !== oferta.data) return retornar(conflito, 409);
    const atual = await getUserAccess(client, userId);
    if (!podeConfirmarSubstituicao(atual?.permissions, oferta.acao)) return retornar('Acesso negado para confirmar a troca.', 403);
    const { substituicao } = await executarConsultaAssistente(client, atual.permissions, plano, hoje,
      { responsavelId: regrasId, designacaoRecusada: recusada, pedidoSubstituicao: { publicadorId: oferta.publicadorId } });
    if (!substituicao || ['reuniaoId', 'tipoId', 'slot', 'publicadorId', 'excecao'].some(campo => substituicao[campo] !== oferta[campo])) {
      return retornar(conflito, 409);
    }

    const mecanica = oferta.acao === 'substitutos';
    const gravada = mecanica
      ? await substituirAtribuicaoMecanica(client, substituicao, recusada)
      : await gravarAtribuicoesVidaMinisterio(client, [{ ...substituicao, substituida: recusada }]);
    if (!gravada) return retornar(conflito, 409);
    const atualizado = await client.query(`UPDATE assistente_mensagens m SET content = $3
      FROM assistente_conversas c WHERE c.id = $1 AND c.publicador_id = $2
        AND m.conversa_id = c.id AND m.role = 'assistant' AND m.content = $4`,
    [conversaId, userId, marcarSubstituicaoConfirmada(mensagem.content), mensagem.content]);
    if (atualizado.rowCount !== 1) return retornar(conflito, 409);
    await registerAuditLog(client, {
      userId, action: mecanica ? 'privilegios_atribuidos' : 'vida_ministerio_atribuidas', entity: 'reuniao',
      entityId: String(substituicao.reuniaoId), details: {
        origem: 'assistente', data: oferta.data, designacao: recusada.nome_parte,
        publicador_anterior_id: recusada.publicador_id, publicador_id: substituicao.publicadorId, excecao_intervalo: oferta.excecao,
      },
    });
    await client.query('COMMIT');
    transacao = false;
    return retornar('Substituição confirmada na escala.', 200);
  } catch (error) {
    if (['40001', '23505', '40P01'].includes(error.code)) return retornar(conflito, 409);
    console.error('Falha ao confirmar substituição no Assistente:', error.code || error.name);
    return retornar('Não foi possível salvar a troca. Tente novamente.', 500);
  } finally {
    if (transacao) await client.query('ROLLBACK').catch(() => {});
    client?.release();
  }
}
