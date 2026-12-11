import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserAccess, getUserIdFromRequest } from '@/app/lib/server-access';
import { excluirConversa, lerContexto, lerConversa, listarConversas, salvarInteracao } from '@/app/lib/assistente/conversas';
import { criarStreamTextoProvedor } from '@/app/lib/assistente/textoProvedor';
import { provedoresConfigurados } from '@/app/lib/assistente/provedores';
import { executarConsultaAssistente, executarRegraPessoal, listarPublicadoresMecanicos } from '@/app/lib/assistente/consultas';
import { criarComprovantePrevia } from '@/app/lib/assistente/confirmacao-privilegios';
import { aplicarPedidoDeVidaMinisterio, instrucaoDoAssistente, interpretarResposta, pedidoDeVidaMinisterio, pedidoMensalDePrivilegios } from '@/app/lib/assistente/planejamento';
import { codificarResposta, confirmacaoRegraPendente, podeConsultar, textoDaResposta } from '@/app/lib/assistente/politica';
import { todayInBrazil } from '@/app/lib/alerts';
import { bloquearRegrasDoResponsavel, interpretarConfirmacaoRegra, interpretarRegraPessoal, listarExclusoes } from '@/app/lib/assistente/regras';
import { interpretarEdicaoRegraMecanica, interpretarRegrasMecanicas, lerRegrasMecanicas, responderRegrasMecanicas } from '@/app/lib/assistente/regras-mecanicas';
import { nomeDeTratamento } from '@/app/lib/assistente/personalizacao';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
const privateHeaders = { 'Cache-Control': 'private, no-store' };
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;

function erro(message, status) {
  return NextResponse.json({ message }, { status, headers: privateHeaders });
}

function naoEncontrada() {
  return erro('Conversa não encontrada.', 404);
}

function indisponivel(error) {
  console.error('Falha no Assistente:', error.code || error.name);
  return erro('O Assistente está indisponível no momento. Tente novamente mais tarde.', 503);
}

