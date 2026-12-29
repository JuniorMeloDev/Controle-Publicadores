import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument } from 'pdf-lib';
import { loadRoute } from './helpers/load-source.mjs';
import { lerAnexosRecentes, lerContexto, lerConversa, salvarInteracao } from '../app/lib/assistente/conversas.js';
import { limiteBytesAnexos } from '../app/lib/assistente/anexos.js';
import { lerFormularioComAnexos, prepararAnexos, prepararLeituraAnexos } from '../app/lib/assistente/lerAnexos.js';
import { criarStreamAnexos } from '../app/lib/assistente/textoProvedor.js';
import { pedidoDeImportacao } from '../app/lib/assistente/importacao-privilegios.js';
import { pedidoDeDadosDoPublicador, pedidoParaEditarPrivilegios } from '../app/lib/assistente/planejamento.js';
import { interpretarRegrasSetoriais } from '../app/lib/assistente/regras-setoriais.js';
import { pedidoDeCampo } from '../app/lib/assistente/campo.js';
import { pedidoDeAssistencia } from '../app/lib/assistente/assistencia.js';
import { pedidoDeHoras } from '../app/lib/assistente/horas-servico.js';
import { pedirEsclarecimento, retomarEsclarecimento } from '../app/lib/assistente/esclarecimentos.js';
import { exibirOfertaDeSubstituicao, ofertaDeSubstituicao, pedidoDeSubstituicaoEmConversa, podeConsultar, ultimaConsulta } from '../app/lib/assistente/politica.js';
import { interpretarRegraDeSubstituicao } from '../app/lib/assistente/regras-substituicao.js';

const id = '00000000-0000-4000-8000-000000000001';

test('envia arquivos sem texto e reutiliza os mesmos anexos em uma pergunta posterior', async t => {
  const perguntas = [];
  t.mock.method(globalThis, 'fetch', async (url, opcoes) => {
    assert.equal(new URL(url).pathname, '/v1beta/interactions');
    const pedido = JSON.parse(opcoes.body);
    assert.equal(pedido.store, false);
    const midias = pedido.input.filter(parte => parte.data);
    assert.deepEqual(midias.map(({ type, mime_type }) => [type, mime_type]), [
      ['image', 'image/png'],
      ['document', 'application/pdf'],
      ['document', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'],
    ]);
    assert.deepEqual(midias.map(({ data }) => Buffer.from(data, 'base64').toString()), ['foto', 'documento', 'planilha']);
    perguntas.push(pedido.input.at(-1).text);
    return new Response([
      { event_type: 'step.delta', delta: { type: 'thought_summary', text: 'Rascunho interno' } },
      { event_type: 'step.delta', delta: { type: 'text', text: 'Arquivos analisados.' } },
      { event_type: 'interaction.completed', interaction: { status: 'completed' } },
    ].map(evento => `data: ${JSON.stringify(evento)}\n\n`).join(''));
  });
  const chaveOriginal = process.env.GEMINI_API_KEY;
  process.env.GEMINI_API_KEY = 'teste-local';
  t.after(() => {
    if (chaveOriginal === undefined) delete process.env.GEMINI_API_KEY;
    else process.env.GEMINI_API_KEY = chaveOriginal;
  });

  const mensagens = [];
  let entradaSalva;
  class Pool {
    async query(sql, valores) {
      if (sql.startsWith('DO ')) return { rows: [] };
      if (sql.startsWith('SELECT c.versao')) {
        assert.deepEqual(valores.slice(0, 2), [42, id]);
        return { rows: mensagens.toReversed().map(msg => ({
          ...msg, versao: mensagens.length / 2, mensagem_com_anexos: mensagens[0].content,
        })) };
      }
      if (sql.startsWith('SELECT a.entrada')) {
        assert.deepEqual(valores, [42, id, 1]);
        return { rows: [{ entrada: entradaSalva }] };
      }
      if (sql.startsWith('WITH conversa')) {
        if (mensagens.length === 0) {
          assert.equal(valores[2], 'foto.png');
          assert.match(sql, /INSERT INTO assistente_anexos_recentes/);
          entradaSalva = JSON.parse(valores[5]);
        } else {
          assert.equal(valores.length, 5);
        }
        mensagens.push({ role: 'user', content: valores[3] }, { role: 'assistant', content: valores[4] });
        return { rows: [{ id, titulo: 'foto.png' }] };
      }
      return { rows: [{ id, titulo: 'foto.png', mensagens }] };
    }
  }
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool, Response, ReadableStream, TextEncoder, AbortController, AbortSignal,
    authorizeRequest: async () => null,
    getUserIdFromRequest: () => 42,
    getUserAccess: async () => ({ permissions: { pages: { assistente: true } } }),
    responsavelDasRegrasDoAssistente: async () => 3,
    conversarSobreRegra: (_mensagem, comando) => comando,
    nomeDeTratamento: () => '',
    pedidoDeImportacao,
    pedidoParaEditarPrivilegios,
    pedidoDeDadosDoPublicador,
    pedidoDeCampo,
    pedidoDeAssistencia,
    pedidoDeHoras,
    pedirEsclarecimento, retomarEsclarecimento,
    confirmacaoRegraPendente: () => null,
    pedidoDeSubstituicaoEmConversa,
    interpretarRegraDeSubstituicao,
    exibirOfertaDeSubstituicao,
    ofertaDeSubstituicao,
    podeConsultar, ultimaConsulta,
    interpretarEdicaoRegraMecanica: () => null,
    interpretarEdicaoRegraVidaMinisterio: () => null,
    interpretarRegrasMecanicas: () => null,
    interpretarRegrasVidaMinisterio: () => null,
    interpretarRegrasSetoriais,
    instrucaoDasRegrasSetoriais: async () => ({ acoes: [], instrucao: '' }),
    interpretarRegraPessoal: () => null,
    interpretarConfirmacaoRegra: () => null,
    provedoresConfigurados: () => [{ id: 'gemini' }],
    executarConsultaAssistente: () => assert.fail('Análise de anexos não executa consultas.'),
    codificarResposta: texto => texto,
    textoDaResposta: texto => texto,
    lerFormularioComAnexos, prepararAnexos, prepararLeituraAnexos, criarStreamAnexos, lerAnexosRecentes, lerContexto, lerConversa, salvarInteracao,
  });
  const body = new FormData();
  body.append('anexos', new File(['foto'], 'foto.png'));
  body.append('anexos', new File(['documento'], 'arquivo.pdf'));
  body.append('anexos', new File(['planilha'], 'dados.xlsx'));
  const resposta = await rota.POST(new Request('http://localhost/api/admin/assistente', { method: 'POST', body }));
  assert.deepEqual((await resposta.text()).trim().split('\n').map(linha => JSON.parse(linha)), [
    { trecho: 'Arquivos analisados.' },
    { conversa: { id, titulo: 'foto.png' } },
  ]);
  const historico = await rota.GET({ nextUrl: new URL(`http://localhost/api/admin/assistente?id=${id}`) });
  assert.deepEqual(historico.body.conversa.mensagens[0], {
    role: 'user', content: '', anexos: ['foto.png', 'arquivo.pdf', 'dados.xlsx'], anexosReutilizaveis: true,
  });

  const segundaPergunta = 'Você consegue ler os dados desse PDF?';
  const segundaResposta = await rota.POST(new Request('http://localhost/api/admin/assistente', {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ conversaId: id, mensagem: segundaPergunta }),
  }));
  assert.match(await segundaResposta.text(), /Arquivos analisados\./);
  assert.deepEqual(perguntas, ['Descreva brevemente o conteúdo dos arquivos anexados.', segundaPergunta]);
  assert.deepEqual(mensagens[2], { role: 'user', content: segundaPergunta });
});

