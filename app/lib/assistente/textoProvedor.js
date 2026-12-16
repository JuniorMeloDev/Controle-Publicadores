import { criarRespostaComFallback } from './provedores.js';
import { criarRespostaStreamGemini } from './gemini.js';

export function criarStreamTextoProvedor(opcoes) {
  return criarRespostaComFallback(opcoes, lerTrechos);
}

export async function* criarStreamAnexos({ input, signal, ...opcoes }) {
  if (input.every(parte => parte.type === 'text')) {
    const messages = [{ role: 'user', content: input.map(parte => parte.text).join('\n\n') }];
    yield* criarStreamTextoProvedor({ ...opcoes, signal, messages, primeiroTrechoMs: 5_000 });
    return;
  }
  const prazo = AbortSignal.timeout(25_000);
  const cancelamento = signal ? AbortSignal.any([prazo, signal]) : prazo;
  yield* lerTrechos(await criarRespostaStreamGemini({ ...opcoes, input, signal: cancelamento }));
}

async function* lerTrechos(resposta) {
  const reader = resposta.response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let comprimento = 0;
  let terminou = false;
  const interacao = resposta.format === 'gemini-interactions';

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
      const linhas = buffer.split('\n');
      buffer = linhas.pop();

      for (const linha of linhas) {
        if (!linha.startsWith('data:')) continue;
        const dado = linha.slice(5).trim();
        if (dado === '[DONE]') {
          if (interacao && !terminou) throw new Error('Análise dos anexos interrompida.');
          return;
        }
        if (!dado) continue;
        const evento = JSON.parse(dado);
        if (evento.error || evento.event_type === 'error') throw new Error('Falha no fluxo do provedor.');

        const gemini = resposta.format === 'gemini';
        if (interacao && evento.event_type === 'interaction.completed') {
          if (evento.interaction?.status !== 'completed') throw new Error('Análise dos anexos interrompida.');
          terminou = true;
        }
        const escolha = gemini ? evento.candidates?.[0] : evento.choices?.[0];
        if (escolha?.finishReason || escolha?.finish_reason) terminou = true;
        let partes = gemini ? escolha?.content?.parts?.filter(parte => !parte.thought) : [{ text: escolha?.delta?.content }];
        if (interacao && evento.event_type === 'step.delta' && evento.delta?.type === 'text') partes = [evento.delta];
        for (const { text } of partes || []) {
          if (!text) continue;
          comprimento += text.length;
          if (comprimento > 30_000) throw new Error('Resposta excedeu o limite.');
          yield text;
        }
      }
      if (terminou || done) break;
    }
    if (!terminou) throw new Error('Fluxo do provedor interrompido.');
  } finally {
    resposta.cleanup?.();
    await reader.cancel().catch(() => {});
    reader.releaseLock();
  }
}
