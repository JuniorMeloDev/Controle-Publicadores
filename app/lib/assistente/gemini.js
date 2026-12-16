const GEMINI_MODEL_PADRAO = 'gemini-3.1-flash-lite';
const GEMINI_TIMEOUT_MS_PADRAO = 60_000;

export function obterConfiguracaoGemini() {
  const timeoutConfigurado = Number(process.env.GEMINI_TIMEOUT_MS || GEMINI_TIMEOUT_MS_PADRAO);
  return {
    apiKey: String(process.env.GEMINI_API_KEY || '').trim(),
    model: process.env.GEMINI_MODEL?.trim() || GEMINI_MODEL_PADRAO,
    timeoutMs: Number.isFinite(timeoutConfigurado) && timeoutConfigurado > 0
      ? timeoutConfigurado
      : GEMINI_TIMEOUT_MS_PADRAO,
  };
}

function criarSinalComTimeout(timeoutMs, signalExterno) {
  const controller = new AbortController();
  const tempo = Number.isFinite(Number(timeoutMs)) && Number(timeoutMs) > 0
    ? Number(timeoutMs)
    : GEMINI_TIMEOUT_MS_PADRAO;
  const timer = setTimeout(() => controller.abort(new Error('Tempo limite da chamada ao Gemini excedido.')), tempo);
  const cancelar = () => controller.abort(signalExterno?.reason);
  if (signalExterno?.aborted) cancelar();
  else signalExterno?.addEventListener('abort', cancelar, { once: true });

  return {
    signal: controller.signal,
    limpar() {
      clearTimeout(timer);
      signalExterno?.removeEventListener('abort', cancelar);
    },
  };
}

/**
 * Converte mensagens no padrão { role: 'user'|'assistant', content: string }
 * para o formato esperado pela API do Gemini contents: [{ role: 'user'|'model', parts: [{ text }] }]
 */
export function formatarMensagensParaGemini(messages = []) {
  return messages
    .filter((msg) => msg && typeof msg.content === 'string' && msg.content.trim())
    .map((msg) => ({
      role: msg.role === 'assistant' || msg.role === 'model' ? 'model' : 'user',
      parts: [{ text: msg.content.trim() }],
    }));
}

export async function criarRespostaStreamGemini({
  systemInstruction,
  messages = [],
  input,
  temperature = 0.2,
  signal,
}) {
  const configuracao = obterConfiguracaoGemini();
  const modeloFinal = configuracao.model;

  if (!configuracao.apiKey) {
    throw new Error('Chave GEMINI_API_KEY não configurada no ambiente (.env.local).');
  }

  const requisicao = criarSinalComTimeout(configuracao.timeoutMs, signal);
  const instrucao = systemInstruction ? String(systemInstruction).trim() : undefined;
  const base = 'https://generativelanguage.googleapis.com/v1beta';
  const url = input ? `${base}/interactions`
    : `${base}/models/${encodeURIComponent(modeloFinal)}:streamGenerateContent?alt=sse`;
  const payload = input ? {
    model: modeloFinal,
    input,
    stream: true,
    store: false,
    system_instruction: instrucao,
    generation_config: { temperature },
  } : {
    contents: formatarMensagensParaGemini(messages),
    generationConfig: { temperature },
    ...(instrucao && { system_instruction: { parts: [{ text: instrucao }] } }),
  };

  let resposta;
  try {
    resposta = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': configuracao.apiKey,
      },
      signal: requisicao.signal,
      body: JSON.stringify(payload),
    });
  } catch (error) {
    requisicao.limpar();
    if (signal?.aborted) throw error;
    const msg = String(error?.message || '').toLowerCase();
    if (error?.name === 'AbortError' || msg.includes('timeout') || msg.includes('tempo limite')) {
      throw new Error(`O Gemini demorou mais de ${Math.round(configuracao.timeoutMs / 1000)}s para responder.`);
    }
    throw new Error(`Falha de conexão com a API do Gemini: ${error.message}`);
  }

  if (!resposta.ok || !resposta.body) {
    resposta.body?.cancel().catch(() => {});
    requisicao.limpar();
    const erro = new Error(`Erro na API do Google Gemini (HTTP ${resposta.status}).`);
    erro.status = resposta.status;
    erro.retryAfter = resposta.headers.get('retry-after');
    throw erro;
  }

  return {
    response: resposta,
    model: modeloFinal,
    format: input ? 'gemini-interactions' : 'gemini',
    cleanup: requisicao.limpar,
  };
}