async function salvarRegraNaConversa({ publicadorId, id, versao, pergunta, comando, signal }) {
  const client = await pool.connect();
  let transacao = false;
  try {
    await client.query('BEGIN');
    transacao = true;
    const acesso = await getUserAccess(client, publicadorId);
    if (!acesso?.permissions?.pages?.assistente) return { erro: 'Acesso negado.', status: 403 };
    if (['excluir', 'liberar', 'regras-mecanicas', 'editar-titulo-regra-mecanica'].includes(comando.operacao) &&
      podeConsultar(acesso.permissions, 'regras')) {
      await bloquearRegrasDoResponsavel(client, publicadorId);
    }
    signal.throwIfAborted();
    const { acao, texto, confirmacao } = await executarRegraPessoal(client, acesso.permissions, publicadorId, comando);
    const conversa = await salvarInteracao(client, publicadorId, id, versao, pergunta, codificarResposta(texto, acao, confirmacao));
    if (!conversa) return { erro: 'A conversa mudou em outro dispositivo. Abra o histórico e tente novamente.' };
    signal.throwIfAborted();
    await client.query('COMMIT');
    transacao = false;
    return { conversa, texto };
  } finally {
    if (transacao) await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}

export async function GET(request) {
  const negado = await authorizeRequest(request, 'GET');
  if (negado) return negado;

  const publicadorId = getUserIdFromRequest(request);
  const id = request.nextUrl.searchParams.get('id');
  if (id !== null && !uuid.test(id)) return naoEncontrada();

  try {
    if (request.nextUrl.searchParams.get('publicadoresPrivilegios') === '1') {
      const acesso = await getUserAccess(pool, publicadorId);
      if (!podeConsultar(acesso?.permissions, 'privilegios')) return erro('Acesso negado para consultar os publicadores.', 403);
      const ids = (await listarPublicadoresMecanicos(pool)).map(pessoa => pessoa.id);
      return NextResponse.json({ ids }, { headers: privateHeaders });
    }
    if (request.nextUrl.searchParams.get('regras') === '1') {
      const acesso = await getUserAccess(pool, publicadorId);
      if (!podeConsultar(acesso?.permissions, 'regras')) return erro('Acesso negado para consultar as regras.', 403);
      const regras = (await listarExclusoes(pool, publicadorId)).map(pessoa => ({
        id: pessoa.id, nome: pessoa.nome_chamado?.trim() || pessoa.nome_completo,
      }));
      const mecanicas = await lerRegrasMecanicas(pool, publicadorId);
      return NextResponse.json({ regras, mecanicas: mecanicas?.textos || [] }, { headers: privateHeaders });
    }
    if (id) {
      const [conversa, acesso] = await Promise.all([lerConversa(pool, publicadorId, id), getUserAccess(pool, publicadorId)]);
      if (!acesso?.permissions?.pages?.assistente) return erro('Acesso negado.', 403);
      if (!conversa) return naoEncontrada();
      conversa.mensagens = conversa.mensagens.map(msg => msg.role === 'assistant'
        ? { ...msg, content: textoDaResposta(msg.content, acesso.permissions) }
        : msg);
      return NextResponse.json({ conversa }, { headers: privateHeaders });
    }
    const { rows } = await listarConversas(pool, publicadorId);
    return NextResponse.json({ conversas: rows }, { headers: privateHeaders });
  } catch (error) {
    return indisponivel(error);
  }
}

export async function DELETE(request) {
  const negado = await authorizeRequest(request, 'DELETE');
  if (negado) return negado;

  const id = request.nextUrl.searchParams.get('id');
  if (!id || !uuid.test(id)) return naoEncontrada();

  try {
    const excluida = await excluirConversa(pool, getUserIdFromRequest(request), id);
    return excluida ? new Response(null, { status: 204, headers: privateHeaders }) : naoEncontrada();
  } catch (error) {
    return indisponivel(error);
  }
}

export async function POST(request) {
  const negado = await authorizeRequest(request, 'POST');
  if (negado) return negado;

  if (Number(request.headers.get('content-length')) > 32_768) return erro('Mensagem muito longa.', 413);
  const corpo = await request.json().catch(() => null);
  const pergunta = typeof corpo?.mensagem === 'string' ? corpo.mensagem.trim() : '';
  if (!pergunta || pergunta.length > 4000 || pergunta.includes('\0')) {
    return erro('Escreva uma mensagem de até 4.000 caracteres.', 400);
  }

  const id = corpo.conversaId ?? null;
  if (id !== null && (typeof id !== 'string' || !uuid.test(id))) return naoEncontrada();

  const publicadorId = getUserIdFromRequest(request);
  let contexto;
  try {
    contexto = id ? await lerContexto(pool, publicadorId, id) : { mensagens: [] };
    if (!contexto) return naoEncontrada();
  } catch (error) {
    return indisponivel(error);
  }

  const pendente = confirmacaoRegraPendente(contexto.mensagens.at(-1));
  const retomar = /^retomar (?:(?:o )?cadastro (?:das|de) )?regras (?:de privil[eé]gios )?mec[aâ]nicas?[.!]?$/iu.test(pergunta);
  const anterior = retomar && contexto.mensagens.findLast(msg => msg.role === 'user'
    ? interpretarRegrasMecanicas(msg.content)?.linhas.length
    : confirmacaoRegraPendente(msg)?.operacao === 'regras-mecanicas');
  const comando = interpretarEdicaoRegraMecanica(pergunta) || interpretarRegrasMecanicas(pergunta) || interpretarRegraPessoal(pergunta) ||
    (pendente?.operacao === 'regras-mecanicas' ? responderRegrasMecanicas(pergunta, pendente) : interpretarConfirmacaoRegra(pergunta, pendente)) ||
    (retomar ? confirmacaoRegraPendente(anterior) || interpretarRegrasMecanicas(anterior?.content || '') ||
      { operacao: 'regras-mecanicas', linhas: [] } : null);
  const hoje = comando ? null : todayInBrazil();
  const pedidoVidaMinisterio = comando ? null : pedidoDeVidaMinisterio(pergunta, hoje);
  const planoDireto = pedidoVidaMinisterio?.simulacao && pedidoVidaMinisterio.inicio
    ? { acao: 'vida_ministerio', inicio: pedidoVidaMinisterio.inicio }
    : !comando && !pedidoVidaMinisterio ? pedidoMensalDePrivilegios(pergunta, hoje) : null;
  if (!comando && !planoDireto && !provedoresConfigurados().length) {
    return erro('O Assistente ainda aguarda a configuração do provedor de IA.', 503);
  }

  const cancelamento = new AbortController();
  const signal = AbortSignal.any([request.signal, cancelamento.signal, AbortSignal.timeout(50_000)]);
  const encoder = new TextEncoder();
  const fluxo = new ReadableStream({
    async start(controller) {
      const enviar = evento => controller.enqueue(encoder.encode(JSON.stringify(evento) + '\n'));
      try {
        if (comando) {
          const registro = await salvarRegraNaConversa({ publicadorId, id, versao: contexto.versao, pergunta, comando, signal });
          if (registro.erro) enviar(registro);
          else {
            enviar({ trecho: registro.texto });
            enviar({ conversa: registro.conversa });
          }
          return;
        }
        let resposta = '';
        let resultadoConsulta;
        const perfil = await getUserAccess(pool, publicadorId);
        if (!perfil?.permissions?.pages?.assistente) {
          enviar({ erro: 'Acesso negado.', status: 403 });
          return;
        }
        const nome = nomeDeTratamento(perfil.user);
        const mensagens = contexto.mensagens.map(msg => msg.role === 'assistant'
          ? { ...msg, content: textoDaResposta(msg.content, null, true) }
          : msg);
        const eventos = planoDireto ? [{ plano: planoDireto }] : interpretarResposta(criarStreamTextoProvedor({
          systemInstruction: instrucaoDoAssistente(hoje, nome),
          messages: [...mensagens, { role: 'user', content: pergunta }],
          temperature: 0.2,
          signal,
        }));
        for await (const { plano, texto } of aplicarPedidoDeVidaMinisterio(eventos, pedidoVidaMinisterio)) {
          signal.throwIfAborted();
          if (plano) {
            const acesso = await getUserAccess(pool, publicadorId);
            resultadoConsulta = await executarConsultaAssistente(pool, acesso?.permissions, plano, hoje, { responsavelId: publicadorId });
          } else {
            resposta += texto;
            enviar({ trecho: texto });
          }
        }
        const negadoAoSalvar = await authorizeRequest(request, 'POST');
        if (negadoAoSalvar) {
          enviar({ erro: 'Não foi possível confirmar seu acesso. A interação não foi salva.', status: negadoAoSalvar.status });
          return;
        }
        signal.throwIfAborted();
        if (resultadoConsulta) {
          const acesso = await getUserAccess(pool, publicadorId);
          if (resultadoConsulta.acao && !podeConsultar(acesso?.permissions, resultadoConsulta.acao)) {
            enviar({ erro: 'Sua permissão para essa consulta mudou. A interação não foi salva.' });
            return;
          }
          resposta = nome && !contexto.mensagens.length && resultadoConsulta.texto.startsWith('### ')
            ? `Separei as informações para você, ${nome}.\n\n${resultadoConsulta.texto}`
            : resultadoConsulta.texto;
        }
        if (!resposta.trim()) {
          enviar({ erro: 'O Assistente não retornou uma resposta. Tente reformular a pergunta.' });
          return;
        }
        signal.throwIfAborted();
        const previa = resultadoConsulta?.previa;
        const comprovante = previa ? criarComprovantePrevia(previa, publicadorId) : null;
        const salva = codificarResposta(resposta, resultadoConsulta?.acao ?? null);
        const conversa = await salvarInteracao(pool, publicadorId, id, contexto.versao, pergunta, salva);
        if (!conversa) {
          enviar({ erro: 'A conversa mudou em outro dispositivo. Abra o histórico e tente novamente.' });
          return;
        }
        if (resultadoConsulta) enviar({ trecho: resposta });
        enviar({ conversa, ...(previa && { previa: { ...previa, edicao: resultadoConsulta.edicao, comprovante } }) });
      } catch (error) {
        if (!request.signal.aborted && !cancelamento.signal.aborted) {
          console.error('Falha ao responder no Assistente:', error.code || error.name, error.tentativas?.join(', ') || '');
          const mensagem = error.code === 'IA_SEM_RESPOSTA'
            ? 'Os provedores de IA estão indisponíveis no momento. Tente novamente em instantes.'
            : 'Não foi possível concluir a resposta. Tente enviar a mensagem novamente.';
          enviar({ erro: mensagem });
        }
      } finally {
        if (!cancelamento.signal.aborted) controller.close();
      }
    },
    cancel() {
      cancelamento.abort();
    },
  });

  return new Response(fluxo, {
    headers: { ...privateHeaders, 'Content-Type': 'application/x-ndjson; charset=utf-8' },
  });
}
