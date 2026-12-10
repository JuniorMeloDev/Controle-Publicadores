import { criarRespostaComFallback } from './provedores.js';

export function criarStreamTextoProvedor(opcoes) {
  return criarRespostaComFallback(opcoes, lerTrechos);
}

async function* lerTrechos(resposta) {
  const reader = resposta.response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let comprimento = 0;
  let terminou = false;

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += done ? decoder.decode() + '\n' : decoder.decode(value, { stream: true });
      const linhas = buffer.split('\n');
      buffer = linhas.pop();

      for (const linha of linhas) {
        if (!linha.startsWith('data:')) continue;
        const dado = linha.slice(5).trim();
        if (dado === '[DONE]') return;
        if (!dado) continue;
        const evento = JSON.parse(dado);
        if (evento.error) throw new Error('Falha no fluxo do provedor.');

        const gemini = resposta.format === 'gemini';
        const escolha = gemini ? evento.candidates?.[0] : evento.choices?.[0];
        if (escolha?.finishReason || escolha?.finish_reason) terminou = true;
        const partes = gemini ? escolha?.content?.parts?.filter(parte => !parte.thought) : [{ text: escolha?.delta?.content }];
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
