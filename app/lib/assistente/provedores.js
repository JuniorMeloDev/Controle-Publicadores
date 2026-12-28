import { criarRespostaStreamGemini } from './gemini.js';

const CONFIGURACOES = [
  { id: 'gemini', chave: 'GEMINI_API_KEY' },
  { id: 'groq', chave: 'GROQ_API_KEY', modelo: 'openai/gpt-oss-20b', variavelModelo: 'GROQ_MODEL', url: 'https://api.groq.com/openai/v1/chat/completions' },
  { id: 'mistral', chave: 'MISTRAL_API_KEY', modelo: 'mistral-small-latest', variavelModelo: 'MISTRAL_MODEL', url: 'https://api.mistral.ai/v1/chat/completions' },
  { id: 'openrouter', chave: 'OPENROUTER_API_KEY', modelo: 'openrouter/free', variavelModelo: 'OPENROUTER_MODEL', url: 'https://openrouter.ai/api/v1/chat/completions' },
  { id: 'nvidia', chave: 'NVIDIA_API_KEY', modelo: 'nvidia/nemotron-3.5-lightning-30b-a3b', variavelModelo: 'NVIDIA_MODEL', url: 'https://integrate.api.nvidia.com/v1/chat/completions' },
  { id: 'cerebras', chave: 'CEREBRAS_API_KEY', modelo: 'llama3.1-8b', variavelModelo: 'CEREBRAS_MODEL', url: 'https://api.cerebras.ai/v1/chat/completions' },
];

const indisponivelAte = new Map();
const primeiroTrechoMs = 8_000;

export function provedoresConfigurados() {
  return CONFIGURACOES.filter((provedor) => {
    const chave = String(process.env[provedor.chave] || '').trim();
    return chave && !chave.startsWith('sua_chave_');
  });
}


function esperaIndicadaMs(valor) {
  const segundos = Number(valor);
  if (valor && Number.isFinite(segundos) && segundos >= 0) return segundos * 1000;
  const data = valor ? Date.parse(valor) : NaN;
  return Number.isFinite(data) ? Math.max(0, data - Date.now()) : 60_000;
}

async function chamarApiCompativel(provedor, { systemInstruction, messages, temperature, signal }) {
  const model = process.env[provedor.variavelModelo]?.trim() || provedor.modelo;
  const nemotronLightning = provedor.id === 'nvidia' && model === provedor.modelo;
  let resposta;
  try {
    resposta = await fetch(provedor.url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'text/event-stream',
        Authorization: `Bearer ${String(process.env[provedor.chave]).trim()}`,
      },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: systemInstruction },
          ...messages.map(({ role, content }) => ({ role, content })),
        ],
        temperature,
        stream: true,
        ...(nemotronLightning && { chat_template_kwargs: { enable_thinking: false } }),
      }),
      signal,
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    const falha = new Error(`Falha de conexão com ${provedor.id}: ${error.message}`);
    falha.status = 503;
    throw falha;
  }
  if (!resposta.ok || !resposta.body) {
    resposta.body?.cancel().catch(() => {});
    const erro = new Error(`Erro de ${provedor.id} (HTTP ${resposta.status}).`);
    erro.status = resposta.status;
    erro.retryAfter = resposta.headers.get('retry-after');
    throw erro;
  }
  return { response: resposta, format: 'openai' };
}

export async function* criarRespostaComFallback(opcoes, lerTrechos) {
  const provedores = provedoresConfigurados();
  if (!provedores.length) {
    const erro = new Error('Configure ao menos uma chave de API: ' + CONFIGURACOES.map(({ chave }) => chave).join(', ') + '.');
    erro.status = 503;
    throw erro;
  }

  const falhas = [];
  let recebeuFluxoVazio = false;
  for (const provedor of provedores) {
    opcoes.signal?.throwIfAborted();
    if ((indisponivelAte.get(provedor.id) || 0) > Date.now()) continue;

    const esperaInicial = new AbortController();
    const timer = setTimeout(() => esperaInicial.abort(), opcoes.primeiroTrechoMs ?? primeiroTrechoMs);
    const signal = opcoes.signal ? AbortSignal.any([opcoes.signal, esperaInicial.signal]) : esperaInicial.signal;
    const parametros = { ...opcoes, signal };
    let iniciouResposta = false;
    try {
      const resposta = provedor.id === 'gemini'
        ? await criarRespostaStreamGemini(parametros)
        : await chamarApiCompativel(provedor, parametros);
      for await (const trecho of lerTrechos(resposta)) {
        signal.throwIfAborted();
        if (!iniciouResposta) {
          if (!trecho.trim()) continue;
          iniciouResposta = true;
          clearTimeout(timer);
        }
        yield trecho;
      }
      if (iniciouResposta) return;
      signal.throwIfAborted();
      recebeuFluxoVazio = true;
      throw new Error('Fluxo sem texto.');
    } catch (error) {
      opcoes.signal?.throwIfAborted();
      if (iniciouResposta) throw error;
      const status = Number(error?.status);
      const resultado = esperaInicial.signal.aborted ? 'tempo-limite inicial' : status ? `HTTP ${status}` : 'sem texto válido';
      falhas.push(`${provedor.id} (${resultado})`);
      const espera = status === 429 ? esperaIndicadaMs(error?.retryAfter) : [401, 403].includes(status) ? 10 * 60_000 : 15_000;
      indisponivelAte.set(provedor.id, Date.now() + Math.min(espera, 10 * 60_000));
    } finally {
      clearTimeout(timer);
    }
  }
  // Se um provedor concluiu sem texto, o chat ainda pode pedir um esclarecimento.
  if (recebeuFluxoVazio) return;
  const erro = new Error('Os provedores configurados estão temporariamente indisponíveis.');
  erro.code = 'IA_SEM_RESPOSTA';
  erro.tentativas = falhas;
  throw erro;
}
