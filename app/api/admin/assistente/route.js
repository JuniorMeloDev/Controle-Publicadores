import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserIdFromRequest } from '@/app/lib/server-access';
import { excluirConversa, lerContexto, lerConversa, listarConversas, salvarInteracao } from '@/app/lib/assistente/conversas';
import { criarStreamTextoProvedor } from '@/app/lib/assistente/textoProvedor';
import { provedoresConfigurados } from '@/app/lib/assistente/provedores';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
export const maxDuration = 60;

const pool = new Pool({ connectionString: process.env.POSTGRES_URL });
const privateHeaders = { 'Cache-Control': 'private, no-store' };
const uuid = /^[a-f\d]{8}(?:-[a-f\d]{4}){3}-[a-f\d]{12}$/i;
const instrucao = 'Você é o Assistente do Controle-Publicadores. Responda no idioma da pessoa, em português do Brasil por padrão. Você recebe apenas as mensagens desta conversa e não tem acesso aos cadastros ou relatórios do aplicativo.';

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

export async function GET(request) {
  const negado = await authorizeRequest(request, 'GET');
  if (negado) return negado;

  const publicadorId = getUserIdFromRequest(request);
  const id = request.nextUrl.searchParams.get('id');
  if (id !== null && !uuid.test(id)) return naoEncontrada();

  try {
    if (id) {
      const conversa = await lerConversa(pool, publicadorId, id);
      if (!conversa) return naoEncontrada();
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

  if (!provedoresConfigurados().length) {
    return erro('O Assistente ainda aguarda a configuração do provedor de IA.', 503);
  }

  const cancelamento = new AbortController();
  const signal = AbortSignal.any([request.signal, cancelamento.signal, AbortSignal.timeout(50_000)]);
  const encoder = new TextEncoder();
  const fluxo = new ReadableStream({
    async start(controller) {
      const enviar = evento => controller.enqueue(encoder.encode(JSON.stringify(evento) + '\n'));
      try {
        let resposta = '';
        for await (const trecho of criarStreamTextoProvedor({
          systemInstruction: instrucao,
          messages: [...contexto.mensagens, { role: 'user', content: pergunta }],
          temperature: 0.4,
          signal,
        })) {
          signal.throwIfAborted();
          resposta += trecho;
          enviar({ trecho });
        }
        const negadoAoSalvar = await authorizeRequest(request, 'POST');
        if (negadoAoSalvar) {
          enviar({ erro: 'Não foi possível confirmar seu acesso. A interação não foi salva.', status: negadoAoSalvar.status });
          return;
        }
        signal.throwIfAborted();
        const conversa = await salvarInteracao(pool, publicadorId, id, contexto.versao, pergunta, resposta);
        if (!conversa) {
          enviar({ erro: 'A conversa mudou em outro dispositivo. Abra o histórico e tente novamente.' });
          return;
        }
        enviar({ conversa });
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