test('usa o texto do PDF com outro provedor quando o Gemini está indisponível', async t => {
  for (const [indice, nome] of ['GEMINI', 'GROQ', 'MISTRAL', 'OPENROUTER', 'NVIDIA', 'CEREBRAS'].entries()) {
    const chave = `${nome}_API_KEY`;
    const anterior = process.env[chave];
    if (indice < 2) process.env[chave] = 'teste-local';
    else delete process.env[chave];
    t.after(() => {
      if (anterior === undefined) delete process.env[chave];
      else process.env[chave] = anterior;
    });
  }

  const pdf = await PDFDocument.create();
  const pagina = pdf.addPage();
  pagina.drawText('Data do encontro', { x: 40, y: 700 });
  pagina.drawText('Responsavel pela atividade', { x: 240, y: 700 });
  pagina.drawText('03/01/2027', { x: 40, y: 680 });
  pagina.drawText('Pessoa de teste', { x: 240, y: 680 });
  const arquivo = new File([await pdf.save()], 'escala.pdf');
  const { entrada } = await prepararAnexos([arquivo]);
  const input = await prepararLeituraAnexos(entrada, 'Qual a data indicada no PDF?');
  assert.deepEqual(input.map(parte => parte.type), ['text', 'text']);
  assert.match(input[1].text, /Data do encontro \| Responsavel pela atividade\n03\/01\/2027 \| Pessoa de teste/);
  const visual = await prepararLeituraAnexos(entrada, 'Mostre o layout do documento.');
  assert.equal(visual[1].type, 'document');
  assert.equal('textoPdf' in visual[1], false);

  const destinos = [];
  t.mock.method(globalThis, 'fetch', async (url, opcoes) => {
    const destino = new URL(url);
    destinos.push(destino.hostname);
    if (destino.hostname === 'generativelanguage.googleapis.com') {
      assert.match(destino.pathname, /streamGenerateContent$/);
      return new Response(null, { status: 503 });
    }
    const { messages } = JSON.parse(opcoes.body);
    assert.match(messages[1].content, /03\/01\/2027 \| Pessoa de teste/);
    return new Response('data: {"choices":[{"delta":{"content":"3 de janeiro de 2027"}}]}\n\ndata: [DONE]\n\n');
  });
  const resposta = [];
  for await (const trecho of criarStreamAnexos({ input })) resposta.push(trecho);
  assert.equal(resposta.join(''), '3 de janeiro de 2027');
  assert.deepEqual(destinos, ['generativelanguage.googleapis.com', 'api.groq.com']);
});

test('rejeita um envio multipart acima do limite mesmo sem Content-Length', async () => {
  const body = new ReadableStream({
    start(controller) {
      controller.enqueue(new Uint8Array(limiteBytesAnexos + 40_000));
      controller.close();
    },
  });
  const pedido = new Request('http://localhost/api/admin/assistente', {
    method: 'POST', body, duplex: 'half', headers: { 'Content-Type': 'multipart/form-data; boundary=teste' },
  });
  assert.equal(pedido.headers.has('content-length'), false);
  assert.equal((await lerFormularioComAnexos(pedido)).status, 413);
});
