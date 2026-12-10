import assert from 'node:assert/strict';
import test from 'node:test';
import { criarStreamTextoProvedor } from '../app/lib/assistente/textoProvedor.js';

test('chat troca de provedor quando o fluxo está vazio ou não começa e encerra ao receber DONE', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const variaveis = ['GEMINI', 'GROQ', 'MISTRAL', 'OPENROUTER', 'NVIDIA', 'CEREBRAS'];
  for (const [indice, provedor] of variaveis.entries()) {
    const chave = provedor + '_API_KEY';
    const anterior = process.env[chave];
    if (indice < 3) process.env[chave] = 'teste-local';
    else delete process.env[chave];
    t.after(() => {
      if (anterior === undefined) delete process.env[chave];
      else process.env[chave] = anterior;
    });
  }

  const destinos = [];
  let groqIniciou;
  const aguardandoGroq = new Promise(resolve => { groqIniciou = resolve; });
  let mistralCancelado = false;
  t.mock.method(globalThis, 'fetch', async (url, { signal }) => {
    const destino = new URL(url).hostname;
    destinos.push(destino);
    if (destino === 'generativelanguage.googleapis.com') {
      return new Response('data: {"candidates":[{"finishReason":"STOP"}]}\n\n');
    }
    if (destino === 'api.groq.com') {
      return new Response(new ReadableStream({
        start(controller) {
          signal.addEventListener('abort', () => controller.error(signal.reason), { once: true });
          groqIniciou();
        },
      }));
    }
    return new Response(new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode('data: {"choices":[{"delta":{"content":"Olá"}}]}\n\ndata: [DONE]\n\n'));
      },
      cancel() { mistralCancelado = true; },
    }));
  });

  const fluxo = criarStreamTextoProvedor({ messages: [{ role: 'user', content: 'Oi' }] });
  const primeiro = fluxo.next();
  await aguardandoGroq;
  t.mock.timers.tick(8_000);
  assert.deepEqual(await primeiro, { done: false, value: 'Olá' });
  assert.equal((await fluxo.next()).done, true);
  assert.deepEqual(destinos, ['generativelanguage.googleapis.com', 'api.groq.com', 'api.mistral.ai']);
  assert.equal(mistralCancelado, true);
});
