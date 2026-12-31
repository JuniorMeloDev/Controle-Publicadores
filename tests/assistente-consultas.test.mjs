import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import vm from 'node:vm';
import { loadModule, loadRoute as carregarRota } from './helpers/load-source.mjs';
import { pedidoDeCampo, executarPedidoDeCampo, comprovanteDeCampo } from '../app/lib/assistente/campo.js';
import { pedidoDeAssistencia, relatorioDeAssistencia } from '../app/lib/assistente/assistencia.js';
import { pedidoDeHoras, relatorioDeHoras } from '../app/lib/assistente/horas-servico.js';
import { esclarecimentoDireto, pedirEsclarecimento, retomarEsclarecimento } from '../app/lib/assistente/esclarecimentos.js';
import { interpretarRegraDeSubstituicao, ordenarCandidatosDeSubstituicao } from '../app/lib/assistente/regras-substituicao.js';
import * as interpretacoes from '../app/lib/assistente/interpretacoes.js';
import { validarDetalhesAvaliacao } from '../app/lib/assistente/avaliacoes.js';
import { conversarSobreRegra } from '../app/lib/assistente/conversa-de-regras.js';

const politica = await loadModule('../../app/lib/assistente/politica.js');
const planejamento = await loadModule('../../app/lib/assistente/planejamento.js');
const partesVida = await loadModule('../../app/lib/life-ministry-parts.js');
const sugestoesVida = await loadModule('../../app/lib/life-ministry-suggestions.js');
const personalizacao = await loadModule('../../app/lib/assistente/personalizacao.js');
const { responsavelDasRegrasDoAssistente, ...regras } = await loadModule('../../app/lib/assistente/regras.js');
const regrasMecanicas = await loadModule('../../app/lib/assistente/regras-mecanicas.js');
const regrasVidaMinisterio = await loadModule('../../app/lib/assistente/regras-vida-ministerio.js');
const regrasSetoriais = await loadModule('../../app/lib/assistente/regras-setoriais.js');
const { criarComprovanteVidaMinisterio } = await import('../app/lib/assistente/confirmacao-vida-ministerio.js');
const calendario = await loadModule('../../app/lib/meeting-calendar.js');
const mecanica = await loadModule('../../app/lib/mechanical-assignments.js');
const datas = await loadModule('../../app/lib/date-format.js');
const controle = await loadModule('../../app/lib/access-control.js');
const { dateKey, daysBetween } = await loadModule('../../app/lib/alerts.js');

const loadRoute = (arquivo, dependencias) => carregarRota(arquivo, {
  ...interpretacoes,
  buscarInterpretacao: async () => null,
  conversarSobreRegra: (_mensagem, comando) => comando,
  interpretarRegraPessoal: regras.interpretarRegraPessoal,
  pedidoDeSubstituicaoEmConversa: politica.pedidoDeSubstituicaoEmConversa,
  interpretarRegraDeSubstituicao,
  lerRegraDeSubstituicao: async () => null,
  pedidoDeDadosDoPublicador: planejamento.pedidoDeDadosDoPublicador,
  interpretarEdicaoRegraMecanica: regrasMecanicas.interpretarEdicaoRegraMecanica,
  interpretarRegrasMecanicas: regrasMecanicas.interpretarRegrasMecanicas,
  responderRegrasMecanicas: regrasMecanicas.responderRegrasMecanicas,
  lerRegrasMecanicas: async () => null,
  interpretarEdicaoRegraVidaMinisterio: regrasVidaMinisterio.interpretarEdicaoRegraVidaMinisterio,
  interpretarRegrasVidaMinisterio: regrasVidaMinisterio.interpretarRegrasVidaMinisterio,
  responderRegrasVidaMinisterio: regrasVidaMinisterio.responderRegrasVidaMinisterio,
  lerRegrasVidaMinisterio: async () => null,
  interpretarRegrasSetoriais: regrasSetoriais.interpretarRegrasSetoriais,
  setoresPermitidosParaRegras: regrasSetoriais.setoresPermitidosParaRegras,
  lerRegrasSetoriais: async () => [],
  instrucaoDasRegrasSetoriais: async () => ({ acoes: [], instrucao: '' }),
  responsavelDasRegrasDoAssistente: async () => 13,
  bloquearRegrasDoResponsavel: regras.bloquearRegrasDoResponsavel,
  pedidoDeCampo,
  pedidoDeAssistencia,
  pedidoDeHoras,
  esclarecimentoDireto, pedirEsclarecimento, retomarEsclarecimento,
  executarPedidoDeCampo,
  comprovanteDeCampo,
  criarComprovanteVidaMinisterio,
  ...dependencias,
});

const hoje = '2030-01-07';
const permissoes = controle.buildAllPermissions();
const basico = controle.normalizePermissions({ pages: { assistente: true } });

test('relatório de assistência no chat sem IA, protegido no histórico e com exportações', async () => {
  let salva;
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql, params) {
        assert.match(sql, /NOT COALESCE\(r.cancelada/);
        assert.deepEqual([...params], ['2029-08-01', hoje, hoje, null, null]);
        return { rows: [
          { data: '2029-12-01', tipo: 'Fim de Semana', presencial: 8, zoom: 1, visitantes: 1 },
          { data: '2029-12-05', tipo: 'Meio de Semana', presencial: 9, zoom: 1 },
          { data: '2030-01-02', tipo: 'Meio de Semana', presencial: 8, zoom: 1, visitantes: 3, visitantes_presencial: 1, visitantes_zoom: 2 },
          { data: '2030-01-06', tipo: 'Fim de Semana', presencial: 0, zoom: 0 },
        ] };
      }
    },
    Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao,
    todayInBrazil: () => hoje,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ mensagens: [] }),
    executarConsultaAssistente: consultas(),
    salvarInteracao: async (_db, _autor, _id, _versao, _pergunta, resposta) => {
      salva = { role: 'assistant', content: resposta };
      return { id: 'teste' };
    },
  });
  const post = await rota.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ mensagem: 'gere um relatorio da assistencia das reuniões' }) }));
  const eventos = (await post.text()).trim().split('\n').map(JSON.parse);
  const resposta = eventos[0].trecho;
  assert.match(resposta, /10,7 pessoas por reunião/);
  assert.match(resposta, /32 presenças acumuladas/);
  assert.match(resposta, /\+20%/);
  assert.match(resposta, /Meio de Semana \| 2 \| 17 \| 2 \| 3 \| 22 \| 11/);
  assert.match(resposta, /sem presenças lançadas/);
  assert.deepEqual(eventos.at(-1).formatos, ['pdf', 'xlsx']);
  assert.equal(politica.textoDaResposta(salva.content, permissoes), resposta);
  assert.doesNotMatch(politica.textoDaResposta(salva.content, basico), /10,7/);
  assert.doesNotMatch(politica.textoDaResposta(salva.content, permissoes, true), /10,7/);
  const detalhe = pedidoDeAssistencia('Mostre por reunião', hoje, [salva]);
  assert.equal(detalhe.detalhe, true);
  assert.equal(detalhe.inicio, '2029-08-01');
  assert.equal((await consultas()({}, basico, detalhe, hoje)).texto, politica.consultaNaoPermitida);
});

function contextoAssistencia(pedido) {
  return [{ role: 'assistant', content: politica.codificarResposta('Resultado', pedido.acao, null, null, pedido) }];
}

test('o chat soma as horas dos pioneiros regulares no ano civil após a escolha curta e protege o histórico', async () => {
  const id = '00000000-0000-4000-8000-000000000013';
  const mensagens = [];
  let consultasSql = 0;
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql, params) {
        consultasSql++;
        assert.match(sql, /JOIN relatorios_mensais/);
        assert.match(sql, /'pioneiro_regular' = ANY\(p.designacoes\)/);
        assert.match(sql, /g.ativo = TRUE/);
        assert.equal(params[0][2], 'Março');
        assert.deepEqual(params[1], [...Array(8).fill(2026), ...Array(4).fill(2027)]);
        assert.equal(params[3], 'regular');
        assert.equal(params[4], null);
        return { rows: [
          { chave: '2026-08', id: 1, nome: 'Fictício Um', horas: '23.5' },
          { chave: '2026-09', id: 1, nome: 'Fictício Um', horas: '51' },
          { chave: '2026-09', id: 2, nome: 'Fictício Dois', horas: '20' },
          { chave: '2026-10', id: 2, nome: 'Fictício Dois', horas: '0' },
          { chave: '2026-11', id: 2, nome: 'Fictício Dois', horas: null },
        ] };
      }
    },
    Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao,
    todayInBrazil: () => '2026-12-28',
    getUserIdFromRequest: () => 7, getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ mensagens }),
    provedoresConfigurados: () => assert.fail('A soma é calculada pelo servidor'),
    executarConsultaAssistente: consultas(),
    salvarInteracao: async (_db, _autor, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
  });
  async function enviar(mensagem) {
    const post = await rota.POST(new Request('https://teste.example/', { method: 'POST',
      body: JSON.stringify({ conversaId: id, mensagem }) }));
    return (await post.text()).trim().split('\n').map(JSON.parse);
  }
  const pergunta = await enviar('Quantas horas de serviço de campo os pioneiros regulares fizeram em 2026?');
  assert.match(pergunta[0].trecho, /soma total.*lista individual/);
  assert.equal(consultasSql, 0);
  const total = await enviar('a soma total');
  assert.match(total[0].trecho, /Total: 94,5 horas/);
  assert.match(total[0].trecho, /Meses com dados: 3 de 12/);
  assert.doesNotMatch(total[0].trecho, /Fictício|Consulte esses dados/);
  assert.doesNotMatch(politica.textoDaResposta(mensagens.at(-1).content, permissoes, true), /94,5/);
  assert.equal(politica.podeCompartilharResposta(mensagens.at(-1).content, basico), false);
  const lista = await enviar('Lista individual');
  assert.match(lista[0].trecho, /Fictício Um \| 2 \| 74,5/);
  const mensal = await enviar('Mês a mês');
  assert.match(mensal[0].trecho, /10\/2026 \| 0/);
  assert.match(mensal[0].trecho, /11\/2026 \| Sem dados/);
  assert.equal(consultasSql, 3);
});

test('chat aceita o nome do pioneiro depois da soma e restringe a consulta ao ID escolhido', async () => {
  const id = '00000000-0000-4000-8000-000000000015';
  const plano = pedidoDeHoras('Total de horas dos pioneiros regulares em 2026', hoje);
  const mensagens = contextoAssistencia(plano);
  const ids = [];
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql, params) {
        if (sql.includes('WITH nomes AS')) {
          const pessoas = [{ id: 701, nome_completo: 'Fictício Um' }, { id: 702, nome_completo: 'Fictício Dois' }];
          return { rows: params[1] === 'ficticio' ? pessoas : params[1] === 'ficticio dois' ? pessoas.slice(1) : [] };
        }
        assert.match(sql, /p.id = \$5/);
        assert.equal(params[3], 'regular');
        assert.equal(params[2][0], '2026-01');
        assert.equal(params[2].at(-1), '2026-12');
        ids.push(params[4]);
        return { rows: [{ chave: '2026-04', id: 702, horas: 45 }] };
      }
    },
    Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, conversarSobreRegra,
    getUserIdFromRequest: () => 7, getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ mensagens }),
    provedoresConfigurados: () => assert.fail('A consulta individual deve ser local'),
    executarConsultaAssistente: consultas(),
    salvarInteracao: async (_db, _autor, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
  });
  async function enviar(mensagem) {
    const post = await rota.POST(new Request('https://teste.example/', { method: 'POST',
      body: JSON.stringify({ conversaId: id, mensagem }) }));
    return (await post.text()).trim().split('\n').map(JSON.parse)[0].trecho;
  }
  assert.match(await enviar('Um pioneiro específico'), /nome ou o apelido/);
  assert.match(await enviar('Fictício'), /mais de um publicador/);
  assert.deepEqual(ids, []);
  const resultado = await enviar('Fictício Dois');
  assert.match(resultado, /Fictício Dois.*Pioneiros regulares/);
  assert.match(resultado, /Total: 45 horas/);
  assert.match(resultado, /04\/2026 \| 45/);
  assert.match(await enviar('A soma total'), /Total: 45 horas/);
  assert.match(await enviar('E do Fictício Inexistente?'), /Não encontrei um publicador/);
  assert.deepEqual(ids, [702, 702]);
});

test('horas separam o nome da categoria, do período e das respostas de navegação', () => {
  const anterior = contextoAssistencia(pedidoDeHoras('Lista de horas dos pioneiros regulares em 2026', hoje));
  for (const texto of ['Fictício Dois', 'E do Fictício Dois?', 'Quero só do pioneiro regular Fictício Dois',
    'Quantas horas o pioneiro regular Fictício Dois fez em 2026?', 'Horas de Fictício Dois em 2026']) {
    const pedido = pedidoDeHoras(texto, hoje, anterior);
    assert.equal(pedido.pessoa, 'ficticio dois', texto);
    assert.equal(pedido.grupo, 'regular');
    assert.equal(pedido.periodo.inicio, '2026-01-01');
    assert.equal(pedido.modo, 'mensal');
  }
  const direta = pedidoDeHoras('Quantas horas fez a pioneira auxiliar Fictícia Exemplo em março de 2026?', hoje);
  assert.equal(direta.grupo, 'auxiliar');
  assert.equal(direta.pessoa, 'ficticia exemplo');
  assert.equal(direta.periodo.inicio, '2026-03-01');
  assert.equal(pedidoDeHoras('E em abril de 2026?', hoje, contextoAssistencia(direta)).pessoa, direta.pessoa);
  assert.equal(pedidoDeHoras('Horas do pioneiro Fictício Dois em 2026', hoje).pessoa, 'ficticio dois');
  assert.equal(pedidoDeHoras('Horas por pioneiro em 2026', hoje).falta, 'grupo');
  assert.equal(pedidoDeHoras('Quero um relatório', hoje, anterior), null);
  assert.equal(pedidoDeHoras('Fictício Dois', hoje), null);
});

test('quem tem menos horas compara os totais por pioneiro, sem pesquisar palavras da pergunta como nomes', async () => {
  const pergunta = 'qual o pioneiro que tem menos horas no ano de 2026?';
  const consultar = consultas();
  const inicial = pedidoDeHoras(pergunta, hoje);
  assert.equal(inicial.pessoa, undefined);
  assert.equal(inicial.falta, 'grupo');
  const escolha = await consultar({}, permissoes, inicial, hoje);
  assert.ok(escolha.sugestoes.includes('Regulares'));
  const plano = pedidoDeHoras('Regulares', hoje, contextoAssistencia(inicial));
  assert.equal(plano.modo, 'menor');
  assert.equal(plano.periodo.inicio, '2026-01-01');
  const individual = pedidoDeHoras('Horas do pioneiro regular Fictício Um em 2025', hoje);
  const direto = pedidoDeHoras(pergunta, hoje, contextoAssistencia({ ...individual, pedirNome: true }));
  assert.deepEqual(direto, plano);
  const rows = [
    { id: 1, nome: 'Fictício Um', chave: '2026-01', horas: '2' },
    { id: 1, nome: 'Fictício Um', chave: '2026-02', horas: '9' },
    { id: 2, nome: 'Fictício Dois', chave: '2026-02', horas: '5' },
    { id: 3, nome: 'Fictício Três', chave: '2026-03', horas: '5' },
    { id: 4, nome: 'Fictício Quatro', chave: '2026-04', horas: null },
  ];
  const db = { query: async (sql, params) => {
    assert.match(sql, /JOIN relatorios_mensais/);
    assert.deepEqual(params.slice(3), ['regular', null, true, null]);
    return { rows };
  } };
  const menor = await consultar(db, permissoes, plano, hoje);
  assert.match(menor.texto, /Menor total informado: 5 horas.*Empate entre 2/);
  assert.match(menor.texto, /Fictício Dois/);
  assert.match(menor.texto, /Fictício Três/);
  assert.doesNotMatch(menor.texto, /Fictício Um|Fictício Quatro/);
  const maior = pedidoDeHoras('E quem fez mais?', hoje, contextoAssistencia(plano));
  const resposta = await consultar(db, permissoes, maior, hoje);
  assert.match(resposta.texto, /Maior total informado: 11 horas/);
  assert.match(resposta.texto, /Fictício Um \| 2 \| 11/);
  rows[3].horas = 0;
  const zero = await consultar(db, permissoes, plano, hoje);
  assert.match(zero.texto, /Menor total informado: 0 horas/);
  assert.match(zero.texto, /Fictício Três/);
  assert.doesNotMatch(zero.texto, /Fictício Dois|Fictício Quatro/);
});

test('ranking de horas respeita a quantidade, soma por pessoa e permite inverter a ordem', async () => {
  const pedido = pedidoDeHoras('me mostre os 3 pioneiros regulares que tem menos horas em 2026', hoje);
  assert.equal(pedido.limite, 3);
  assert.equal(pedido.grupo, 'regular');
  assert.equal(pedido.periodo.inicio, '2026-01-01');
  const rows = [9, 12, 0, 8, 15, null].map((horas, id) => ({ id, horas, nome: 'Fictício ' + id, chave: '2026-01' }));
  rows.push({ id: 0, horas: 10, nome: 'Fictício 0', chave: '2026-02' });
  const db = { query: async () => ({ rows }) };
  const consultar = consultas();
  const nomes = resultado => [...resultado.texto.matchAll(/\| Fictício (\d+) \|/g)].map(m => Number(m[1]));
  const menores = await consultar(db, permissoes, pedido, hoje);
  assert.deepEqual(nomes(menores), [2, 3, 1]);
  const contexto = contextoAssistencia(pedido);
  const maiores = pedidoDeHoras(menores.sugestoes[0], hoje, contexto);
  assert.equal(maiores.limite, 3);
  assert.deepEqual(nomes(await consultar(db, permissoes, maiores, hoje)), [0, 4, 1]);
  assert.equal(pedidoDeHoras('Um pioneiro específico', hoje, contexto).falta, 'nome');
  assert.equal(pedidoDeHoras('E os 5?', hoje, contexto).limite, 5);
  assert.equal(pedidoDeHoras('E em 2025?', hoje, contexto).limite, 3);
  assert.equal(pedidoDeHoras('Quem tem mais horas?', hoje, contexto).limite, undefined);
  const dois = pedidoDeHoras('Os dois pioneiros regulares com menos horas em 2026', hoje);
  rows[1].horas = 8;
  const empate = await consultar(db, permissoes, dois, hoje);
  assert.deepEqual(nomes(empate), [2, 1]);
  assert.match(empate.texto, /empate na última posição/);
  const todos = pedidoDeHoras('Mostre os 10 com mais horas', hoje, contexto);
  assert.equal(nomes(await consultar(db, permissoes, todos, hoje)).length, 5);
});

test('esses 3 mês a mês pede o formato e usa só os IDs exibidos mesmo após mudanças no ranking', async () => {
  const id = '00000000-0000-4000-8000-000000000022';
  const mensagens = [];
  const filtros = [];
  const rows = [10, 40, 30, 20].map((horas, i) => ({
    chave: '2026-01', id: 711 + i, nome: 'Fictício ' + i, horas,
  }));
  rows.push({ chave: '2026-02', id: 713, nome: 'Fictício 2', horas: 0 });
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql, params) {
        assert.match(sql, /p.id = ANY\(\$7::int\[\]\)/);
        filtros.push(params[6]);
        return { rows };
      }
    },
    Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, conversarSobreRegra,
    getUserIdFromRequest: () => 7, getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ mensagens }),
    provedoresConfigurados: () => assert.fail('A consulta deve ser local'),
    executarConsultaAssistente: consultas(),
    salvarInteracao: async (_db, _autor, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
  });
  async function enviar(mensagem) {
    const post = await rota.POST(new Request('https://teste.example/', { method: 'POST',
      body: JSON.stringify({ conversaId: id, mensagem }) }));
    return (await post.text()).trim().split('\n').map(JSON.parse);
  }
  await enviar('Mostre os 3 pioneiros regulares com mais horas em 2026');
  const historico = mensagens.slice();
  assert.doesNotMatch(politica.textoDaResposta(mensagens.at(-1).content, permissoes, true), /712|idsRanking/);
  const pergunta = await enviar('me mostre esses 3 mes a mes');
  assert.match(pergunta[0].trecho, /3 pessoas.*cada uma.*soma/);
  assert.deepEqual(filtros, [null]);
  rows[0].horas = 900;
  const separado = await enviar(pergunta.at(-1).sugestoes[0]);
  assert.match(separado[0].trecho, /Fictício 2 \| 02\/2026 \| 0/);
  assert.match(separado[0].trecho, /Fictício 1 \| 02\/2026 \| Sem dados/);
  assert.doesNotMatch(separado[0].trecho, /Fictício 0|900/);
  const soma = await enviar('Soma mensal do ranking');
  assert.match(soma[0].trecho, /01\/2026 \| 90 \|/);
  assert.deepEqual(filtros, [null, [712, 713, 714], [712, 713, 714]]);
  assert.equal(pedidoDeHoras('Esses dois mês a mês', hoje, historico).falta, 'selecao');
  const antigo = pedidoDeHoras('Os 3 pioneiros regulares com menos horas em 2026', hoje);
  assert.equal(pedidoDeHoras('Esses 3 mês a mês', hoje, contextoAssistencia(antigo)).falta, 'ranking');
});

test('horas reutilizam a pergunta antiga, distinguem o ano de serviço e exigem acesso à análise', async () => {
  const anterior = [{ role: 'assistant', content: 'Quer a soma de horas dos pioneiros regulares em 2026 ou a lista individual?' }];
  const plano = pedidoDeHoras('A soma total', hoje, anterior);
  assert.equal(plano.grupo, 'regular');
  assert.equal(plano.periodo.inicio, '2026-01-01');
  const auxiliar = pedidoDeHoras('E dos auxiliares no ano de serviço de 2026?', hoje, contextoAssistencia(plano));
  assert.equal(auxiliar.grupo, 'auxiliar');
  const consultar = consultas();
  const semAcesso = controle.normalizePermissions({ pages: { assistente: true, relatorios: true } });
  assert.equal((await consultar({}, semAcesso, auxiliar, hoje)).texto, politica.consultaNaoPermitida);
  const vazio = await consultar({ query: async (sql, params) => {
    assert.match(sql, /pioneiro_auxiliar IS TRUE/);
    assert.equal(params[2][0], '2025-09');
    assert.equal(params[2].at(-1), '2026-08');
    assert.deepEqual(params[1], Array(12).fill(2026));
    return { rows: [] };
  } }, permissoes, auxiliar, hoje);
  assert.match(vazio.texto, /Não encontrei horas/);
  assert.equal(pedidoDeHoras('E a agenda de campo?', hoje, contextoAssistencia(plano)), null);
  assert.equal(pedidoDeHoras('E a presença dos anciãos?', hoje, contextoAssistencia(plano)), null);
  assert.equal(pedidoDeHoras('A soma total', hoje), null);
  assert.equal(pedidoDeHoras('Quantas horas Fictício Exemplo fez em agosto de 2026?', hoje).pessoa, 'ficticio exemplo');
});

test('frequência dos anciãos preserva o período, exige os dois acessos e aceita trocar o grupo', async () => {
  const geral = pedidoDeAssistencia('Assistência de todos os publicadores de 2026', hoje);
  const pedido = pedidoDeAssistencia('e a presença dos anciãos?', hoje, contextoAssistencia(geral));
  assert.equal(pedido.acao, 'assistencia-grupos');
  assert.deepEqual(pedido.tipos, ['anciao']);
  assert.equal(pedido.pessoa, undefined);
  const consultar = consultas();
  const parcial = controle.normalizePermissions({ pages: { assistente: true, relatorios: true } });
  assert.equal((await consultar({}, parcial, pedido, hoje)).texto, politica.consultaNaoPermitida);
  const resposta = await consultar({ query: async (sql, params) => {
    assert.match(sql, /p.privilegios::text\[\] && \$7/);
    assert.deepEqual(params, ['2026-01-01', '2026-12-31', hoje, null, null, null, ['anciao'], []]);
    return { rows: [{ nome_completo: 'Fictício Exemplo', previstas: 2, reunioes: 2, presencial: 1, zoom: 1 }] };
  } }, permissoes, pedido, hoje);
  assert.match(resposta.texto, /anciãos/);
  assert.match(resposta.texto, /Fictício Exemplo.*100%/);
  const historico = contextoAssistencia(pedido);
  assert.equal(politica.podeCompartilharResposta(historico[0].content, parcial), false);
  assert.deepEqual(pedidoDeAssistencia('E os servos ministeriais?', hoje, historico).tipos, ['servo_ministerial']);
  assert.deepEqual(pedidoDeAssistencia('E em março?', hoje, historico).tipos, ['anciao']);
  assert.equal(pedidoDeAssistencia('De todos os publicadores', hoje, historico).tipos, undefined);
});

test('chat salva uma pergunta quando a resposta vem vazia ou inválida e aceita a escolha curta sem repetir o período', async () => {
  const id = '00000000-0000-4000-8000-000000000008';
  const mensagens = [];
  const respostas = ['{"acao":"responder"}', '{"acao":"desconhecida"}', '{"acao":"responder"}\nPode reformular sua pergunta?'];
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao,
    getUserIdFromRequest: () => 7, getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ mensagens }),
    provedoresConfigurados: () => ['simulado'],
    criarStreamTextoProvedor: () => texto(respostas.shift()),
    executarConsultaAssistente: async (_db, _permissoes, plano) => {
      if (plano.acao === 'confirmacoes') {
        assert.equal(plano.inicio, '2030-01-14');
        assert.equal(plano.fim, '2030-01-20');
        return { acao: plano.acao, texto: 'Confirmações do período escolhido' };
      }
      assert.equal(plano.acao, 'assistencia');
      assert.equal(plano.inicio, '2026-01-01');
      assert.equal(plano.fim, '2026-12-31');
      return { acao: plano.acao, texto: 'Resultado do período solicitado' };
    },
    salvarInteracao: async (_db, _autor, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
  });
  async function enviar(mensagem) {
    const post = await rota.POST(new Request('https://teste.example/', { method: 'POST',
      body: JSON.stringify({ conversaId: id, mensagem }) }));
    return (await post.text()).trim().split('\n').map(JSON.parse);
  }
  const primeira = await enviar('Preciso de um resumo de 2026');
  assert.match(primeira[0].trecho, /\?/);
  assert.equal(mensagens.at(-1).content, primeira[0].trecho);
  assert.ok(primeira.at(-1).sugestoes.includes('Assistência das reuniões'));
  const segunda = await enviar('Assistência das reuniões');
  assert.equal(segunda[0].trecho, 'Resultado do período solicitado');
  assert.equal(mensagens.at(-2).content, 'Assistência das reuniões');
  const terceira = await enviar('Quero verificar a escala');
  assert.match(terceira[0].trecho, /designações.*confirmações/);
  assert.ok(terceira.at(-1).sugestoes.includes('Confirmações'));
  const quarta = await enviar('Confirmações');
  assert.match(quarta[0].trecho, /qual período.*confirmações/);
  assert.ok(quarta.at(-1).sugestoes.includes('Próxima semana'));
  const quinta = await enviar('Próxima semana');
  assert.equal(quinta[0].trecho, 'Confirmações do período escolhido');
  const sexta = await enviar('Quero preparar uma mensagem');
  assert.match(sexta[0].trecho, /Para quem é o texto/);
  assert.doesNotMatch(sexta[0].trecho, /reformular/);
  assert.equal(respostas.length, 0);
  for (const [frase, trecho] of [['Sobre o serviço de campo', /cobertura/], ['Uma regra', /área/],
    ['Sobre o cadastro', /função/], ['Faça uma mensagem', /texto/]]) {
    assert.match(pedirEsclarecimento(frase, []).texto, trecho);
  }
});

test('comparação anual substitui o filtro individual e inclui empates e publicadores sem presença', async () => {
  const data = '2026-12-28';
  const individual = pedidoDeAssistencia('Assistência de Fictício Exemplo em agosto', data);
  const pergunta = 'gere um relatorio do ano todo de 2026. quem faltou mais a reunião e quem esteve mais presente';
  const plano = pedidoDeAssistencia(pergunta, data, contextoAssistencia({ ...individual, datas: 'faltas' }));
  assert.equal(plano.comparacao, 'faltas');
  assert.equal(plano.inicio, '2026-01-01');
  assert.equal(plano.fim, data);
  assert.equal(plano.pessoa, undefined);
  assert.equal(plano.pedirNome, undefined);
  const db = { query: async (sql, params) => {
    assert.match(sql, /NOT COALESCE\(r.cancelada/);
    assert.match(sql, /GROUP BY a.publicador_id, a.reuniao_id/);
    assert.match(sql, /LEFT JOIN presencas/);
    assert.match(sql, /NOT IN \('inativos', 'removidos'\)/);
    assert.deepEqual([...params], ['2026-01-01', data, data, null, null, null, null, []]);
    return { rows: [
      { nome_completo: 'Fictício Um', reunioes: 8, previstas: 9, presencial: 6, zoom: 2 },
      { nome_completo: 'Fictício Dois', reunioes: 8, previstas: 9, presencial: 0, zoom: 0 },
      { nome_completo: 'Fictício Três', reunioes: 8, previstas: 9, presencial: 8, zoom: 0 },
    ] };
  } };
  const consultar = consultas();
  assert.equal((await consultar({}, basico, plano, data)).texto, politica.consultaNaoPermitida);
  const { texto } = await consultar(db, permissoes, plano, data);
  assert.match(texto, /Mais faltas \(8\).*Fictício Dois/);
  assert.match(texto, /Mais presenças \(8\).*Fictício Três, Fictício Um/);
  assert.match(texto, /Fictício Dois \| 0 \| 0 \| 0 \| 8 \| 0%/);
  assert.doesNotMatch(texto, /Fictício Exemplo/);
  const historico = contextoAssistencia(plano);
  const inverter = pedidoDeAssistencia('Quem teve mais presenças?', data, historico);
  assert.equal(inverter.comparacao, 'presencas');
  assert.equal(inverter.inicio, plano.inicio);
  const semDados = await consultar({ query: async () => ({ rows: [{ reunioes: 0 }] }) }, permissoes, plano, data);
  assert.match(semDados.texto, /Não há reuniões/);
});

test('todos os publicadores encerra a busca por nome e mantém o período mesmo em conversas antigas', () => {
  const anterior = { acao: 'assistencia', inicio: '2026-01-01', fim: '2026-12-28', pedirNome: true, pessoa: 'ficticio' };
  const contexto = contextoAssistencia(anterior);
  for (const texto of ['quero de todos os publicadores', 'de todos', 'todos os publicadores']) {
    const plano = pedidoDeAssistencia(texto, hoje, contexto);
    assert.equal(plano.inicio, anterior.inicio);
    assert.equal(plano.fim, anterior.fim);
    assert.equal(plano.pessoa, undefined);
    assert.equal(plano.pedirNome, undefined);
    assert.ok(plano.comparacao);
  }
  assert.equal(pedidoDeAssistencia('quero de todos os publicadores', hoje), null);
  assert.equal(pedidoDeAssistencia('Quem teve mais partes nas reuniões?', hoje), null);
});

test('pergunta individual mantém os filtros e conta só a modalidade do publicador identificado', async () => {
  const anterior = pedidoDeAssistencia('Assistência das reuniões de fim de semana em outubro de 2029', hoje);
  const pergunta = 'nesse periodo, quantas vezes ficticio exemplo esteve presente nas reuniões?';
  const plano = pedidoDeAssistencia(pergunta, hoje, contextoAssistencia(anterior));
  assert.equal(plano.pessoa, 'ficticio exemplo');
  assert.equal(plano.inicio, '2029-10-01');
  assert.equal(plano.fim, '2029-10-31');
  assert.equal(plano.tipo, 'Fim de Semana');
  const db = { async query(sql, params) {
    if (sql.includes('WITH nomes')) {
      assert.equal(params[1], 'ficticio exemplo');
      return { rows: [{ id: 711, nome_chamado: 'Fictício Exemplo' }] };
    }
    assert.match(sql, /a.publicador_id = \$5/);
    assert.deepEqual([...params], ['2029-10-01', '2029-10-31', hoje, 'Fim de Semana', 711]);
    return { rows: ['Presencial', 'Zoom', null, null].map((modalidade, i) => ({
      data: '2029-10-' + ['06', '13', '20', '27'][i], modalidade, tipo: 'Fim de Semana',
      presencial: i === 3 ? 0 : 50, zoom: i === 3 ? 0 : 20, visitantes: 3,
    })) };
  } };
  const consultar = consultas();
  const resultado = await consultar(db, permissoes, plano, hoje);
  assert.match(resultado.texto, /Fictício Exemplo.*2 de 3 reuniões.*66,7%/);
  assert.match(resultado.texto, /Presencial: \*\*1\*\*.*Zoom: \*\*1\*\*/);
  assert.doesNotMatch(resultado.texto, /presenças acumuladas|pessoas por reunião|visitantes/i);
  const historico = contextoAssistencia(plano);
  const detalhe = pedidoDeAssistencia('Mostre por reunião', hoje, historico);
  assert.equal(detalhe.pessoa, plano.pessoa);
  assert.match((await consultar(db, permissoes, detalhe, hoje)).texto, /20\/10\/2029 \| Fim de Semana \| Sem registro/);
  assert.equal(pedidoDeAssistencia('E em novembro?', hoje, historico).inicio, '2029-11-01');
  assert.equal(pedidoDeAssistencia('E em novembro?', hoje, historico).pessoa, plano.pessoa);
  assert.equal(pedidoDeAssistencia('E a limpeza?', hoje, historico), null);
  assert.equal((await consultar({}, basico, plano, hoje)).texto, politica.consultaNaoPermitida);
  const pendente = pedidoDeAssistencia(pergunta, hoje);
  assert.equal(pendente.semPeriodo, true);
  const retomada = pedidoDeAssistencia('outubro de 2029', hoje, contextoAssistencia(pendente));
  assert.equal(retomada.pessoa, plano.pessoa);
  assert.equal(retomada.inicio, plano.inicio);
});

test('a data da falta usa a pessoa e o ano do histórico, sem incluir reuniões sem lançamentos', async () => {
  const anterior = pedidoDeAssistencia('Assistência de Fictício Exemplo em 2028', hoje);
  const historico = contextoAssistencia(anterior);
  const plano = pedidoDeAssistencia('qual foi o dia da reunião em agosto que ele faltou?', hoje, historico);
  assert.equal(plano.inicio, '2028-08-01');
  assert.equal(plano.fim, '2028-08-31');
  assert.equal(plano.pessoa, 'ficticio exemplo');
  assert.equal(plano.datas, 'faltas');
  const rows = ['Presencial', null, 'Zoom', null].map((modalidade, i) => ({
    data: '2028-08-' + ['06', '13', '20', '27'][i], tipo: 'Fim de Semana', modalidade,
    presencial: i === 3 ? 0 : 30, zoom: 0, visitantes: 1,
  }));
  const db = { query: async sql => ({ rows: sql.includes('WITH nomes') ? [{ id: 711, nome_chamado: 'Fictício Exemplo' }] : rows }) };
  const consultar = consultas();
  const resposta = await consultar(db, permissoes, plano, hoje);
  assert.match(resposta.texto, /13\/08\/2028 \| domingo \| Fim de Semana \| Sem registro/);
  assert.doesNotMatch(resposta.texto, /(?:06|20|27)\/08\/2028|Frequência|esteve presente em/);
  const presencas = pedidoDeAssistencia('Em quais dias esteve presente?', hoje, contextoAssistencia(plano));
  const positivas = await consultar(db, permissoes, presencas, hoje);
  assert.match(positivas.texto, /06\/08\/2028.*Presencial/);
  assert.match(positivas.texto, /20\/08\/2028.*Zoom/);
  assert.doesNotMatch(positivas.texto, /13\/08\/2028/);
  rows[0].modalidade = null;
  const varias = (await consultar(db, permissoes, plano, hoje)).texto;
  assert.match(varias, /06\/08\/2028.*\n.*13\/08\/2028/);
  rows[0].modalidade = rows[1].modalidade = 'Zoom';
  assert.match((await consultar(db, permissoes, plano, hoje)).texto, /todas as reuniões com lançamento/);
  for (const frase of ['Quando ela faltou?', 'Mostre as datas das faltas', 'Quais foram os dias que faltou?',
    'Quando Fictício Exemplo não compareceu?', 'E as faltas?']) {
    const pedido = pedidoDeAssistencia(frase, hoje, historico);
    assert.equal(pedido.pessoa, plano.pessoa, frase);
    assert.equal(pedido.datas, 'faltas', frase);
  }
});

test('nome ausente ou ambíguo não dispara relatório geral e permite responder com o nome completo', async () => {
  const consultar = consultas();
  const plano = pedidoDeAssistencia('Assistência do publicador Fictício em novembro de 2029', hoje);
  assert.equal(plano.pessoa, 'ficticio');
  for (const rows of [[], [{ id: 1, nome_completo: 'Fictício Um' }, { id: 2, nome_completo: 'Fictício Dois' }]]) {
    const resultado = await consultar({ query: async sql => {
      assert.match(sql, /WITH nomes/);
      return { rows };
    } }, permissoes, plano, hoje);
    assert.equal(resultado.pedirNome, true);
    assert.match(resultado.texto, rows.length ? /mais de um/ : /Não encontrei/);
    const resposta = pedidoDeAssistencia('Fictício Dois', hoje, contextoAssistencia({ ...plano, pedirNome: true }));
    assert.equal(resposta.pessoa, 'ficticio dois');
    assert.equal(resposta.inicio, plano.inicio);
  }
  for (const frase of ['Quantas presenças Fictício Dois teve nas reuniões?', 'Qual a frequência de Fictício Dois?',
    'Em quantas reuniões o Fictício Dois participou?', 'E o Fictício Dois?']) {
    assert.equal(pedidoDeAssistencia(frase, hoje, contextoAssistencia(plano)).pessoa, 'ficticio dois', frase);
  }
});

test('assistência distingue períodos, tipos, meses não consecutivos e ausência de registros', async () => {
  const plano = pedidoDeAssistencia('Compare as assitencias de março e maio de 2029', hoje);
  assert.deepEqual(plano.selecionar, ['2029-03', '2029-05']);
  const rows = ['03', '04', '05'].map(m => ({ data: '2029-' + m + '-01', tipo: 'Fim de Semana', presencial: 4, zoom: 0 }));
  const texto = await relatorioDeAssistencia({ query: async () => ({ rows }) }, plano, hoje);
  assert.match(texto, /8 presenças acumuladas/);
  assert.doesNotMatch(texto, /04\/2029/);
  const recentes = pedidoDeAssistencia('Assistência das últimas 2 reuniões', hoje);
  assert.equal(recentes.limite, 2);
  const resultado = await relatorioDeAssistencia({ query: async () => ({ rows }) }, recentes, hoje);
  assert.match(resultado, /8 presenças acumuladas/);
  assert.match(resultado, /01\/04\/2029/);
  assert.doesNotMatch(resultado, /01\/03\/2029/);
  const ano = pedidoDeAssistencia('Gráfico de presenças nas reuniões de fim de semana do ano passado', hoje);
  assert.equal(ano.tipo, 'Fim de Semana');
  assert.equal(ano.fim, '2029-12-31');
  assert.match(await relatorioDeAssistencia({ query: async () => ({ rows: [] }) }, ano, hoje), /Não encontrei/);
  assert.equal(pedidoDeAssistencia('assistência de 30/02/2029', hoje).erro, true);
  assert.equal(pedidoDeAssistencia('assistência de 2031', hoje).erro, true);
  assert.equal(pedidoDeAssistencia('escala de privilégios das reuniões', hoje), null);
});
async function* texto(...partes) { yield* partes; }
async function coletar(fluxo) { const saida = []; for await (const item of fluxo) saida.push(item); return saida; }

test('separa o nome das datas relativas e por extenso, inclusive na virada de ano', () => {
  for (const [quando, inicio, fim = inicio] of [
    ['amanhã', '2026-12-25'], ['depois de amanhã', '2026-12-26'],
    ['em 15 de janeiro de 2027', '2027-01-15'], ['no dia 2 de janeiro', '2027-01-02'],
    ['no mês passado', '2026-11-01', '2026-11-30'], ['na semana retrasada', '2026-12-07', '2026-12-13'],
    ['daqui a dois meses', '2027-02-01', '2027-02-28'],
  ]) {
    assert.deepEqual(planejamento.pedidoMensalDePrivilegios('Quais os privilégios mecânicos do João ' + quando + '?', '2026-12-24'),
      { acao: 'privilegios', pessoa: 'João', inicio, fim }, quando);
  }
  assert.equal(planejamento.pedidoMensalDePrivilegios('Privilégios mecânicos de Ana em 31 de fevereiro', hoje), null);
  assert.deepEqual(planejamento.pedidoDeVidaMinisterio('Simule Vida e Ministério para 15 de janeiro', hoje),
    { simulacao: true, inicio: '2030-01-15', fim: '2030-01-15' });
});

test('dúvidas sobre o funcionamento não disparam escalas nem editores', () => {
  assert.equal(planejamento.pedidoMensalDePrivilegios('Como funciona a escala de privilégios mecânicos de janeiro?', hoje), null);
  assert.equal(planejamento.pedidoParaEditarPrivilegios('Como editar os privilégios mecânicos de março?', hoje), null);
  assert.equal(planejamento.pedidoDeVidaMinisterio('Pode me explicar como montar a escala de Vida e Ministério?', hoje), null);
});

test('continua a última consulta por período, pessoa e situação sem interpretar o texto da resposta', () => {
  const historico = pedido => [{ role: 'assistant', content: politica.codificarResposta('texto protegido', pedido.acao, undefined, undefined, pedido) }];
  const consulta = { acao: 'designacoes', pessoa: 'João', categoria: 'vida_ministerio', inicio: '2031-03-01', fim: '2031-03-31' };
  const continuar = (texto, pedido) => planejamento.planejarConsultaEmContexto(texto, hoje, historico(pedido));
  const abril = continuar('E em abril?', consulta);
  assert.deepEqual(abril, { ...consulta, inicio: '2031-04-01', fim: '2031-04-30' });
  const maria = continuar('E a Maria?', abril);
  assert.deepEqual(maria, { ...abril, pessoa: 'Maria' });
  assert.deepEqual(continuar('Mostre somente as pendentes', maria), { ...maria, acao: 'confirmacoes', estado: 'pendentes' });
  assert.deepEqual(continuar('Quais estão pendentes?', maria), { ...maria, acao: 'confirmacoes', estado: 'pendentes' });
  assert.equal(continuar('E as do Carlos, por favor?', maria).pessoa, 'Carlos');
  const privilegios = { acao: 'privilegios', pessoa: 'João' };
  assert.deepEqual(continuar('E amanhã?', privilegios), { ...privilegios, inicio: '2030-01-08', fim: '2030-01-08' });
  assert.equal(continuar('E a reunião?', consulta), null);
  assert.equal(continuar('E em abril?', { acao: 'cartao-publicador' }), null);
  assert.equal(planejamento.planejarConsultaEmContexto('E amanhã?', hoje, [...historico(consulta), { role: 'assistant', content: 'Outro assunto' }]), null);
});

test('a semana seguinte começa depois do período exibido para Fictício, mesmo ao reabrir a conversa', async () => {
  const id = '00000000-0000-4000-8000-000000000007';
  const mensagens = [];
  const periodos = [];
  let dataAtual = '2026-12-26';
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql) {
        assert.match(sql, /WITH nomes AS/);
        return { rows: [{ id: 1, nome_completo: 'Fictício Exemplo', nome_chamado: 'Fictício Exemplo' }] };
      }
    },
    Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, conversarSobreRegra,
    todayInBrazil: () => dataAtual,
    getUserIdFromRequest: () => 7, getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ mensagens }),
    provedoresConfigurados: () => ['simulado'],
    criarStreamTextoProvedor: () => {
      assert.equal(mensagens.length, 0);
      return texto('{"acao":"designacoes","pessoa":"Fictício"}');
    },
    executarConsultaAssistente: consultas({ getActiveAssignments: async (_db, { publisherId, today, until }) => {
      assert.equal(publisherId, 1);
      periodos.push([today, until]);
      return periodos.length === 1 ? [{ data_reuniao: '2027-01-07', nome_parte: 'Leitura', categoria: 'Vida e Ministério' }] : [];
    } }),
    salvarInteracao: async (_db, _autor, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
  });
  async function enviar(mensagem) {
    const resposta = await rota.POST(new Request('https://teste.example/', { method: 'POST', body: JSON.stringify({ conversaId: id, mensagem }) }));
    return (await resposta.text()).trim().split('\n').map(JSON.parse);
  }
  const primeira = await enviar('Quais são as próximas designações de fictício');
  assert.match(primeira[0].trecho, /26\/12\/2026 a 08\/01\/2027/);
  assert.equal(primeira.at(-1).sugestoes.at(-1), 'E na semana de 11/01/2027?');
  assert.equal(politica.ultimaConsulta(mensagens.at(-1)).fim, '2027-01-08');
  dataAtual = '2027-02-20';
  const segunda = await enviar('E na próxima semana?');
  assert.match(segunda[0].trecho, /Fictício Exemplo no período de 11\/01\/2027 a 17\/01\/2027/);
  await enviar(segunda.at(-1).sugestoes.at(-1));
  await enviar('E na semana seguinte?');
  await enviar('E na semana anterior?');
  assert.deepEqual(periodos, [
    ['2026-12-26', '2027-01-08'], ['2027-01-11', '2027-01-17'], ['2027-01-18', '2027-01-24'],
    ['2027-01-25', '2027-01-31'], ['2027-01-18', '2027-01-24'],
  ]);
});

test('conversas antigas recuperam o período visível e uma pergunta independente continua relativa a hoje', () => {
  const anterior = { acao: 'designacoes', pessoa: 'Fictício', categoria: 'vida_ministerio' };
  for (const resposta of ['### Designações de Fictício Exemplo\n\n**1 designação** · 26/12/2026 a 08/01/2027.',
    'Não encontrei designações de Fictício Exemplo no período de 26/12/2026 a 08/01/2027.']) {
    const mensagens = [{ role: 'assistant', content: politica.codificarResposta(resposta, anterior.acao, undefined, undefined, anterior) }];
    assert.deepEqual(planejamento.planejarConsultaEmContexto('E na proxima semana?', hoje, mensagens),
      { ...anterior, inicio: '2027-01-11', fim: '2027-01-17' });
    assert.deepEqual(planejamento.planejarConsultaEmContexto('Quem tem parte na próxima semana?', '2026-12-26', mensagens),
      { acao: 'designacoes', inicio: '2026-12-28', fim: '2027-01-03' });
  }
});

test('a API consulta a semana, refina pendências e revalida o acesso sem chamar a IA', async () => {
  const id = '00000000-0000-4000-8000-000000000002';
  const mensagens = [];
  const consultas = [];
  let acesso = permissoes;
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, conversarSobreRegra,
    todayInBrazil: () => hoje,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: acesso }),
    lerContexto: async () => ({ mensagens }),
    executarConsultaAssistente: async (_client, permissions, plano) => {
      consultas.push(plano);
      if (!politica.podeConsultar(permissions, plano.acao)) return { acao: null, texto: politica.consultaNaoPermitida };
      return { acao: plano.acao, texto: 'Resultado da agenda' };
    },
    salvarInteracao: async (_db, _autor, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
  });
  async function enviar(mensagem) {
    const resposta = await rota.POST(new Request('https://teste.example/api/admin/assistente', {
      method: 'POST', body: JSON.stringify({ conversaId: id, mensagem }),
    }));
    return (await resposta.text()).trim().split('\n').map(JSON.parse);
  }
  const eventos = await enviar('Quem tem parte semana que vem?');
  assert.deepEqual(eventos.at(-1).sugestoes, ['Analise a distribuição', 'Só as pendentes', 'E na semana de 21/01/2030?']);
  assert.deepEqual(consultas[0], { acao: 'designacoes', inicio: '2030-01-14', fim: '2030-01-20' });
  await enviar('Só as pendentes');
  assert.deepEqual(consultas[1], { ...consultas[0], acao: 'confirmacoes', estado: 'pendentes' });
  acesso = basico;
  const negado = await enviar('E amanhã?');
  assert.equal(negado[0].trecho, politica.consultaNaoPermitida);
  assert.equal(negado.at(-1).sugestoes, undefined);
});

test('o chat executa análise, comparação e filtro de setor sem enviar os resultados à IA', async () => {
  const id = '00000000-0000-4000-8000-000000000003';
  const mensagens = [];
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql) {
        assert.match(sql, /FROM publicadores p/);
        return { rows: [{ id: 1, nome_completo: 'Ana', sexo: 'Feminino' }, { id: 2, nome_completo: 'Pedro', sexo: 'Masculino' }] };
      }
    }, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, conversarSobreRegra,
    todayInBrazil: () => hoje,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ mensagens }),
    executarConsultaAssistente: consultas({ listarExclusoes: async () => [{ id: '2' }], getActiveAssignments: async (_db, { today }) => [
      { publicador_id: 1, nome_chamado: 'Ana', data_reuniao: today, origem: 'vida_ministerio' },
      { publicador_id: 2, nome_chamado: 'Pedro', data_reuniao: today, origem: 'limpeza_semanal' },
    ] }),
    salvarInteracao: async (_db, _autor, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
  });
  async function enviar(mensagem) {
    const resposta = await rota.POST(new Request('https://teste.example/api/admin/assistente', {
      method: 'POST', body: JSON.stringify({ conversaId: id, mensagem }),
    }));
    return (await resposta.text()).trim().split('\n').map(JSON.parse);
  }
  const primeira = await enviar('Analise a distribuição de designações deste mês.');
  assert.match(primeira[0].trecho, /2 designações/);
  assert.deepEqual(primeira.at(-1).sugestoes, ['Compare com o mês passado', 'Só Vida e Ministério']);
  const comparacao = await enviar(primeira.at(-1).sugestoes[0]);
  assert.match(comparacao[0].trecho, /31\/12\/2029/);
  const setor = await enviar(comparacao.at(-1).sugestoes[0]);
  assert.match(setor[0].trecho, /Ana/);
  assert.doesNotMatch(setor[0].trecho, /Pedro/);
  assert.equal(politica.ultimaConsulta(mensagens.at(-1)).compararInicio, '2029-12-01');
  assert.deepEqual(setor.at(-1).sugestoes, ['Quem está há mais tempo sem parte?', 'Todos os setores']);
  const rodizio = await enviar(setor.at(-1).sugestoes[0]);
  assert.match(rodizio[0].trecho, /Rodízio de Vida e Ministério/);
  assert.match(rodizio[0].trecho, /Ana/);
  assert.doesNotMatch(rodizio[0].trecho, /Pedro/);
  const semParte = await enviar(rodizio.at(-1).sugestoes[0]);
  assert.doesNotMatch(semParte[0].trecho, /Pedro/);
  assert.equal(politica.ultimaConsulta(mensagens.at(-1)).semParte, true);
});

test('a análise entende o atalho, a virada do ano e a troca de setor sem perder os períodos', () => {
  const pedir = (pergunta, anterior) => planejamento.pedidoDeDistribuicao(pergunta, hoje, anterior
    ? [{ role: 'assistant', content: politica.codificarResposta('resultado privado', anterior.acao, undefined, undefined, anterior) }] : []);
  const janeiro = { acao: 'distribuicao', inicio: '2030-01-01', fim: '2030-01-31' };
  assert.deepEqual(pedir('Analise a distribuição de designações deste mês.'), janeiro);
  const comparacao = pedir('Compare as designações de dezembro e janeiro de 2030');
  assert.deepEqual(comparacao, { acao: 'distribuicao', inicio: '2029-12-01', fim: '2029-12-31',
    compararInicio: janeiro.inicio, compararFim: janeiro.fim });
  assert.deepEqual(pedir('Só Vida e Ministério', comparacao), { ...comparacao, categoria: 'vida_ministerio' });
  assert.deepEqual(pedir('Compare com o mês passado', janeiro), { ...janeiro, compararInicio: '2029-12-01', compararFim: '2029-12-31' });
  assert.deepEqual(pedir('Compare as designações deste mês com o mês passado'), pedir('Compare com o mês passado', janeiro));
  assert.equal(pedir('Compare com abril', comparacao).compararInicio, '2029-04-01');
  assert.equal(pedir('Compare com o mês passado'), null);
  assert.equal(pedir('Como analisar a distribuição de designações deste mês?'), null);
  assert.equal(pedir('Compare os privilégios mecânicos de janeiro e fevereiro').categoria, 'privilegios_mecanicos');
});

test('o provedor pode solicitar distribuição, mas não períodos incompletos ou setores desconhecidos', async () => {
  const pedido = { acao: 'distribuicao', inicio: '2030-01-01', fim: '2030-01-31', categoria: 'limpeza_semanal' };
  const interpretar = plano => coletar(planejamento.interpretarResposta(texto(JSON.stringify(plano))));
  assert.equal((await interpretar(pedido))[0].plano.categoria, 'limpeza_semanal');
  for (const extra of [{ compararInicio: '2030-02-01' }, { compararFim: '2030-02-30' }, { categoria: 'cadastro' }, { fim: null }]) {
    assert.equal((await interpretar({ ...pedido, ...extra }))[0].plano, undefined);
  }
});

test('a distribuição separa homônimos, compara os dois períodos e identifica repetições na escala', async () => {
  const item = (id, data, setor = 'vida_ministerio') => ({ publicador_id: id, nome_chamado: 'Ana', nome_completo: 'Nome civil',
    data_reuniao: data, origem: setor });
  const chamadas = [];
  const consultar = consultas({ getActiveAssignments: async (_db, { today, until }) => {
    chamadas.push([today, until]);
    return today === '2030-01-01' ? [item(1, '2030-01-01'), item(2, '2030-01-01', 'limpeza_semanal')] :
      [item(1, '2030-02-05'), item(1, '2030-02-12'), item(2, '2030-02-06'), item(2, '2030-02-06')];
  } });
  const pedido = planejamento.pedidoDeDistribuicao('Compare Vida e Ministério em janeiro e fevereiro de 2030', hoje, []);
  const resultado = await consultar({}, permissoes, pedido, hoje);
  assert.deepEqual(chamadas, [['2030-01-01', '2030-01-31'], ['2030-02-01', '2030-02-28']]);
  assert.match(resultado.texto, /3 designações a mais/);
  assert.match(resultado.texto, /Ana \(1\) \| 1 \| 2 \| \+1/);
  assert.match(resultado.texto, /Ana \(2\) \| 0 \| 2 \| \+2/);
  assert.match(resultado.texto, /semanas consecutivas/);
  assert.match(resultado.texto, /2 designações em 06\/02\/2030/);
  assert.doesNotMatch(resultado.texto, /Nome civil/);
  const salva = politica.codificarResposta(resultado.texto, resultado.acao, undefined, undefined, pedido);
  assert.doesNotMatch(politica.textoDaResposta(salva, basico), /Ana|2030/);
  assert.doesNotMatch(politica.textoDaResposta(salva, permissoes, true), /Ana/);
});

test('a distribuição valida autorização e ambos os períodos antes de acessar a agenda', async () => {
  let chamadas = 0;
  const consultar = consultas({ getActiveAssignments: async () => { chamadas++; return []; } });
  const plano = { acao: 'distribuicao', inicio: '2030-01-01', fim: '2030-01-31' };
  assert.equal((await consultar({}, basico, plano, hoje)).texto, politica.consultaNaoPermitida);
  assert.match((await consultar({}, permissoes, { ...plano, compararInicio: hoje, compararFim: '2030-05-01' }, hoje)).texto, /63 dias/);
  assert.equal(chamadas, 0);
  assert.match((await consultar({}, permissoes, plano, hoje)).texto, /Não encontrei designações/);
  assert.equal(chamadas, 1);
});

test('a correção pede sobrenome antes de pesquisar e preserva a consulta, inclusive o período', async () => {
  const anterior = { acao: 'designacoes', pessoa: 'João', inicio: hoje, fim: '2030-01-12', categoria: 'vida_ministerio' };
  const continuar = (texto, pedido) => planejamento.pedidoDeAnalise(texto, hoje, [
    { role: 'assistant', content: politica.codificarResposta('privado', pedido.acao, undefined, undefined, pedido) },
  ]);
  const pendente = continuar('Não era esse João, era o outro.', anterior);
  assert.equal(pendente.corrigirPessoa, true);
  assert.match((await consultas()({}, permissoes, pendente, hoje)).texto, /sobrenome/);
  assert.deepEqual(continuar('João Lima', pendente), { ...anterior, pessoa: 'João Lima', corrigirPessoa: false });
  assert.equal(continuar('Quem tem parte amanhã?', pendente), null);
});

test('o pedido combinado mostra a escala e destaca as pendências só para quem pode ver confirmações', async () => {
  const plano = planejamento.planejarConsultaEmContexto('Quem tem parte semana que vem e quem ainda não respondeu?', hoje, []);
  assert.equal(plano.acao, 'confirmacoes');
  const consultar = consultas({ getActiveAssignments: async () => [
    { nome_chamado: 'Ana', data_reuniao: '2030-01-15', nome_parte: 'Parte A', resposta: 'sem_resposta' },
    { nome_chamado: 'Bia', data_reuniao: '2030-01-15', nome_parte: 'Parte B', resposta: 'sim' },
  ] });
  const resposta = await consultar({}, permissoes, plano, hoje);
  assert.match(resposta.texto, /Aguardando resposta\*\* · Ana/);
  assert.match(resposta.texto, /Bia \| Parte B/);
  const semAcesso = controle.normalizePermissions({ pages: { assistente: true, designacoes: true } });
  assert.equal((await consultar({}, semAcesso, plano, hoje)).texto, politica.consultaNaoPermitida);
});

test('o voto pertence à resposta da própria conversa e pode ser alterado ou removido', async () => {
  const { avaliarResposta } = await import('../app/lib/assistente/conversas.js');
  const conversaId = '00000000-0000-4000-8000-000000000003';
  const consultasVoto = [];
  const db = { async query(sql, valores) {
    if (sql.startsWith('DO ')) return { rows: [] };
    assert.match(sql, /c.publicador_id = \$1 AND c.id = \$2 AND m.id = \$3 AND m.role = 'assistant'/);
    consultasVoto.push({ sql, valores });
    return { rows: valores[0] === 13 ? [{ id: 7 }] : [] };
  } };
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, getUserIdFromRequest: () => 13, validarDetalhesAvaliacao,
    avaliarResposta: (_, ...args) => avaliarResposta(db, ...args),
  });
  const votar = (avaliacao, detalhes) => rota.POST(new Request('https://teste.example/api/admin/assistente', {
    method: 'POST', body: JSON.stringify({ conversaId, mensagemId: '7', avaliacao, detalhes }),
  }));
  assert.equal((await votar('sim')).status, 400);
  for (const dados of [{ motivo: 'inexistente' }, { motivo: 'regra', compartilhar: 'sim' },
    { motivo: 'publicador', correcao: 'a'.repeat(1001) }, { motivo: 'outro', correcao: '\0' }]) {
    assert.equal((await votar(false, dados)).status, 400);
  }
  assert.equal((await votar(true, { motivo: 'regra' })).status, 400);
  for (const nota of [true, false, null]) assert.equal((await votar(nota)).status, 204);
  assert.deepEqual(consultasVoto[1].valores, [13, conversaId, '7', false, null]);
  assert.match(consultasVoto[1].sql, /ON CONFLICT/);
  assert.match(consultasVoto[2].sql, /DELETE FROM assistente_avaliacoes/);
  assert.equal((await votar(false, { motivo: 'regra', correcao: '  Conferir regras  ', nome: 'ignorar' })).status, 204);
  assert.deepEqual(JSON.parse(consultasVoto[3].valores[4]), { motivo: 'regra', correcao: 'Conferir regras', compartilhar: false });
  assert.match(consultasVoto[3].sql, /revisada_em = NULL/);
  assert.equal(await avaliarResposta(db, 14, conversaId, '7', true), false);
});

test('a perda de acesso impede compartilhar a resposta antiga, mantendo o voto sem compartilhamento', async () => {
  const conteudo = politica.codificarResposta('nomes protegidos', 'designacoes');
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class { async query() { return { rows: [{ content: conteudo }] }; } },
    Response, ...politica, validarDetalhesAvaliacao, getUserIdFromRequest: () => 13,
    getUserAccess: async () => ({ permissions: basico }),
    avaliarResposta: async (_db, _autor, _id, _mensagem, _util, detalhes) => !detalhes.compartilhar,
  });
  const votar = compartilhar => rota.POST(new Request('https://teste.example/', { method: 'POST', body: JSON.stringify({
    conversaId: '00000000-0000-4000-8000-000000000003', mensagemId: '7', avaliacao: false,
    detalhes: { motivo: 'outro', compartilhar },
  }) }));
  assert.equal((await votar(true)).status, 409);
  assert.equal((await votar(false)).status, 204);
  assert.equal(politica.podeCompartilharResposta(conteudo, permissoes), true);
});

test('uma interpretação aprovada reconhece variações sem perder negação, nomes e datas', async () => {
  const { buscarInterpretacao } = await import('../app/lib/assistente/conversas.js');
  const ativas = [{ frase: 'quem falta responder', consulta: 'pendencias' }];
  const db = { async query(sql, parametros) {
    if (sql.startsWith('DO ')) return { rows: [] };
    return { rows: ativas.filter(item => parametros[0].includes(item.frase)) };
  } };
  const buscar = texto => buscarInterpretacao(db, interpretacoes.fraseDeConsulta(texto));
  for (const pergunta of ['Quem ainda não confirmou?', 'Quais estão pendentes?', 'Quem ainda não deu retorno?',
    'Por favor, pode me dizer quem não respondeu?', 'Quem falta responder, por favor?']) {
    assert.equal(await buscar(pergunta), 'pendencias', pergunta);
  }
  for (const pergunta of ['Quem confirmou?', 'Quem já respondeu?', 'Quem falta responder amanhã?', 'Carlos ainda não confirmou?']) {
    assert.equal(await buscar(pergunta), null, pergunta);
  }
  ativas.push({ frase: 'quem ainda nao confirmou', consulta: 'semana' });
  assert.equal(await buscar('Quem ainda não confirmou?'), 'semana');
  assert.equal(await buscar('Quais estão pendentes?'), null);
  ativas.length = 0;
  assert.equal(await buscar('Quem não respondeu?'), null);
});

test('a conversa compara Fictício e Carlos, inclui zero e só sugere redistribuição com candidato autorizado', async () => {
  const id = '00000000-0000-4000-8000-000000000010';
  const mensagens = [];
  const pessoas = ['Fictício', 'Carlos'].map((nome_completo, i) => ({ id: i + 1, nome_completo, sexo: 'Masculino', privilegios: [] }));
  const partes = ['2030-02-06', '2030-02-13'].map((data_reuniao, i) => ({ id: 'vida-' + (10 + i), data_reuniao,
    origem: 'vida_ministerio', publicador_id: 1, nome_completo: 'Fictício', nome_parte: 'Leitura da Bíblia' }));
  let excluido = true;
  let exclusiva = false;
  let permissao = permissoes;
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql, params) {
        if (sql.includes('WITH nomes AS')) return { rows: pessoas.filter(p => p.nome_completo.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase() === params[1]) };
        if (sql.includes('FROM reunioes_registro r')) return { rows: [{ id: 8, tipo: 'Meio de Semana', data: '2030-02-06',
          dados_json: { treasures: [{ title: 'Leitura da Bíblia' }] } }] };
        if (sql.includes('FROM publicadores p')) return { rows: pessoas };
        if (sql.includes('FROM designacoes_reuniao d')) return { rows: [{ ...partes[0], id: 10, reuniao_id: 8 }] };
        assert.fail(sql);
      }
    },
    Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, conversarSobreRegra,
    todayInBrazil: () => hoje, getUserIdFromRequest: () => 7, getUserAccess: async () => ({ permissions: permissao }),
    lerContexto: async () => ({ mensagens }),
    provedoresConfigurados: () => [],
    executarConsultaAssistente: consultas({
      getActiveAssignments: async (_db, { publisherId, today, until }) => partes.filter(item =>
        item.publicador_id === publisherId && item.data_reuniao >= today && item.data_reuniao <= until),
      getPublisherAssignments: async () => partes,
      listarExclusoes: async () => excluido ? [{ id: '2' }] : [],
      lerRegraDeSubstituicao: async () => exclusiva ? { exclusiva: true, ids: [99] } : null,
    }),
    salvarInteracao: async (_db, _autor, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
  });
  async function enviar(mensagem) {
    const resposta = await rota.POST(new Request('https://teste.example/', { method: 'POST', body: JSON.stringify({ conversaId: id, mensagem }) }));
    assert.equal(resposta.status, 200, mensagem);
    const eventos = (await resposta.text()).trim().split('\n').map(JSON.parse);
    return { resposta: eventos[0].trecho, sugestoes: eventos.at(-1).sugestoes };
  }
  await enviar('Quais são as próximas designações do Fictício?');
  assert.match((await enviar('E no próximo mês?')).resposta, /01\/02\/2030 a 28\/02\/2030/);
  const carlos = await enviar('E as do Carlos?');
  assert.match(carlos.resposta, /Carlos.*01\/02\/2030/);
  assert.ok(carlos.sugestoes.includes('Compare os dois'));
  const juntos = await enviar('Compare os dois');
  assert.match(juntos.resposta, /Fictício \| 2 \| 2/);
  assert.match(juntos.resposta, /Carlos \| 0 \| 0/);
  assert.match((await enviar('Qual deles teve menos partes?')).resposta, /Carlos\*\* tem 2 designações a menos/);
  assert.match((await enviar('Sugira uma redistribuição')).resposta, /Não encontrei uma troca/);
  excluido = false;
  exclusiva = true;
  assert.match((await enviar('Sugira uma redistribuição')).resposta, /Não encontrei uma troca/);
  exclusiva = false;
  assert.match((await enviar('Sugira uma redistribuição')).resposta, /Carlos pode assumir.*Fictício.*Nenhuma troca foi salva/);
  assert.match((await enviar('E no próximo mês?')).resposta, /01\/03\/2030 a 31\/03\/2030/);
  permissao = basico;
  assert.equal((await enviar('Compare os dois')).resposta, politica.consultaNaoPermitida);
});

test('interpretações aprovadas são exatas e montam apenas consultas com datas atuais', () => {
  const { fraseDeConsulta, planoDaInterpretacao } = interpretacoes;
  assert.equal(fraseDeConsulta('  QUEM   está faltando? '), 'quem esta faltando');
  for (const frase of ['sim', 'S-21', 'exclua o Carlos', 'me passe o telefone', 'dois\npedidos', 'x'.repeat(141)]) {
    assert.equal(fraseDeConsulta(frase), '');
  }
  for (const id of ['constructor', '__proto__', 'salvar', 'regras', ['hoje']]) assert.equal(planoDaInterpretacao(id, hoje), null);
  assert.deepEqual(planoDaInterpretacao('proxima', '2026-12-31'), { acao: 'designacoes', inicio: '2027-01-04', fim: '2027-01-10' });
  assert.deepEqual(planoDaInterpretacao('distribuicao', '2028-02-18'), { acao: 'distribuicao', inicio: '2028-02-01', fim: '2028-02-29' });
  assert.deepEqual(planoDaInterpretacao('semParte', hoje), { acao: 'rodizio', dias: 90, semParte: true });
});

test('só o super admin com permissão ativa uma interpretação e o chat revalida o acesso de cada conta', async () => {
  let acesso = { isSuperAdmin: false, permissions: permissoes };
  const mapa = new Map();
  const buscas = [];
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, conversarSobreRegra,
    getUserIdFromRequest: () => 7, getUserAccess: async () => acesso,
    definirInterpretacao: async (_db, id, versao, frase, consulta) => {
      assert.equal(id, '2');
      assert.equal(versao, 'v1');
      if (frase === null) mapa.clear();
      else mapa.set(frase, consulta);
      return true;
    },
    buscarInterpretacao: async (_db, frase) => { buscas.push(frase); return mapa.get(frase); },
    provedoresConfigurados: () => [],
    executarConsultaAssistente: consultas({ getActiveAssignments: async (_db, opcoes) => {
      assert.equal(opcoes.today, hoje);
      assert.equal(opcoes.until, '2030-01-13');
      return [{ nome_chamado: 'Ana', data_reuniao: hoje, nome_parte: 'Leitura', resposta: 'sem_resposta' }];
    } }),
    salvarInteracao: async () => ({ id: 'teste' }),
  });
  const post = body => rota.POST(new Request('https://teste.example/', { method: 'POST', body: JSON.stringify(body) }));
  const ativar = (frase = 'Quem falta responder?', consulta = 'pendencias') =>
    post({ revisarAvaliacao: { id: '2', versao: 'v1', interpretacao: frase === null ? null : { frase, consulta } } });
  assert.equal((await ativar()).status, 403);
  acesso = { isSuperAdmin: true, permissions: basico };
  assert.equal((await ativar()).status, 403);
  acesso.permissions = permissoes;
  assert.equal((await ativar('Quem falta responder?', 'salvar')).status, 400);
  assert.equal((await ativar('Quem tem parte amanhã?')).status, 409);
  assert.equal((await ativar()).status, 204);
  acesso = { isSuperAdmin: false, permissions: permissoes };
  const enviar = async mensagem => (await (await post({ mensagem })).text()).trim().split('\n').map(JSON.parse)[0].trecho;
  assert.match(await enviar('QUEM falta responder!'), /Ana/);
  acesso.permissions = basico;
  assert.equal(await enviar('Quem falta responder?'), politica.consultaNaoPermitida);
  assert.deepEqual(buscas, ['quem falta responder', 'quem falta responder']);
  assert.equal((await post({ mensagem: 'Quem falta responder na quinta?' })).status, 503);
  acesso = { isSuperAdmin: true, permissions: permissoes };
  assert.equal((await ativar(null)).status, 204);
  assert.equal((await post({ mensagem: 'Quem falta responder?' })).status, 503);
});

test('a cópia usa o endereço da escala sem sintaxe Markdown e ignora links não permitidos', async () => {
  const { textoParaCopiar } = await import('../app/lib/assistente/markdownParser.js');
  assert.equal(textoParaCopiar('**Resumo**\n\n[Ver na escala](/admin/designacoes?highlight=1)', 'https://exemplo.test'),
    'Resumo\n\nVer na escala — https://exemplo.test/admin/designacoes?highlight=1');
  assert.equal(textoParaCopiar('[Abrir](/admin/privado)', 'https://exemplo.test'), 'Abrir');
});

test('a conferência usa a consulta original, exige permissão e nunca conclui a revisão', async () => {
  const plano = { acao: 'designacoes', inicio: '2026-12-28', fim: '2027-01-03', pessoa: 'Fictício' };
  let original = politica.codificarResposta('resultado', plano.acao, undefined, undefined, plano);
  let acesso = basico;
  let revisoes = 0;
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, ...politica, getUserIdFromRequest: () => 7,
    getUserAccess: async () => ({ isSuperAdmin: true, permissions: acesso }),
    respostaParaConferencia: async () => original,
    executarConsultaAssistente: async (_db, _permissoes, pedido) => {
      assert.deepEqual(JSON.parse(JSON.stringify(pedido)), plano);
      return { texto: 'Resultado atual' };
    },
    revisarAvaliacao: async (_db, _id, _versao, nota) => {
      revisoes++;
      return nota === 'Período conferido';
    },
  });
  const postar = campos => rota.POST(new Request('https://teste.example/', { method: 'POST',
    body: JSON.stringify({ revisarAvaliacao: { id: '1', versao: 'v1', ...campos } }) }));
  const conferir = () => postar({ conferirAgenda: true, pessoa: 'Outro', inicio: '2029-01-01' });
  assert.equal((await conferir()).status, 403);
  acesso = permissoes;
  assert.equal((await conferir()).body.texto, 'Resultado atual');
  for (const invalida of [null, 'Resposta livre', politica.codificarResposta('privado', 'designacoes', undefined, undefined,
    { acao: 'designacoes', pessoa: 'Fictício' })]) {
    original = invalida;
    assert.equal((await conferir()).status, 409);
  }
  assert.equal((await postar({ nota: 'a'.repeat(1001) })).status, 400);
  assert.equal(revisoes, 0);
  assert.equal((await postar({ nota: ' Período conferido ' })).status, 204);
});

test('painel e revisão exigem super admin e preservam as permissões da resposta compartilhada', async () => {
  let acesso = { isSuperAdmin: false, permissions: permissoes };
  let leituras = 0;
  let revisoes = 0;
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, ...politica, getUserIdFromRequest: () => 7, getUserAccess: async () => acesso,
    painelAvaliacoes: async (_db, revisadas, pagina) => {
      leituras++;
      assert.equal(revisadas, false);
      assert.equal(pagina, 1);
      return { grupos: [], itens: [{ resposta: politica.codificarResposta('Nomes privados', 'designacoes') }, { resposta: null }] };
    },
    revisarAvaliacao: async (_db, id, versao) => {
      revisoes++;
      return id === '2' && versao === 'atual';
    },
  });
  const ler = (pagina = 1) => rota.GET({ nextUrl: new URL('https://teste.example/?avaliacoes=1&pagina=' + pagina) });
  const revisar = versao => rota.POST(new Request('https://teste.example/', { method: 'POST',
    body: JSON.stringify({ revisarAvaliacao: { id: '2', versao } }) }));
  assert.equal((await ler()).status, 403);
  assert.equal((await revisar('atual')).status, 403);
  assert.equal(leituras + revisoes, 0);
  acesso = { isSuperAdmin: true, permissions: basico };
  assert.equal((await ler(-1)).status, 400);
  const limitado = (await ler()).body;
  assert.doesNotMatch(JSON.stringify(limitado), /Nomes privados/);
  assert.equal(limitado.itens[1].resposta, null);
  acesso.permissions = permissoes;
  assert.equal((await ler()).body.itens[0].resposta, 'Nomes privados');
  assert.equal((await revisar('desatualizada')).status, 409);
  assert.equal((await revisar('atual')).status, 204);
});

test('o tratamento usa só o primeiro nome chamado, sem recorrer ao nome civil', () => {
  const { nomeDeTratamento } = personalizacao;
  assert.equal(nomeDeTratamento({ nome_chamado: ' Zé Carlos ', nome_completo: 'José Carlos Lima' }), 'Zé');
  assert.equal(nomeDeTratamento({ nome_chamado: ' ', nome_completo: ' Ana-Maria Lopes ' }), '');
  assert.equal(nomeDeTratamento(null), '');
  assert.equal(personalizacao.nomeDeExibicao({ nome_chamado: ' Zé Carlos ', nome_completo: 'José Carlos Lima' }), 'Zé Carlos');
});

function consultas(dependencias = {}, funcao = 'consultar') {
  const source = readFileSync(new URL('../app/lib/assistente/consultas.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const context = vm.createContext({
    relatorioDeAssistencia,
    relatorioDeHoras,
    ...regras, ...regrasMecanicas, ...regrasVidaMinisterio, ...regrasSetoriais, ...partesVida, ...sugestoesVida,
    ...politica, ...calendario, ...mecanica, ...datas, ...controle, dateKey, daysBetween,
    withCalendarState: (meeting, calendario) => ({ ...meeting, ...calendario.cancelamentos?.[meeting.id] }),
    getCalendarContext: async () => ({}),
    getActiveAssignments: async () => [],
    getPublisherAssignments: async () => [],
    responseLabels: { sim: 'Confirmada', nao: 'Recusada', sem_resposta: 'Sem resposta' },
    withAssignmentResponses: async (_client, assignments) => assignments,
    lerRegrasMecanicas: async () => null,
    lerRegrasVidaMinisterio: async () => null,
    lerRegraDeSubstituicao: async () => null,
    prepararRegraDeSubstituicao: async () => {},
    ordenarCandidatosDeSubstituicao,
    ...dependencias,
  });
  vm.runInContext(source + '\nglobalThis.consultar = executarConsultaAssistente; globalThis.regra = executarRegraPessoal; globalThis.plano = planoDaSubstituicao;', context);
  return context[funcao];
}

test('interpreta consultas no fluxo, mantém respostas gerais e rejeita ações de escrita', async () => {
  const consulta = await coletar(planejamento.interpretarResposta(texto('\x60\x60', '\x60json\n{\n', '"acao":"confirmacoes","estado":"recusadas",\n"inicio":"2030-01-09"}', '\n\x60\x60\x60')));
  assert.equal(consulta[0].plano.acao, 'confirmacoes');
  assert.equal(consulta[0].plano.inicio, '2030-01-09');
  const resposta = await coletar(planejamento.interpretarResposta(texto('{"acao":"responder"}\nPrimeira ', 'frase.')));
  assert.equal(resposta.map(item => item.texto).join(''), 'Primeira frase.');
  for (const plano of [
    '{"acao":"salvar_designacao","id":42}',
    '{"acao":"confirmacoes","inicio":"2030-02-31"}',
  ]) {
    const resultado = await coletar(planejamento.interpretarResposta(texto(plano)));
    assert.equal(resultado[0].plano, undefined);
    assert.equal(resultado[0].esclarecer, true);
    assert.match(resultado[0].texto, /\?$/);
  }
});

test('Muse entrega 131 designações incluindo a reunião após a limpeza e pagina listas maiores', async () => {
  const gerar = quantidade => Array.from({ length: quantidade }, (_, i) => ({
    publicador_id: i + 1, origem: i === quantidade - 1 ? 'discursos_publicos' : 'limpeza_semanal',
    data_reuniao: i === quantidade - 1 ? '2027-01-10' : '2027-01-09',
    categoria: i === quantidade - 1 ? 'Discursos Públicos' : 'Limpeza Semanal',
    nome_parte: i === quantidade - 1 ? 'Presidente' : 'Limpeza Geral',
    nome_completo: 'Fictício ' + (i + 1), resposta: i === 0 ? 'nao' : 'sim',
  }));
  const hoje = '2027-01-04';
  const plano = { acao: 'designacoes', inicio: hoje, fim: '2027-01-10' };
  const acesso = controle.buildAllPermissions();
  const consultar = consultas({ getActiveAssignments: async () => gerar(131) });
  const semana = await consultar({}, acesso, plano, hoje, { paginaAgenda: 1 });
  assert.equal(semana.paginacao.total, 131);
  assert.ok(semana.texto.includes('Reuniões (1) e limpeza (130)'));
  assert.equal(semana.paginacao.proximaPagina, null);
  assert.equal(semana.texto.match(/Fictício /g).length, 131);
  assert.equal(semana.texto.match(/Limpeza Geral/g).length, 1);
  assert.match(semana.texto, /10\/01\/2027.*Presidente.*Fictício 131/);
  assert.match((await consultar({}, acesso, plano, hoje)).texto, /primeiras 40/);
  const maior = consultas({ getActiveAssignments: async () => gerar(204) });
  const confirmar = paginaAgenda => maior({}, acesso, { ...plano, acao: 'confirmacoes', estado: 'confirmadas' }, hoje, { paginaAgenda });
  const primeira = await confirmar(1);
  const segunda = await confirmar(2);
  assert.equal(primeira.paginacao.proximaPagina, 2);
  assert.equal(segunda.paginacao.proximaPagina, null);
  assert.equal(segunda.paginacao.total, 203);
  assert.deepEqual((primeira.texto + segunda.texto).match(/Fictício \d+/g),
    gerar(204).slice(1).map(item => item.nome_completo));
  assert.match((await confirmar(3)).texto, /Página indisponível/);
});

test('as permissões de cada consulta são exigidas antes de acessar o banco', async () => {
  const consultar = consultas();
  const proibido = { query: () => assert.fail('Uma consulta negada acessou o banco.') };
  for (const acao of ['dados-publicador', 'cartao-publicador', 'designacoes', 'confirmacoes', 'privilegios', 'substitutos', 'salvar']) {
    const resultado = await consultar(proibido, basico, { acao }, hoje);
    assert.match(resultado.texto, /não tem permissão/);
    assert.equal(resultado.acao, null);
  }
  assert.equal(politica.podeConsultar(controle.normalizePermissions({ pages: { assistente: true, designacoes: true } }), 'confirmacoes'), false);
});

test('dados cadastrais, S-21 e designações obedecem a permissões distintas', async () => {
  const consultar = consultas();
  const acesso = controle.normalizePermissions({
    pages: { assistente: true, publicadores: true },
    actions: { designacoes_confirmacoes: true, privilegios_mecanicos_editar: true },
  });
  const db = { query: () => assert.fail('O Assistente não deve buscar dados cadastrais ou S-21.') };
  const dados = await consultar(db, acesso, { acao: 'dados-publicador' }, hoje);
  assert.match(dados.texto, /\/admin\/gerenciar/);
  for (const acao of ['cartao-publicador', 'confirmacoes', 'privilegios']) {
    assert.equal((await consultar(db, acesso, { acao }, hoje)).texto, politica.consultaNaoPermitida);
  }
  const acessoS21 = { ...acesso, actions: { s21_visualizar: true } };
  assert.match((await consultar(db, acessoS21, { acao: 'cartao-publicador' }, hoje)).texto, /\/admin\/gerenciar/);
  assert.equal(politica.podeConsultar({ ...acessoS21, pages: basico.pages }, 'cartao-publicador'), false);
  assert.equal((await consultar(db, permissoes, { acao: 'regras' }, hoje)).texto, politica.consultaNaoPermitida);
  assert.match(politica.textoDaResposta(politica.codificarResposta(dados.texto, dados.acao), basico), /Resultado oculto/);
});

test('o atalho identifica o publicador no histórico e permite repetir a consulta sem chamar o provedor', async () => {
  let acesso = permissoes;
  let encontrada = true;
  let totalConsultas = 0;
  let falha = false;
  const idConversa = '00000000-0000-4000-8000-000000000001';
  const designacao = { id: 'mecanico-51', origem: 'privilegios_mecanicos', reuniao_id: 10, publicador_id: 7, nome_chamado: '  Paco  ', nome_completo: 'Paulo Exemplo', nome_parte: 'Indicador Interno', data_reuniao: '2030-01-09' };
  const perguntaCompleta = 'Sugira um substituto para Paco, que recusou a designação “Indicador Interno” de 09/01/2030 (Privilégios Mecânicos).';
  const perguntaRepetida = 'Pode sugerir novamente?';
  const mensagens = [];
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, NextResponse: Response, ...politica, randomUUID, formatDateBR: datas.formatDateBR,
    planoDaSubstituicao: consultas({}, 'plano'),
    getUserIdFromRequest: () => 13,
    responsavelDasRegrasDoAssistente: async () => 7,
    getUserAccess: async () => ({ permissions: acesso }),
    getRefusedAssignment: async (_db, usuario, id, data) => {
      assert.deepEqual([usuario, id, data], [13, '42', hoje]);
      return encontrada ? designacao : null;
    },
    executarConsultaAssistente: async (_db, _permissoes, plano, data, opcoes) => {
      totalConsultas++;
      assert.equal(data, hoje);
      assert.equal(opcoes.responsavelId, 7);
      assert.equal(opcoes.designacaoRecusada, designacao);
      assert.deepEqual({ ...plano }, { acao: 'substitutos', inicio: '2030-01-09', fim: '2030-01-09', privilegio: 'Indicador Interno' });
      if (falha) throw new Error('Banco indisponível após identificar a recusa.');
      return { texto: 'Sugestão: **Dani**.', substituicao: { reuniaoId: 10, tipoId: 3, publicadorId: 18, nome: 'Dani', excecao: false } };
    },
    provedoresConfigurados: () => assert.fail('O atalho não precisa de IA.'),
    lerContexto: async (_db, usuario, id) => {
      assert.equal(usuario, 13);
      assert.equal(id, idConversa);
      return { versao: mensagens.length / 2, mensagens };
    },
    salvarInteracao: async (_db, usuario, id, versao, pergunta, resposta) => {
      assert.equal(usuario, 13);
      assert.equal(id, mensagens.length ? idConversa : null);
      assert.equal(versao, mensagens.length ? mensagens.length / 2 : undefined);
      assert.equal(pergunta, mensagens.length === 2 ? perguntaRepetida : perguntaCompleta);
      assert.equal(politica.textoDaResposta(resposta, permissoes), 'Sugestão: **Dani**.');
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id: idConversa };
    },
  });
  const post = body => route.POST(new Request('https://teste.example/api/admin/assistente', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  }));
  const abrir = recusaId => post({ recusaId, pessoa: 'Forjada' });
  const result = await abrir('recusa:42');
  assert.equal(result.status, 200);
  const eventos = (await result.text()).trim().split('\n').map(linha => JSON.parse(linha));
  assert.equal(eventos[0].trecho, 'Sugestão: **Dani**.');
  assert.equal(eventos[1].pergunta, perguntaCompleta);
  assert.equal(eventos[1].substituicao.nome, 'Dani');
  assert.equal(eventos[1].substituicao.publicadorId, undefined);
  assert.equal(politica.ofertaDeSubstituicao(mensagens[1], permissoes).publicadorId, 18);
  assert.equal((await post({ conversaId: idConversa, mensagem: perguntaRepetida })).status, 200);
  assert.equal((await post({ conversaId: idConversa, mensagem: perguntaCompleta })).status, 200);
  falha = true;
  const indisponivel = await abrir('recusa:42');
  assert.equal(indisponivel.status, 503);
  assert.equal((await indisponivel.json()).pergunta, perguntaCompleta);
  assert.equal(mensagens.length, 6);
  falha = false;
  acesso = { pages: { assistente: true, designacoes: true }, actions: {} };
  assert.equal((await abrir('recusa:42')).status, 403);
  acesso = permissoes;
  encontrada = false;
  assert.equal((await abrir('recusa:42')).status, 404);
  assert.equal((await abrir('recusa:9223372036854775808')).status, 400);
  assert.equal(totalConsultas, 4);
});

test('na conversa de uma recusa, sugira outro e a escolha por nome preparam uma oferta para o candidato escolhido', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const data = '2030-01-09';
  const parte = 'Leitura da Bíblia (4 min)';
  const designacao = { id: 'vida-51', publicador_id: 13, reuniao_id: 10, origem: 'vida_ministerio',
    data_reuniao: data, nome_chamado: 'João', nome_parte: parte };
  const publicadores = [
    { id: 13, nome_completo: 'João Exemplo', sexo: 'Masculino', privilegios: [] },
    { id: 14, nome_completo: 'Bruno Exemplo', nome_chamado: 'Beto', sexo: 'Masculino', privilegios: [] },
    { id: 15, nome_completo: 'Danilo Paixão Exemplo', nome_chamado: 'Danilo Paixão', sexo: 'Masculino', privilegios: [] },
    ...Array.from({ length: 6 }, (_, indice) => ({
      id: 20 + indice, nome_completo: `Zara ${indice + 1}`, sexo: 'Masculino', privilegios: [],
    })),
  ];
  const mensagens = [];
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql) {
        if (sql.includes('FROM reunioes_registro')) return { rows: [{ id: 10, data, tipo: 'Meio de Semana', dados_json: { treasures: [{ title: parte }] } }] };
        if (sql.includes('FROM designacoes_reuniao')) return { rows: [{ ...publicadores[0], id: 51, publicador_id: 13, reuniao_id: 10, data_reuniao: data, nome_parte: parte }] };
        if (sql.includes('FROM publicadores p')) return { rows: publicadores };
        assert.fail(sql);
      }
    },
    Response, randomUUID, ...politica, formatDateBR: datas.formatDateBR,
    planoDaSubstituicao: consultas({}, 'plano'),
    executarConsultaAssistente: consultas({ listarExclusoes: async () => [] }),
    getUserIdFromRequest: () => 13,
    getUserAccess: async () => ({ permissions: permissoes }),
    getRefusedAssignment: async (_db, usuario, recusaId) => {
      assert.deepEqual([usuario, recusaId], [13, '42']);
      return designacao;
    },
    lerContexto: async () => ({ mensagens }),
    salvarInteracao: async (_db, _usuario, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
    provedoresConfigurados: () => assert.fail('A escolha de um substituto não passa pelo provedor.'),
  });
  const enviar = async body => {
    const resposta = await route.POST(new Request('https://teste.example/api/admin/assistente', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
    }));
    assert.equal(resposta.status, 200);
    return (await resposta.text()).trim().split('\n').map(linha => JSON.parse(linha));
  };
  const inicial = await enviar({ recusaId: 'recusa:42' });
  assert.equal(inicial[1].substituicao.nome, 'Beto');
  const lista = await enviar({ conversaId: id, mensagem: 'sugira outro' });
  assert.match(lista[0].trecho, /Danilo Paixão/);
  assert.doesNotMatch(lista[0].trecho, /Beto/);
  const outraLista = await enviar({ conversaId: id, mensagem: 'sugira outro' });
  assert.match(outraLista[0].trecho, /Zara 5/);
  assert.doesNotMatch(outraLista[0].trecho, /Danilo Paixão|Zara 1/);
  const esgotou = await enviar({ conversaId: id, mensagem: 'sugira outro' });
  assert.match(esgotou[0].trecho, /Todos os candidatos disponíveis já apareceram/);
  assert.match(lista[0].trecho, /O primeiro nome basta/);
  const cabecalho = lista[0].trecho.split('\n\n', 2).join('\n\n');
  mensagens.push({ role: 'user', content: 'danilo' }, { role: 'assistant', content: politica.codificarResposta(
    `${cabecalho}\n\nNão encontrei candidatos disponíveis para essa parte com as regras da escala.`, 'vida_ministerio') });
  assert.equal(politica.pedidoDeSubstituicaoEmConversa(mensagens, 'dani'), null);
  const escolhida = await enviar({ conversaId: id, mensagem: 'danilo' });
  assert.match(escolhida[0].trecho, /Publicador escolhido: \*\*Danilo Paixão\*\*/);
  assert.doesNotMatch(escolhida[0].trecho, /Última designação registrada/);
  assert.equal(escolhida[1].substituicao.nome, 'Danilo Paixão');
  assert.equal(politica.ofertaDeSubstituicao(mensagens.at(-1), permissoes).publicadorId, 15);
  const somenteCandidatosExibidos = { somenteCandidatosExibidos: true };
  assert.equal(politica.pedidoDeSubstituicaoEmConversa(mensagens, 'Use Danilo', somenteCandidatosExibidos).nome, 'danilo');
  assert.equal(politica.pedidoDeSubstituicaoEmConversa(mensagens, 'Use esta orientação nas próximas reuniões', somenteCandidatosExibidos), null);
  const ambiguo = await enviar({ conversaId: id, mensagem: 'zara' });
  assert.match(ambiguo[0].trecho, /Informe o nome completo/);
  assert.equal(ambiguo[1].substituicao, undefined);

  const listaAntiga = { role: 'assistant', content: politica.codificarResposta('### Substitutos para a parte\n\nLista antiga', 'vida_ministerio') };
  mensagens.splice(2, mensagens.length, { role: 'user', content: 'sugira outro' }, listaAntiga,
    { role: 'user', content: 'coloque danilo paixão' }, listaAntiga);
  const recuperada = await enviar({ conversaId: id, mensagem: 'coloque danilo paixão' });
  assert.equal(recuperada[1].substituicao.nome, 'Danilo Paixão');
  mensagens.push({ role: 'user', content: 'Priorize para substituições: Danilo Paixão' },
    { role: 'assistant', content: politica.codificarResposta('Regra salva', 'regras-substituicao') });
  assert.equal(politica.pedidoDeSubstituicaoEmConversa(mensagens, 'Sugira novamente').recusaId, 'recusa:42');
  mensagens.push({ role: 'user', content: 'Quem substitui no microfone amanhã?' }, listaAntiga);
  assert.equal(politica.pedidoDeSubstituicaoEmConversa(mensagens, 'coloque danilo paixão'), null);
});

test('a regra pessoal salva a ordem dos nomes encontrados e não grava uma lista incompleta', async () => {
  const escritas = [];
  const executar = consultas({ salvarRegraDeSubstituicao: async (_db, id, regra) => escritas.push({ id, regra }) }, 'regra');
  const db = { query: async (_sql, [_termos, nome]) => ({ rows: {
    bia: [{ id: 2, nome_chamado: 'Bia', nome_completo: 'Beatriz Silva' }],
    ana: [{ id: 1, nome_chamado: 'Ana', nome_completo: 'Ana Silva' }],
  }[nome] ?? [] }) };
  const comando = interpretarRegraDeSubstituicao('Use apenas para substituições: Bia, Ana');
  assert.match((await executar(db, basico, 13, comando)).texto, /não tem permissão/);
  assert.equal(escritas.length, 0);
  const invalida = interpretarRegraDeSubstituicao('Priorize para substituições: Bia, Desconhecida');
  assert.match((await executar(db, permissoes, 13, invalida)).texto, /Desconhecida/);
  assert.equal(escritas.length, 0);
  assert.match((await executar(db, permissoes, 13, comando)).texto, /lista exclusiva/);
  assert.deepEqual(Array.from(escritas[0].regra.ids), [2, 1]);
  assert.equal(escritas[0].regra.exclusiva, true);
  await executar(db, permissoes, 13, interpretarRegraDeSubstituicao('Limpe a lista de substituições'));
  assert.deepEqual(escritas[1], { id: 13, regra: null });
});

test('só o super admin aprova regras da congregação e a aprovação grava a política compartilhada', async () => {
  const sugestao = {
    id: '00000000-0000-4000-8000-000000000042',
    texto: 'Presidente: Ana',
    regra: { tipo: 'lista', grupos: ['presidente'], nomes: ['Ana'] },
    publicadores: { Ana: 7 },
  };
  const politicaAtual = { textos: [], intervalo: false, listas: {}, exclusivos: {}, bloqueios: {} };
  let superAdmin = true;
  let acessosSugestao = 0;
  let politicaSalva;
  const decisoes = [];
  const client = {
    async query(sql) {
      if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] };
      if (sql.includes('SELECT id FROM publicadores')) return { rows: [{ id: 7 }] };
      assert.fail(`Consulta inesperada: ${sql}`);
    },
    release() {},
  };
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class { async connect() { return client; } },
    Response,
    NextResponse: Response,
    getUserIdFromRequest: () => 9,
    getUserAccess: async () => ({ isSuperAdmin: superAdmin, permissions: permissoes }),
    bloquearSugestaoRegraVidaMinisterio: async () => { acessosSugestao++; return sugestao; },
    compilarRegrasVidaMinisterio: regrasVidaMinisterio.compilarRegrasVidaMinisterio,
    lerPoliticaVidaMinisterioCongregacao: async (_db, opcoes) => {
      assert.equal(opcoes.bloquear, true);
      return politicaAtual;
    },
    salvarPoliticaVidaMinisterioCongregacao: async (_db, politica, administradorId) => {
      assert.equal(administradorId, 9);
      politicaSalva = politica;
    },
    marcarSugestaoRegraVidaMinisterio: async (_db, id, status, administradorId) => {
      decisoes.push([id, status, administradorId]);
      return true;
    },
  });
  const post = revisao => route.POST(new Request('https://teste.example/api/admin/assistente', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ revisarSugestao: revisao }),
  }));

  const aprovada = await post({ id: sugestao.id, decisao: 'aprovar' });
  assert.equal(aprovada.status, 200);
  assert.deepEqual(politicaSalva.listas.presidente.ids, ['7']);
  assert.deepEqual(decisoes.at(-1), [sugestao.id, 'aprovada', 9]);

  superAdmin = false;
  const negada = await post({ id: sugestao.id, decisao: 'aprovar' });
  assert.equal(negada.status, 403);
  assert.equal(acessosSugestao, 1);
});

test('o chat entende a regra de histórico da imagem e ensina os comandos reais sem chamar a IA', async () => {
  let regra = { exclusiva: true, ids: [5], nomes: ['Bia'] };
  const preparar = [];
  const executar = consultas({
    prepararRegraDeSubstituicao: async () => preparar.push('preparar'),
    lerRegraDeSubstituicao: async () => regra,
    salvarRegraDeSubstituicao: async (_db, id, valor) => { assert.equal(id, 13); regra = valor; },
  }, 'regra');
  const client = { query: async () => ({}), release() {} };
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class { connect() { return client; } }, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes, isSuperAdmin: true }),
    bloquearRegrasDoResponsavel: async () => {},
    executarRegraPessoal: executar,
    salvarInteracao: async () => ({ id: 'conversa-regras' }),
    provedoresConfigurados: () => assert.fail('Cadastro e ajuda de regras são processados pelo servidor.'),
  });
  const enviar = async mensagem => {
    const resposta = await route.POST(new Request('https://teste.example/api/admin/assistente', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mensagem }),
    }));
    const eventos = (await resposta.text()).trim().split('\n').map(linha => JSON.parse(linha));
    return eventos[0].trecho;
  };
  assert.match(await enviar('Insira na regra de subsitituições, publicadores que mais tem feito partes nos ultimos 3 meses'), /Salvei a regra.*últimos 3 meses/s);
  assert.deepEqual(preparar, ['preparar']);
  assert.deepEqual({ ...regra }, { exclusiva: true, ids: [5], mesesRecentes: 3 });
  const ajuda = await enviar('como eu insiro minhas regras?');
  assert.match(ajuda, /Digite a regra aqui no chat.*Priorize nas substituições quem mais fez partes nos últimos 3 meses/s);
  assert.doesNotMatch(ajuda, /Clique|Adicionar Regra|formulário/i);
  assert.match(await enviar('Priorize nas substituições quem mais fez partes nos últimos 99 meses'), /1 a 12 meses/);
  assert.equal(regra.mesesRecentes, 3);
  await enviar('Remova a prioridade por histórico nas substituições');
  assert.deepEqual({ ...regra }, { exclusiva: true, ids: [5], mesesRecentes: null });
});

test('o chat recusa cadastro e horas sem consultar dados, inclusive em perguntas de acompanhamento', async () => {
  let chamadasAoProvedor = 0;
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class { query() { assert.fail('A consulta negada acessou o banco.'); } },
    Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao,
    getUserIdFromRequest: () => 13,
    getUserAccess: async () => ({ permissions: basico }),
    lerContexto: async () => ({ mensagens: [{ role: 'user', content: 'Quantas horas Ana fez?' }] }),
    salvarInteracao: async () => ({ id: 'nova-conversa' }),
    executarConsultaAssistente: consultas(),
    provedoresConfigurados: () => [{ id: 'teste' }],
    criarStreamTextoProvedor: () => {
      chamadasAoProvedor++;
      return texto('{"acao":"cartao-publicador"}');
    },
  });
  const enviar = async (mensagem, conversaId) => {
    const response = await route.POST(new Request('https://teste.example/api/admin/assistente', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mensagem, conversaId }),
    }));
    return (await response.text()).trim().split('\n').map(linha => JSON.parse(linha));
  };
  for (const mensagem of ['Qual é o telefone da Ana?', 'Quantas horas Ana fez em dezembro?', 'O que consta no cartão do publicador?']) {
    assert.equal((await enviar(mensagem))[0].trecho, politica.consultaNaoPermitida);
  }
  assert.equal(chamadasAoProvedor, 0);
  assert.equal((await enviar('E o Marcos?', '00000000-0000-4000-8000-000000000001'))[0].trecho, politica.consultaNaoPermitida);
  assert.equal(chamadasAoProvedor, 1);
  assert.equal(planejamento.pedidoDeDadosDoPublicador('Quais são as designações da publicadora Ana?'), null);
  assert.equal(planejamento.pedidoDeDadosDoPublicador('O que é o S-21?'), null);
});

test('o chat lista anciãos e servos do cadastro sem perder a confirmação de regra', async () => {
  const conversaId = '00000000-0000-4000-8000-000000000001';
  const pendente = { operacao: 'conversar-regra', etapa: 'texto', area: 'vida_ministerio' };
  let acesso = controle.normalizePermissions({ pages: { assistente: true, designacoes: true } });
  let salvo;
  let consultasAoBanco = 0;
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql, parametros) {
        consultasAoBanco++;
        assert.match(sql, /FROM publicadores/);
        assert.match(sql, /g\.ativo = TRUE/);
        assert.deepEqual(Array.from(parametros, grupo => Array.from(grupo)), [['anciao', 'servo_ministerial'], []]);
        return { rows: [
          { nome_completo: 'Nilo Exemplo', privilegios: ['anciao'], designacoes: [] },
          { nome_completo: 'Davi Exemplo', privilegios: ['servo_ministerial'], designacoes: [] },
        ] };
      }
    },
    Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...personalizacao,
    conversarSobreRegra,
    getUserIdFromRequest: () => 13,
    getUserAccess: async () => ({ permissions: acesso }),
    lerContexto: async () => ({ mensagens: [{ role: 'assistant', content: politica.codificarResposta('Qual regra?', 'conversar-regra', pendente) }] }),
    salvarInteracao: async (_pool, _usuario, _id, _versao, _pergunta, resposta) => {
      salvo = resposta;
      return { id: conversaId };
    },
    executarConsultaAssistente: consultas(),
    provedoresConfigurados: () => assert.fail('Essa lista deve vir do cadastro.'),
  });
  const enviar = async () => {
    const res = await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
      body: JSON.stringify({ conversaId, mensagem: 'quem sao os anciaos e servos?' }),
    }));
    return JSON.parse((await res.text()).split('\n')[0]).trecho;
  };
  assert.match(await enviar(), /Anciãos \(1\)\n\n- Nilo Exemplo\n\n### Servos ministeriais \(1\)\n\n- Davi Exemplo/);
  assert.deepEqual(politica.confirmacaoRegraPendente({ role: 'assistant', content: salvo }), pendente);
  assert.match(politica.textoDaResposta(salvo, basico), /Resultado oculto/);
  acesso = basico;
  assert.equal(await enviar(), politica.consultaNaoPermitida);
  assert.equal(consultasAoBanco, 1);
  assert.equal(planejamento.pedidoDeDadosDoPublicador('Quem são os anciãos escalados para domingo?'), null);
});

test('a consulta de partes pede desambiguação e filtra por período e nome com acentos', async () => {
  const pessoas = [{ id: 4, nome_completo: 'João Lima' }, { id: 7, nome_completo: 'João Santos' }];
  const origem = [];
  const consultar = consultas({ getActiveAssignments: async (_client, opcoes) => {
    origem.push(opcoes);
    return [{ data_reuniao: '2030-01-10', nome_parte: 'Leitura da Bíblia', categoria: 'Vida e Ministério', nome_completo: 'João Lima' }];
  } });
  const db = { query: async (_sql, params) => {
    assert.equal(params[0][0], '%joao%');
    return { rows: pessoas };
  } };
  const ambigua = await consultar(db, permissoes, { acao: 'designacoes', pessoa: 'João' }, hoje);
  assert.match(ambigua.texto, /João Lima[\s\S]+João Santos/);
  assert.equal(origem.length, 0);
  const resultado = await consultar(db, permissoes, { acao: 'designacoes', pessoa: 'João Lima', inicio: '2030-01-10' }, hoje);
  assert.match(resultado.texto, /Leitura da Bíblia/);
  assert.match(resultado.texto, /highlight=4/);
  assert.equal(origem[0].publisherId, 4);
  assert.equal(origem[0].until, '2030-01-10');
  const porParte = await consultar(db, permissoes, { acao: 'designacoes', parte: 'leitura da biblia', inicio: '2030-01-10' }, hoje);
  assert.match(porParte.texto, /João Lima/);
});

test('a consulta prefere o apelido exato e pede o sobrenome para apelidos repetidos', async () => {
  const chamada = { id: 4, nome_completo: 'José Lima', nome_chamado: 'Zé' };
  const outro = { id: 7, nome_completo: 'Zé Santos', nome_chamado: 'Santos' };
  const origem = [];
  const consultar = consultas({ getActiveAssignments: async (_client, opcoes) => {
    origem.push(opcoes);
    return [{ data_reuniao: '2030-01-10', nome_parte: 'Leitura da Bíblia', categoria: 'Vida e Ministério', ...chamada }];
  } });
  const consulta = { acao: 'designacoes', pessoa: 'ze' };
  const db = { query: async () => ({ rows: [outro, chamada] }) };
  const resultado = await consultar(db, permissoes, consulta, hoje);
  assert.match(resultado.texto, /Designações de Zé\n/);
  assert.doesNotMatch(resultado.texto, /José Lima|Zé Santos/);
  assert.equal(origem[0].publisherId, 4);
  const duplicado = { ...outro, nome_chamado: 'Zé' };
  const ambigua = await consultar({ query: async () => ({ rows: [chamada, duplicado] }) }, permissoes, consulta, hoje);
  assert.match(ambigua.texto, /Acrescente o sobrenome ao apelido/);
  assert.match(ambigua.texto, /Zé \(José Lima\)/);
  assert.equal(origem.length, 1);
});

test('confirmações mostram o filtro solicitado sem criar registros', async () => {
  const dados = [
    { data_reuniao: hoje, nome_completo: 'Pessoa Pendente', nome_chamado: 'Pepa', nome_parte: 'Leitura', resposta: 'sem_resposta' },
    { data_reuniao: hoje, nome_completo: 'Pessoa Confirmada', nome_parte: 'Microfone', resposta: 'sim' },
  ];
  const consultar = consultas({
    getActiveAssignments: async () => dados,
    withAssignmentResponses: async (_client, agenda, opcoes) => {
      assert.equal(opcoes.initialize, false);
      return agenda;
    },
  });
  const resultado = await consultar({}, permissoes, { acao: 'confirmacoes', estado: 'pendentes' }, hoje);
  assert.match(resultado.texto, /Pepa/);
  assert.doesNotMatch(resultado.texto, /Pessoa Confirmada|Pessoa Pendente/);
  assert.match(resultado.texto, /1 sem resposta/);
});

const pedidoDaImagem = 'Simule para mim as designações da próxima semana vida e ministério. Quem você colocaria para fazer as partes?';
const pedidoMensalDaImagem = 'faça a lista dos meses de janeiro a fevereiro do privilegios mecanicos';

test('o pedido para trocar publicadores abre o editor de março no chat', async () => {
  const pergunta = 'abra a tabela de privilegios mecanicos de março de 2027. quero fazer umas trocas de publicadores';
  assert.deepEqual(planejamento.pedidoParaEditarPrivilegios(pergunta, '2026-12-15'), { inicio: '2027-03-01', fim: '2027-03-31' });
  assert.deepEqual(planejamento.pedidoParaEditarPrivilegios('Abra o modal de privilégios mecânicos de 04/03/2027', '2026-12-15'),
    { inicio: '2027-03-04', fim: '2027-03-04' });
  assert.equal(planejamento.pedidoParaEditarPrivilegios(pedidoMensalDaImagem, '2026-12-15'), null);

  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, ...datas,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    todayInBrazil: () => '2026-12-15',
    provedoresConfigurados: () => assert.fail('O pedido de edição é resolvido pelo servidor.'),
    executarConsultaAssistente: () => assert.fail('Abrir o editor não gera uma prévia de sugestões.'),
    salvarInteracao: async () => ({ id: 'conversa-ficticia' }),
  });
  const response = await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST', body: JSON.stringify({ mensagem: pergunta }) }));
  const eventos = (await response.text()).trim().split('\n').map(linha => JSON.parse(linha));
  assert.deepEqual(eventos.at(-1).edicaoPrivilegios, { inicio: '2027-03-01', fim: '2027-03-31' });
});

test('o editor carrega as designações salvas das reuniões ativas do período pedido', async () => {
  class Pool {
    async query(sql, params) {
      if (sql.includes('FROM reunioes_registro')) {
        assert.equal(params.join(','), '2027-03-01,2027-03-31');
        return { rows: [{ id: 1, data: '2027-03-04' }, { id: 2, data: '2027-03-11', cancelada: true }] };
      }
      if (sql.includes('FROM privilegios_tipos')) return { rows: [{ id: 3, nome: 'Volante' }] };
      assert.match(sql, /FROM reunioes_privilegios/);
      assert.equal(params[0].join(','), '1');
      return { rows: [{ reuniao_id: 1, privilegio_tipo_id: 3, publicador_id: 12 }] };
    }
  }
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool, ...politica, ...calendario,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    getCalendarContext: async () => ({}), withCalendarState: reuniao => ({ ...reuniao, cancelado: Boolean(reuniao.cancelada) }),
    listarPublicadoresMecanicos: async () => [{ id: 12, nome_chamado: 'Tiago Medeiros' }],
  });
  const response = await route.GET({ nextUrl: new URL('https://teste.example/api/admin/assistente?editarPrivilegios=1&inicio=2027-03-01&fim=2027-03-31') });
  assert.equal(response.status, 200);
  assert.equal(response.body.reunioes.length, 1);
  assert.deepEqual(response.body.atribuicoes[0], { reuniao_id: 1, privilegio_tipo_id: 3, publicador_id: 12 });
});

test('o pedido mensal escolhe o próximo janeiro e inclui fevereiro inteiro', async () => {
  assert.deepEqual(planejamento.pedidoMensalDePrivilegios(pedidoMensalDaImagem, '2026-12-10'),
    { acao: 'privilegios', inicio: '2027-01-01', fim: '2027-02-28' });
  assert.deepEqual(planejamento.pedidoMensalDePrivilegios('Monte os privilégios mecânicos de dezembro a fevereiro de 2027', '2026-12-10'),
    { acao: 'privilegios', inicio: '2026-12-01', fim: '2027-02-28' });
  assert.deepEqual(planejamento.pedidoMensalDePrivilegios('Monte os privilégios mecânicos de 2028', '2026-12-10'),
    { acao: 'privilegios', inicio: '2028-01-01', fim: '2028-12-31' });
  assert.deepEqual(planejamento.pedidoMensalDePrivilegios('Monte os privilégios mecânicos do próximo mês', '2026-12-10'),
    { acao: 'privilegios', inicio: '2027-01-01', fim: '2027-01-31' });
  assert.equal(planejamento.pedidoMensalDePrivilegios('Privilégios mecânicos para 19/02/2027', '2026-12-10'), null);

  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, NextResponse: Response,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    todayInBrazil: () => '2026-12-10',
    provedoresConfigurados: () => assert.fail('O intervalo mensal é resolvido pelo servidor.'),
    executarConsultaAssistente: async (_db, _permissions, plano) => {
      assert.equal(plano.acao, 'privilegios');
      assert.equal(plano.fim, '2027-02-28');
      return { acao: plano.acao, texto: '### Prévia de janeiro a fevereiro' };
    },
    salvarInteracao: async () => ({ id: 'conversa-ficticia' }),
  });
  const post = await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ mensagem: pedidoMensalDaImagem }) }));
  assert.match(await post.text(), /janeiro a fevereiro/);
});

test('a consulta anual de privilégios por nome retorna só as designações registradas da pessoa', async () => {
  const pergunta = 'me mostre todos os privilégios mecânicos de Paulo Quintas do ano de 2027';
  const plano = { acao: 'privilegios', pessoa: 'Paulo Quintas', inicio: '2027-01-01', fim: '2027-12-31' };
  assert.deepEqual(planejamento.pedidoMensalDePrivilegios(pergunta, '2028-01-01'), plano);
  assert.deepEqual(planejamento.pedidoMensalDePrivilegios('Privilégios mecânicos em 2027 de Paulo Quintas', '2028-01-01'), plano);
  const consultar = consultas({ withCalendarState: reuniao => ({ ...reuniao, cancelado: Boolean(reuniao.cancelada) }) });
  class Pool {
    async query(sql, params) {
      if (sql.includes('WITH nomes')) {
        assert.equal(params[1], 'paulo quintas');
        return { rows: [{ id: 17, nome_chamado: 'Paulo Quintas', nome_completo: 'Paulo de Teste Quintas' }] };
      }
      assert.match(sql, /WHERE rp\.publicador_id = \$1 AND r\.data BETWEEN/);
      assert.equal(params.join(','), '17,2027-01-01,2027-12-31');
      return { rows: [
        { data: '2027-01-03', privilegio: 'Volante' },
        { data: '2027-01-10', privilegio: 'Indicador Interno', cancelada: true },
      ] };
    }
  }
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    todayInBrazil: () => '2028-01-01',
    provedoresConfigurados: () => assert.fail('A consulta por nome e ano é resolvida pelo servidor.'),
    executarConsultaAssistente: consultar,
    salvarInteracao: async () => ({ id: 'conversa-ficticia' }),
  });
  const post = await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ mensagem: pergunta }) }));
  const eventos = (await post.text()).trim().split('\n').map(linha => JSON.parse(linha));
  assert.match(eventos[0].trecho, /Privilégios Mecânicos de Paulo Quintas/);
  assert.match(eventos[0].trecho, /03\/01\/2027 \| Volante/);
  assert.doesNotMatch(eventos[0].trecho, /Indicador Interno|Prévia/);
  assert.equal(eventos[1].previa, undefined);
});

test('trocar de publicador preserva o ano explícito da conversa, mesmo após uma resposta antiga no ano errado', async () => {
  const hoje = '2026-12-15';
  const id = '10000000-0000-0000-0000-000000000017';
  const user = content => ({ role: 'user', content });
  const assistant = (nome, ano) => ({ role: 'assistant', content: politica.codificarResposta(
    `### Privilégios Mecânicos de ${nome}\n\n01/01/${ano} a 31/12/${ano}\n\n| Data | Privilégio |`, 'privilegios',
  ) });
  const mensagens = [
    user('Mostre os privilégios mecânicos de Paulo Quintas do ano de 2027'), assistant('Paulo Quintas', 2027),
    user('me mostre agora luiz filipe'), assistant('Luiz Filipe', 2027),
    user('agora de tiago medeiros'), assistant('Tiago Medeiros', 2026),
  ];
  const esperado = { acao: 'privilegios', pessoa: 'Tiago Medeiros', inicio: '2027-01-01', fim: '2027-12-31' };
  assert.deepEqual(planejamento.pedidoDePrivilegiosEmContexto('agora de Tiago Medeiros', hoje, mensagens), esperado);
  assert.deepEqual(planejamento.pedidoDePrivilegiosEmContexto('agora de Tiago Medeiros em 2026', hoje, mensagens),
    { ...esperado, inicio: '2026-01-01', fim: '2026-12-31' });
  assert.equal(planejamento.pedidoDePrivilegiosEmContexto('agora de Tiago Medeiros', hoje, []), null);
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    todayInBrazil: () => hoje,
    lerContexto: async () => ({ versao: 3, mensagens }),
    provedoresConfigurados: () => assert.fail('O servidor precisa preservar o período da conversa.'),
    executarConsultaAssistente: async (_db, _permissoes, plano) => {
      assert.deepEqual(plano, esperado);
      return { acao: 'privilegios', texto: 'Resultado para Tiago', periodoPrivilegios: { inicio: plano.inicio, fim: plano.fim } };
    },
    salvarInteracao: async (_db, _usuario, _id, _versao, _pergunta, resposta) => {
      assert.deepEqual(politica.periodoDaConsultaDePrivilegios({ role: 'assistant', content: resposta }),
        { inicio: '2027-01-01', fim: '2027-12-31', salvo: true });
      return { id };
    },
  });
  const resposta = await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ conversaId: id, mensagem: 'agora de Tiago Medeiros' }) }));
  assert.match(await resposta.text(), /Resultado para Tiago/);
});

test('a consulta individual sem período começa no dia atual', async () => {
  const consultar = consultas();
  const db = { query: async (sql, params) => {
    if (sql.includes('WITH nomes')) return { rows: [{ id: 17, nome_chamado: 'Tiago Medeiros' }] };
    assert.equal(params.join(','), '17,2026-12-15,2026-12-28');
    return { rows: [] };
  } };
  const resultado = await consultar(db, permissoes, { acao: 'privilegios', pessoa: 'Tiago Medeiros' }, '2026-12-15');
  assert.equal(resultado.periodoPrivilegios.inicio, '2026-12-15');
});

test('a prévia mensal percorre todas as semanas, respeita exclusões e usa as sugestões no rodízio', async () => {
  const meetings = ['2027-01-03', '2027-01-10', '2027-02-14', '2027-02-21'].map((data, i) => ({ id: i + 1, data, tipo: 'Fim de Semana' }));
  const pessoas = ['Abel', 'Beto', 'Caio'].map((nome_completo, i) => ({ id: i + 1, nome_completo, sexo: 'Masculino', data_batismo: '2000-01-01' }));
  pessoas.push({ id: 4, nome_completo: 'Dora', sexo: 'Feminino', data_batismo: '2000-01-01' });
  pessoas.push({ id: 5, nome_completo: 'Eli', sexo: 'Masculino' });
  const consultar = consultas({ listarExclusoes: async () => [{ id: 1 }] });
  const db = { query: async (sql, params) => {
    if (sql.includes('FROM reunioes_registro')) {
      assert.equal(params.join(','), '2027-01-01,2027-02-28');
      return { rows: meetings };
    }
    if (sql.includes('FROM privilegios_tipos')) return { rows: [{ id: 1, nome: 'Volante', ativo: true, ordem: 1 }] };
    if (sql.includes('FROM publicadores p')) return { rows: pessoas };
    return { rows: [{ reuniao_id: 4, tipo_id: 1, publicador_id: 1, nome_completo: 'Abel' }] };
  } };
  const resultado = await consultar(db, permissoes, { acao: 'privilegios', inicio: '2027-01-01', fim: '2027-02-28' }, '2026-12-10', { responsavelId: 7 });
  assert.match(resultado.texto, /janeiro de 2027/);
  assert.match(resultado.texto, /fevereiro de 2027/);
  assert.match(resultado.texto, /21\/02\/2027 \| Volante \| Abel \| Já na escala/);
  assert.equal(resultado.previa.fim, '2027-02-28');
  assert.deepEqual(Array.from(resultado.previa.vagas, vaga => vaga.publicadorId), [2, 3, 2, 1]);
  assert.deepEqual(Array.from(resultado.edicao.publicadores, pessoa => pessoa.nome), ['Abel', 'Beto', 'Caio', 'Eli']);
  assert.ok(resultado.edicao.publicadores.every(pessoa => pessoa.sexo === 'Masculino'));
  assert.equal(resultado.edicao.publicadores[0].excluido, true);
  assert.deepEqual(Array.from(resultado.edicao.elegiveis[1]), [2, 3]);
});

test('a prévia explica a falta de reunião no dia 10/01 por evento e mantém as outras semanas', async () => {
  const consultar = consultas({
    getCalendarContext: async () => ({
      configs: new Map([['2027', { dia_meio_semana: 'Quinta-feira', dia_fim_semana: 'Domingo' }]]),
      events: [{ data: '2027-01-09', tipo: 'Assembleia', nome: 'Assembleia de Circuito' }],
    }),
    withCalendarState: (reuniao, contexto) => ({ ...reuniao, ...calendario.meetingCancellation(reuniao, contexto.events) }),
  });
  const db = { query: async (sql, params) => {
    if (sql.includes('FROM reunioes_registro')) return { rows: [
      { id: 1, data: '2027-01-10', tipo: 'Fim de Semana' }, { id: 2, data: '2027-01-17', tipo: 'Fim de Semana' },
    ] };
    if (sql.includes('FROM privilegios_tipos')) return { rows: [{ id: 1, nome: 'Volante', ativo: true, ordem: 1 }] };
    if (sql.includes('FROM publicadores p')) return { rows: [{ id: 3, nome_completo: 'Abel', sexo: 'Masculino', data_batismo: '2000-01-01' }] };
    assert.deepEqual(Array.from(params[0]), [2]);
    return { rows: [] };
  } };
  const resultado = await consultar(db, permissoes, { acao: 'privilegios', inicio: '2027-01-01', fim: '2027-01-31' }, '2026-12-10');
  assert.match(resultado.texto, /10\/01\/2027 · Sem reunião.*Assembleia de Circuito/);
  assert.doesNotMatch(resultado.texto, /^\| 10\/01\/2027/m);
  assert.ok(resultado.previa.cancelamentos.some(item => item.data === '2027-01-07'));
  assert.ok(resultado.previa.vagas.every(vaga => vaga.data === '2027-01-17'));
});

test('o pedido de Vida e Ministério da imagem resolve a próxima semana de segunda a domingo', async () => {
  const pedido = planejamento.pedidoDeVidaMinisterio(pedidoDaImagem, '2026-12-10');
  assert.equal(pedido.simulacao, true);
  assert.equal(pedido.inicio, '2026-12-14');
  assert.equal(pedido.fim, '2026-12-20');
  const eventos = await coletar(planejamento.aplicarPedidoDeVidaMinisterio(texto({ plano: { acao: 'designacoes', inicio: '2026-12-12' } }), pedido));
  assert.equal(eventos[0].plano.acao, 'vida_ministerio');
  assert.equal(eventos[0].plano.inicio, '2026-12-14');
});

test('a API atende o pedido da imagem pela simulação específica sem chamar o provedor', async () => {
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao, NextResponse: Response,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    todayInBrazil: () => '2026-12-10',
    provedoresConfigurados: () => assert.fail('O pedido é resolvido pelo servidor.'),
    executarConsultaAssistente: async (_db, _permissions, plano) => {
      assert.equal(plano.acao, 'vida_ministerio');
      assert.equal(plano.inicio, '2026-12-14');
      return { acao: plano.acao, texto: '### Simulação de Vida e Ministério' };
    },
    salvarInteracao: async () => ({ id: 'conversa-ficticia' }),
  });
  const post = await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ mensagem: pedidoDaImagem }) }));
  assert.equal(post.status, 200);
  assert.match(await post.text(), /Simulação de Vida e Ministério/);
});

test('consulta de Vida e Ministério exclui limpeza e usa o intervalo pedido', async () => {
  const consultar = consultas({ getActiveAssignments: async () => [
    { origem: 'limpeza_semanal', nome_parte: 'Limpeza Geral', data_reuniao: hoje },
    { origem: 'vida_ministerio', nome_parte: 'Leitura da Bíblia', data_reuniao: hoje },
  ] });
  const resultado = await consultar({}, permissoes, { acao: 'designacoes', categoria: 'vida_ministerio', inicio: hoje }, hoje);
  assert.match(resultado.texto, /Leitura da Bíblia/);
  assert.doesNotMatch(resultado.texto, /Limpeza/);
});

test('simulação usa o programa real, preserva atribuições e respeita exclusões', async () => {
  const schedule = { treasures: [{ title: 'Leitura da Bíblia' }], ministry: [{ title: 'Iniciando conversas' }] };
  const consultar = consultas({ listarExclusoes: async () => [{ id: 2 }] });
  const db = { async query(sql, params) {
    if (sql.includes('FROM reunioes_registro r')) {
      assert.equal(params.join(','), '2026-12-14,2026-12-20');
      return { rows: [{ id: 1, data: '2026-12-16', tipo: 'Meio de Semana', dados_json: schedule }] };
    }
    if (sql.includes('FROM designacoes_reuniao')) return { rows: [
      { id: 13, data_reuniao: '2026-12-16', nome_parte: 'Presidente', nome_completo: 'João Lima', nome_chamado: 'João' },
    ] };
    if (sql.includes('FROM publicadores p')) return { rows: [
      { id: 2, nome_completo: 'Ana Lima', nome_chamado: 'Ana', sexo: 'Feminino' },
      { id: 3, nome_completo: 'Bia Lima', nome_chamado: 'Bia', sexo: 'Feminino' },
    ] };
    assert.fail('Consulta inesperada');
  } };
  const resultado = await consultar(db, permissoes, { acao: 'vida_ministerio', inicio: '2026-12-14' }, '2026-12-10', { responsavelId: 7 });
  assert.match(resultado.texto, /Presidente \| João \| Já na escala/);
  assert.match(resultado.texto, /Estudante \| Bia \| Sugestão/);
  assert.match(resultado.texto, /Ajudante \| — \| Sem candidato/);
  assert.doesNotMatch(resultado.texto, /Limpeza|Ana/);
});

test('prévia preserva a escala, ignora reunião cancelada e recomenda substituto elegível', async () => {
  const consultasSql = [];
  const publicadores = [
    { id: 9, nome_completo: 'Publicador Atual', sexo: 'Masculino', data_batismo: '2000-01-01' },
    { id: 7, nome_completo: 'Candidato Livre', nome_chamado: 'Léo', sexo: 'Masculino', data_batismo: '2000-01-01' },
    { id: 8, nome_completo: 'Candidato Ocupado', sexo: 'Masculino', data_batismo: '2000-01-01' },
    { id: 6, nome_completo: 'Candidato Inelegível', sexo: 'Masculino' },
  ];
  const consultar = consultas({
    getCalendarContext: async () => ({ cancelamentos: { 2: { cancelado: true } } }),
    getPublisherAssignments: async (_client, { origem }) => {
      assert.equal(origem, 'privilegios_mecanicos');
      return [
        { publicador_id: 8, data_reuniao: '2030-01-09', origem: 'privilegios_mecanicos' },
        { publicador_id: 7, data_reuniao: '2030-01-09', origem: 'vida_ministerio' },
        { publicador_id: 7, data_reuniao: '2030-01-09', origem: 'limpeza_semanal' },
      ];
    },
    listarExclusoes: async (_db, responsavelId) => responsavelId === 99 ? [{ id: 7 }, { id: 9 }] : [],
  });
  const db = { query: async (sql, params) => {
    consultasSql.push(sql.trim());
    if (sql.includes('FROM reunioes_registro')) return { rows: [{ id: 1, data: '2030-01-09', tipo: 'Meio de Semana' }, { id: 2, data: '2030-01-13', tipo: 'Fim de Semana' }] };
    if (sql.includes('FROM privilegios_tipos')) return { rows: [{ id: 1, nome: 'Microfone', ativo: true, ordem: 1 }, { id: 2, nome: 'Volante', ativo: true, ordem: 2 }] };
    if (sql.includes('FROM publicadores p')) return { rows: publicadores };
    assert.equal(params[0].join(','), '1');
    return { rows: [{ id: 51, reuniao_id: 1, tipo_id: 1, publicador_id: 9, nome_completo: 'Publicador Atual', nome_chamado: 'Paco' }] };
  } };
  const previa = await consultar(db, permissoes, { acao: 'privilegios', inicio: hoje }, hoje);
  assert.match(previa.texto, /Microfone \| Paco \| Já na escala/);
  assert.match(previa.texto, /Volante \| Léo \| Sugestão/);
  assert.deepEqual([...previa.edicao.ocupados[hoje]].sort(), ['8', '9']);
  assert.doesNotMatch(previa.texto, /^\| 13\/01\/2030/m);
  const troca = await consultar(db, permissoes, { acao: 'substitutos', privilegio: 'Microfone', pessoa: 'paco' }, hoje);
  assert.match(troca.texto, /Léo/);
  assert.doesNotMatch(troca.texto, /Candidato Livre|Candidato Ocupado|Candidato Inelegível|Publicador Atual/);
  const designacaoRecusada = { id: 'mecanico-51', reuniao_id: 1, publicador_id: 9 };
  const plano = { acao: 'substitutos', privilegio: 'Microfone', inicio: '2030-01-09', fim: '2030-01-09' };
  const recusa = await consultar(db, permissoes, plano, hoje, { designacaoRecusada });
  assert.match(recusa.texto, /Sugestão: \*\*Léo\*\*/);
  const recusaAntiga = await consultar(db, permissoes, plano, hoje, { designacaoRecusada: { ...designacaoRecusada, id: 'mecanico-99' } });
  assert.doesNotMatch(recusaAntiga.texto, /Léo/);
  const comRegra = await consultar(db, permissoes, { acao: 'privilegios', inicio: hoje }, hoje, { responsavelId: 99 });
  assert.match(comRegra.texto, /Microfone \| Paco \| Já na escala/);
  assert.match(comRegra.texto, /Volante \| — \| Sem candidato/);
  assert.equal(comRegra.previa, null);
  const outroResponsavel = await consultar(db, permissoes, { acao: 'privilegios', inicio: hoje }, hoje, { responsavelId: 98 });
  assert.match(outroResponsavel.texto, /Volante \| Léo \| Sugestão/);
  const trocaComRegra = await consultar(db, permissoes, { acao: 'substitutos', privilegio: 'Microfone' }, hoje, { responsavelId: 99 });
  assert.doesNotMatch(trocaComRegra.texto, /Léo/);
  assert.ok(consultasSql.every(sql => sql.startsWith('SELECT')));
});

test('a recusa mecânica só oferece exceção ao intervalo quando há candidato livre na semana e elegível', async () => {
  const regrasDaEscala = { intervalo: true, listas: { interno: { ids: ['1', '2', '3'] } }, exclusivos: {}, bloqueios: {} };
  const publicadores = [
    { id: 1, nome_completo: 'Publicador que recusou', sexo: 'Masculino', data_batismo: '2000-01-01' },
    { id: 2, nome_completo: 'Nilo Exemplo', sexo: 'Masculino', data_batismo: '2000-01-01' },
    { id: 3, nome_completo: 'Candidato Ocupado', sexo: 'Masculino', data_batismo: '2000-01-01' },
    { id: 4, nome_completo: 'Fora da Lista', sexo: 'Masculino', data_batismo: '2000-01-01' },
  ];
  const historico = [
    { reuniao_id: 9, publicador_id: 2, data_reuniao: '2027-01-24', origem: 'privilegios_mecanicos' },
    { reuniao_id: 10, publicador_id: 3, data_reuniao: '2027-01-27', origem: 'privilegios_mecanicos' },
  ];
  const consultar = consultas({ lerRegrasMecanicas: async () => regrasDaEscala, getPublisherAssignments: async () => historico });
  const db = { query: async sql => {
    if (sql.includes('FROM reunioes_registro')) return { rows: [{ id: 11, data: '2027-01-31', tipo: 'Fim de Semana' }] };
    if (sql.includes('FROM privilegios_tipos')) return { rows: [{ id: 2, nome: 'Indicador Interno', ativo: true }] };
    if (sql.includes('FROM publicadores p')) return { rows: publicadores };
    assert.match(sql, /FROM reunioes_privilegios/);
    return { rows: [{ id: 50, reuniao_id: 11, tipo_id: 2, publicador_id: 1 }] };
  } };
  const plano = { acao: 'substitutos', privilegio: 'Indicador Interno', inicio: '2027-01-31', fim: '2027-01-31' };
  const opcoes = { designacaoRecusada: { id: 'mecanico-50', reuniao_id: 11, publicador_id: 1 } };
  const recusa = await consultar(db, permissoes, plano, '2026-12-21', opcoes);
  assert.match(recusa.texto, /regra de não repetir em semanas consecutivas/);
  assert.match(recusa.texto, /Se você autorizar uma exceção para esta reunião, \*\*Nilo Exemplo\*\*/);
  assert.equal(recusa.substituicao.excecao, true);
  assert.equal(recusa.substituicao.publicadorId, 2);
  assert.doesNotMatch(recusa.texto, /Fora da Lista|Candidato Ocupado|Publicador que recusou/);
  assert.equal(regrasDaEscala.intervalo, true);
  const lista = await consultar(db, permissoes, plano, '2026-12-21', { ...opcoes, pedidoSubstituicao: { tipo: 'alternativas' } });
  const mensagem = { role: 'assistant', content: politica.codificarResposta(lista.texto, 'substitutos', undefined,
    undefined, { recusaId: 'recusa:50', alternativas: lista.alternativas }) };
  const pedidoSubstituicao = politica.pedidoDeSubstituicaoEmConversa([mensagem], 'nilo');
  const escolha = await consultar(db, permissoes, plano, '2026-12-21', { ...opcoes, pedidoSubstituicao });
  assert.match(escolha.texto, /\*\*Nilo Exemplo\*\* é o publicador escolhido/);
  assert.equal(escolha.substituicao.excecao, true);
  historico.push({ reuniao_id: 10, publicador_id: 2, data_reuniao: '2027-01-27', origem: 'privilegios_mecanicos' });
  const semAlternativa = await consultar(db, permissoes, plano, '2026-12-21', opcoes);
  assert.match(semAlternativa.texto, /Não encontrei candidatos/);
  assert.equal(semAlternativa.substituicao, undefined);
  assert.doesNotMatch(semAlternativa.texto, /Nilo|exceção/);
});

test('comandos de memória reconhecem instruções explícitas e aceitam apelido', async () => {
  assert.deepEqual(regras.interpretarRegraPessoal('Não considere o Zé para nenhuma designação.'), { operacao: 'excluir', pessoa: 'Zé' });
  assert.deepEqual(regras.interpretarRegraPessoal('Lembre-se de que nunca mais sugira Ana.'), { operacao: 'excluir', pessoa: 'Ana' });
  assert.deepEqual(regras.interpretarRegraPessoal('Volte a considerar a Ana.'), { operacao: 'liberar', pessoa: 'Ana' });
  assert.deepEqual(regras.interpretarRegraPessoal('Quais regras você aprendeu?'), { operacao: 'listar' });
  assert.equal(regras.interpretarRegraPessoal('Como funciona “não considere a Ana”?'), null);
  assert.equal(regras.interpretarRegraPessoal('Monte a escala agora.'), null);

  const candidato = { id: 7, nome_completo: 'Ana Lopes', nome_chamado: 'Aninha' };
  const writes = [];
  const executar = consultas({ alterarExclusao: async (_db, ...args) => { writes.push(args); return true; } }, 'regra');
  const db = { query: async () => ({ rows: [candidato] }) };
  const comando = regras.interpretarRegraPessoal('Não considere Aninha para nenhuma designação');
  assert.match((await executar(db, basico, 99, comando)).texto, /precisa da permissão/);
  assert.equal(writes.length, 0);
  assert.match((await executar(db, permissoes, 99, comando)).texto, /Aninha/);
  assert.deepEqual(writes, [[99, 7, 'excluir']]);
});

test('o chat esclarece e confirma regras de diferentes áreas sem exigir o comando padrão', () => {
  const perguntar = (texto, confirmacao) => conversarSobreRegra(texto, null, confirmacao);
  const area = perguntar('Preciso cadastrar uma regra: confira o salão depois da reunião');
  assert.match(area.texto, /Para qual área/);
  const limpeza = perguntar('Limpeza Semanal', area.confirmacao);
  assert.match(limpeza.texto, /Posso registrar essa alteração/);
  const corrigida = perguntar('Não é isso, confira o salão antes de encerrar a limpeza', limpeza.confirmacao);
  assert.match(corrigida.texto, /antes de encerrar/);
  assert.deepEqual(perguntar('Pode registrar', corrigida.confirmacao), {
    operacao: 'regras-setoriais', setor: 'limpeza_semanal', textos: ['confira o salão antes de encerrar a limpeza'], substituir: false,
  });

  const mecanicas = perguntar('Gostaria de adicionar uma regra para Privilégios Mecânicos');
  const instrucoes = perguntar('Evite escolher sempre as mesmas pessoas', mecanicas.confirmacao);
  assert.match(instrucoes.texto, /Como ela deve funcionar/);
  const regraDoLeitor = perguntar('Leitor (apenas aos domingos): Nilo Exemplo', instrucoes.confirmacao);
  assert.equal(perguntar('Sim', regraDoLeitor.confirmacao).operacao, 'regras-mecanicas');
  const campo = perguntar('Quero uma regra para Serviço de Campo: Sábado: 08:30');
  assert.deepEqual(perguntar('Isso mesmo', campo.confirmacao).textos, ['Sábado: 08:30']);
  const substituicoes = perguntar('Preciso acrescentar uma regra para substituições');
  const prioridade = perguntar('Priorize para substituições: Nilo Exemplo', substituicoes.confirmacao);
  assert.equal(perguntar('Sim, pode salvar', prioridade.confirmacao).modo, 'priorizar');
  assert.equal(perguntar('Quero saber quais regras valem para Serviço de Campo?'), null);
  for (const inicio of ['Use', 'Adicione', 'Insira']) {
    const pedido = perguntar(`${inicio} esta orientação no planejamento futuro`);
    assert.match(pedido.texto, /Você quer adicionar essa instrução/);
    assert.match(perguntar('Sim', pedido.confirmacao).texto, /Para qual área/);
    assert.match(perguntar('Não', pedido.confirmacao).texto, /Cancelei/);
  }
});

test('a memória funciona sem provedor e reverte o armazenamento se o histórico conflitar', async () => {
  const chamadas = [];
  let conflitou = false;
  const client = { query: async sql => { chamadas.push(sql); }, release() {} };
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class { connect() { return client; } }, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...regras, NextResponse: Response,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes, isSuperAdmin: true }),
    provedoresConfigurados: () => assert.fail('Não deve consultar provedores.'),
    executarRegraPessoal: async (_client, _acesso, responsavelId, comando) => {
      assert.equal(responsavelId, 13);
      assert.equal(comando.pessoa, 'Zé');
      return { texto: 'Regra salva.', acao: 'regras' };
    },
    salvarInteracao: async () => conflitou ? null : { id: 'conversa-ficticia' },
  });
  const executar = () => route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ mensagem: 'Não considere Zé para nenhuma designação' }) }));
  assert.match(await (await executar()).text(), /Regra salva/);
  assert.equal(chamadas.at(-1), 'COMMIT');
  conflitou = true;
  assert.match(await (await executar()).text(), /A conversa mudou/);
  assert.equal(chamadas.at(-1), 'ROLLBACK');
});

test('o pedido da imagem salva vários nomes e esclarece só os nomes ambíguos', async () => {
  const comando = regras.interpretarRegraPessoal('Coloque Wilams domingos, Charles e Jorge para não ser designado em nenhuma parte ou privilegio');
  assert.deepEqual(comando, { operacao: 'excluir', pessoa: 'Wilams domingos, Charles e Jorge' });
  assert.deepEqual(regras.interpretarRegraPessoal('Coloque em minhas regras, publicadores que não serão designados: Ana e Beto'),
    { operacao: 'excluir', pessoa: 'Ana e Beto' });
  const registros = [
    { id: 1, nome_completo: 'Wilams Domingos Abreu', nome_chamado: 'Wilams' },
    { id: 2, nome_completo: 'Charles Silva', nome_chamado: 'Charles' },
    { id: 3, nome_completo: 'Jorge Ferreira', nome_chamado: 'Jorge' },
    { id: 4, nome_completo: 'Jorge Almeida', nome_chamado: 'Jorge' },
    { id: 5, nome_completo: 'Maria Souza e Silva', nome_chamado: 'Mara' },
  ];
  const escritas = [];
  const executar = consultas({ alterarExclusao: async (_db, ...args) => { escritas.push(args); return true; } }, 'regra');
  const db = { query: async (_sql, [termos]) => ({ rows: registros.filter(item =>
    termos.every(termo => (item.nome_completo + ' ' + item.nome_chamado).toLowerCase().includes(termo.slice(1, -1)))) }) };
  const resultado = await executar(db, permissoes, 99, comando);
  assert.deepEqual(escritas, [[99, 1, 'excluir'], [99, 2, 'excluir']]);
  assert.match(resultado.texto, /Charles\*\* — regra salva/);
  assert.match(resultado.texto, /mais de um publicador/);
  const sobrenomeComE = regras.interpretarRegraPessoal('Não sugira Maria Souza e Silva');
  await executar(db, permissoes, 99, sobrenomeComE);
  assert.deepEqual(escritas.at(-1), [99, 5, 'excluir']);
});

test('o painel exibe as regras compartilhadas e só aceita super admin', async () => {
  let acesso = permissoes;
  let isSuperAdmin = true;
  let leituras = 0;
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, NextResponse: Response, ...politica,
    getUserIdFromRequest: () => 14, getUserAccess: async () => ({ permissions: acesso, isSuperAdmin }),
    listarExclusoes: async (_db, responsavelId) => {
      leituras++;
      assert.equal(responsavelId, 13);
      return [{ id: 3, nome_completo: 'Ana Lima', nome_chamado: 'Aninha' }];
    },
    lerRegrasMecanicas: async (_db, responsavelId) => {
      assert.equal(responsavelId, 13);
      return { textos: ['Leitor (apenas aos domingos): Beto'] };
    },
  });
  const request = { nextUrl: new URL('https://teste.example/api/admin/assistente?regras=1&responsavelId=999') };
  assert.deepEqual(await (await route.GET(request)).json(), {
    regras: [{ id: 3, nome: 'Aninha' }],
    mecanicas: ['Leitor (apenas aos domingos): Beto'],
    vidaMinisterio: [],
    setoriais: [],
    substituicoes: null,
  });
  isSuperAdmin = false;
  assert.equal((await route.GET(request)).status, 403);
  assert.equal(leituras, 1);
  isSuperAdmin = true;
  acesso = basico;
  assert.equal((await route.GET(request)).status, 403);
});

test('regras de setor salvas pelo super admin entram nas recomendações de outra conta', async () => {
  const registros = new Map();
  let respostaSalva;
  const executar = consultas({}, 'regra');
  class Pool {
    async connect() { return this; }
    release() {}
    async query(sql, params) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
      if (sql.includes('FROM acessos_app')) return { rows: [{ publicador_id: 13 }] };
      if (sql.includes('to_regclass')) return { rows: [{ tabela: true }] };
      if (sql.startsWith('SELECT setor')) {
        const [conta, setores] = params;
        return { rows: setores.filter(setor => registros.has(`${conta}:${setor}`))
          .map(setor => ({ setor, textos: registros.get(`${conta}:${setor}`) })) };
      }
      if (sql.startsWith('INSERT INTO assistente_regras_setoriais')) {
        const [conta, setor, textos] = params;
        registros.set(`${conta}:${setor}`, JSON.parse(textos));
        return { rows: [] };
      }
      assert.fail(`Consulta inesperada: ${sql}`);
    }
  }
  let acesso = permissoes;
  let usuario = 13;
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao,
    getUserIdFromRequest: () => usuario, getUserAccess: async () => ({ permissions: acesso, isSuperAdmin: usuario === 13 }),
    responsavelDasRegrasDoAssistente,
    executarRegraPessoal: executar,
    bloquearRegrasDoResponsavel: async (_db, id) => assert.equal(id, 13),
    salvarInteracao: async (_db, _conta, _id, _versao, _pergunta, resposta) => {
      respostaSalva = resposta;
      return { id: 'nova-conversa' };
    },
    instrucaoDasRegrasSetoriais: regrasSetoriais.instrucaoDasRegrasSetoriais,
    provedoresConfigurados: () => [{ id: 'teste' }],
    criarStreamTextoProvedor: ({ systemInstruction }) => {
      assert.match(systemInstruction, /Regras por setor:.*Materiais separados.*Confira o salão/su);
      assert.doesNotMatch(systemInstruction, /Convide por telefone|Priorize duplas/);
      return texto('{"acao":"responder"}\nSugestão de limpeza');
    },
  });
  const enviar = async mensagem => (await route.POST(new Request('https://teste.example/api/admin/assistente', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ mensagem }),
  }))).text();
  await enviar('Adicione uma regra para Discursos Públicos: Convide por telefone.');
  await enviar('Adicione uma regra para Limpeza Semanal: Materiais separados por sala.');
  await enviar('Adicione uma regra para Limpeza Semanal: Confira o salão.');
  await enviar('Adicione uma regra para Serviço de Campo: Priorize duplas.');
  assert.deepEqual(registros.get('13:limpeza_semanal'), ['Materiais separados por sala.', 'Confira o salão.']);
  assert.equal(registros.size, 3);
  usuario = 14;
  assert.match(await enviar('Como você recomenda organizar a limpeza semanal?'), /Sugestão de limpeza/);
  assert.equal(politica.textoDaResposta(respostaSalva, acesso), 'Sugestão de limpeza');
  assert.match(politica.textoDaResposta(respostaSalva, basico), /Resultado oculto/);

  acesso = controle.normalizePermissions({ pages: { assistente: true }, actions: { limpeza_semanal_editar: true } });
  assert.match(await enviar('Adicione uma regra para Limpeza Semanal: Regra sem permissão.'), /Só o super admin/);
  assert.deepEqual(registros.get('13:limpeza_semanal'), ['Materiais separados por sala.', 'Confira o salão.']);
  assert.deepEqual(registros.get('13:discursos_publicos'), ['Convide por telefone.']);
  assert.deepEqual(await regrasSetoriais.instrucaoDasRegrasSetoriais(new Pool(), 13, acesso, 'Como organizar discursos públicos?', []),
    { acoes: [], instrucao: '' });
});

test('adicionar regras mecânicas preserva a lista anterior e suas condições', async () => {
  const primeiro = regrasMecanicas.interpretarRegrasMecanicas('Insira as regras de Privilégios Mecânicos:\nNão repita publicadores em semanas seguidas\nVolantes: João');
  const segundo = regrasMecanicas.interpretarRegrasMecanicas('Adicione uma regra para Privilégios Mecânicos: Volantes: Pedro');
  assert.ok(primeiro.linhas.every(linha => linha.regra));
  assert.ok(segundo.linhas.every(linha => linha.regra));
  const resolverId = nome => ({ João: 1, Pedro: 2 })[nome];
  const anterior = regrasMecanicas.compilarRegrasMecanicas(primeiro.linhas, resolverId);
  const atual = regrasMecanicas.compilarRegrasMecanicas(segundo.linhas, resolverId, anterior);
  assert.equal(atual.intervalo, true);
  assert.deepEqual(atual.listas.volante.ids, ['1', '2']);
  assert.deepEqual(anterior.listas.volante.ids, ['1']);
  assert.equal(atual.textos.length, 3);
  assert.equal(regrasMecanicas.interpretarRegrasMecanicas('Substitua as regras de Privilégios Mecânicos: Volantes: Pedro').substituir, true);
});

test('o chat salva o bloco de regras mecânicas sem provedor e pede esclarecimento antes de gravar nomes ambíguos', async () => {
  const pessoas = ['Alfredo Lima', 'Fábio Mendes', 'Fábio Moreira', 'Gil Mendes', 'Raul Silva', 'Téo Souza']
    .map((nome_completo, indice) => ({ nome_completo, id: indice + 1, sexo: 'Masculino' }));
  const escritas = [];
  const mensagens = [];
  const conversaId = '5488a0a2-cda1-4872-aebb-1096a20a2410';
  const executar = consultas({ salvarRegrasMecanicas: async (_db, id, politicaSalva) => escritas.push({ id, politicaSalva }) }, 'regra');
  const client = { query: async () => ({ rows: pessoas }), release() {} };
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class { connect() { return client; } }, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...regras, NextResponse: Response,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes, isSuperAdmin: true }),
    executarRegraPessoal: executar, provedoresConfigurados: () => assert.fail('O bloco deve ser interpretado no servidor.'),
    lerContexto: async () => ({ versao: mensagens.length, mensagens }),
    salvarInteracao: async (_db, _id, _conversa, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id: conversaId };
    },
  });
  const mensagem = `insira essa regras para privilegio mecanicos:

- Não repita o nome de nenhum irmão na mesma semana nem em duas semanas seguidas, mesmo que em privilégios diferentes.
- O irmão "Raul" e "Téo S." deve atuar EXCLUSIVAMENTE como "Ind. Interno" (não colocar em nenhum outro privilégio).
- O irmão "Alfredo" NÃO pode ser escalado como "Volante" (apenas nos demais privilégios em que está listado).
- Não incluir "Gil" na escala para nenhum privilégio.
- Não incluir "Fábio M." na escala para nenhum privilégio, exceto Ancião de Apoio.
- Leitor (apenas aos domingos): Alfredo
- Ancião de Apoio (seguir rodízio sequencial) exclusivos apenas nesse privilégio: Fábio M., Fábio Moreira
- Indicadores(EXT e INT): Raul, Alfredo, Téo S., Raul
- Volantes: Alfredo, Raul, Téo S.`;
  const enviar = async pergunta => (await route.POST(new Request('https://teste.example/api/admin/assistente', {
    method: 'POST', body: JSON.stringify({ mensagem: pergunta, conversaId }),
  }))).text();
  assert.match(await enviar(mensagem), /Fábio Mendes, Fábio Moreira/);
  assert.equal(escritas.length, 0);
  assert.match(await enviar(mensagem.replaceAll('Fábio M.', 'Fábio Mendes') + '\n- Regra não reconhecida'), /Reformule estas linhas/);
  assert.equal(escritas.length, 0);
  assert.match(await enviar(mensagem.replaceAll('Fábio M.', 'Fábio Mendes')), /Salvei 9 regras/);
  assert.equal(escritas[0].id, 13);
  const guardada = escritas[0].politicaSalva;
  assert.equal(guardada.intervalo, true);
  assert.deepEqual(guardada.listas.interno.ids, ['5', '1', '6']);
  assert.deepEqual(guardada.listas.apoio, { ids: ['2', '3'], domingo: false, sequencial: true });
  assert.equal(guardada.listas.leitor.domingo, true);
  assert.deepEqual(guardada.exclusivos, { 2: ['apoio'], 3: ['apoio'], 5: ['interno'], 6: ['interno'] });
  assert.deepEqual(guardada.bloqueios, { 1: ['volante'], 4: ['*'] });

  const blocoColado = mensagem.split(/\r?\n/u).slice(1).map(linha => linha.replace(/^- /u, '')).filter(Boolean)
    .join(' ').replaceAll('Alfredo', 'Alfredoo');
  assert.equal(regrasMecanicas.interpretarRegrasMecanicas(blocoColado).linhas.length, 9);
  assert.match(await enviar('“Insira estas regras para Privilégios Mecânicos”\n\n' + blocoColado),
    /Alfredoo[\s\S]+Alfredo Lima[\s\S]+Fábio Mendes, Fábio Moreira/);
  assert.equal(escritas.length, 1);
  assert.match(await enviar('sim. Fábio M. é Fábio Mendes'), /Salvei 9 regras/);
  assert.deepEqual(escritas[1].politicaSalva.bloqueios, guardada.bloqueios);

  mensagens.push({ role: 'user', content: blocoColado }, { role: 'assistant', content: 'Resposta antiga.' });
  assert.match(await enviar('Retomar cadastro de regras mecânicas'), /O bloco está pendente/);
  const outraResposta = await enviar('Sim');
  assert.match(outraResposta, /Fábio Mendes, Fábio Moreira/);
  assert.doesNotMatch(outraResposta, /Alfredoo/);
  assert.equal(escritas.length, 2);
  assert.match(await enviar('Fábio M. é Fábio Mendes'), /Salvei 9 regras/);
  assert.equal(escritas.length, 3);
});

test('o pedido de correção do título atualiza apenas o texto da regra salva', async () => {
  const atual = {
    textos: ['Indicadores(EXT e INT): André Lima, José Silva', 'Volantes: André Lima'],
    listas: { interno: { ids: ['1', '2'] }, externo: { ids: ['1', '2'] } },
  };
  let guardada = atual;
  const operacoes = [];
  const client = { query: async sql => { operacoes.push(sql); }, release() {} };
  const executar = consultas({
    lerRegrasMecanicas: async (_db, id) => {
      assert.equal(id, 13);
      return guardada;
    },
    salvarRegrasMecanicas: async (_db, id, alterada) => {
      assert.equal(id, 13);
      guardada = alterada;
    },
  }, 'regra');
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class { connect() { return client; } }, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...regras, NextResponse: Response,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes, isSuperAdmin: true }),
    executarRegraPessoal: executar,
    provedoresConfigurados: () => assert.fail('A edição não deve ser enviada ao provedor.'),
    salvarInteracao: async () => ({ id: 'conversa-ficticia' }),
  });
  const enviar = async mensagem => (await route.POST(new Request('https://teste.example/api/admin/assistente', {
    method: 'POST', body: JSON.stringify({ mensagem }),
  }))).text();
  assert.match(await enviar("Corrija na minhas regras o texto 'Indicadores(EXT e INT)' por Indicadores(Externos e Internos):"),
    /Atualizei o título/);
  assert.equal(operacoes.at(-1), 'COMMIT');
  assert.ok(operacoes.some(sql => sql.includes('FOR NO KEY UPDATE')));
  assert.deepEqual(guardada.textos, ['Indicadores(Externos e Internos): André Lima, José Silva', 'Volantes: André Lima']);
  assert.deepEqual(guardada.listas, atual.listas);
  assert.match(await enviar("Troque 'Indicadores(Externos e Internos)' por 'Indicador Externo' nas minhas regras"),
    /mudaria a função/);
  assert.deepEqual(guardada.listas, atual.listas);

  const { linhas } = regrasMecanicas.interpretarRegrasMecanicas(
    'Insira estas regras para Privilégios Mecânicos:\nIndicadores(Externos e Internos): André Lima',
  );
  assert.deepEqual(linhas[0].regra.grupos, ['externo', 'interno']);
});

test('a lista de uma prévia anterior é atualizada apenas para quem pode editar privilégios', async () => {
  let acesso = permissoes;
  let consultou = 0;
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, NextResponse: Response, ...politica,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: acesso }),
    listarPublicadoresMecanicos: async () => {
      consultou++;
      return [{ id: 7, nome_completo: 'Nome de teste', sexo: 'Masculino' }];
    },
  });
  const request = { nextUrl: new URL('https://teste.example/api/admin/assistente?publicadoresPrivilegios=1') };
  assert.deepEqual(await (await route.GET(request)).json(), { ids: [7] });
  acesso = basico;
  assert.equal((await route.GET(request)).status, 403);
  assert.equal(consultou, 1);
});

test('uma grafia parecida pede confirmação e só modifica a regra após um Sim na conversa', async () => {
  const alvo = { id: 35, nome_completo: 'Williams Domingos', nome_chamado: 'Williams' };
  const escritas = [];
  const executar = consultas({ alterarExclusao: async (_db, ...args) => { escritas.push(args); return true; } }, 'regra');
  const db = { query: async (sql, params) => {
    if (sql.includes('WITH nomes')) return { rows: [] };
    if (sql.includes('WHERE id = $1')) assert.equal(params[0], alvo.id);
    return { rows: [alvo, { id: 36, nome_completo: 'João Ferreira' }] };
  } };
  const comando = regras.interpretarRegraPessoal('Não sugira Wilams Domingos para nenhuma designação.');
  const resposta = await executar(db, permissoes, 13, comando);
  assert.match(resposta.texto, /Você quis dizer \*\*Williams Domingos\*\*\?/);
  assert.equal(escritas.length, 0);

  const previa = politica.codificarResposta(resposta.texto, resposta.acao, resposta.confirmacao);
  let conteudo = previa;
  assert.equal(politica.textoDaResposta(conteudo, permissoes).includes('"opcoes"'), false);
  let pergunta = 'Não';
  const client = { ...db, query: async (sql, params) => ['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql) || sql.includes('FOR NO KEY UPDATE')
    ? {} : db.query(sql, params), release() {} };
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class { connect() { return client; } }, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...regras, NextResponse: Response,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes, isSuperAdmin: true }),
    lerContexto: async () => ({ versao: 1, mensagens: [{ role: 'assistant', content: conteudo }] }),
    executarRegraPessoal: executar,
    provedoresConfigurados: () => assert.fail('A confirmação deve ser resolvida sem provedor.'),
    salvarInteracao: async (_db, _id, _conversa, _versao, _pergunta, salva) => {
      conteudo = salva;
      return { id: 'conversa-ficticia' };
    },
  });
  const enviar = async () => (await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ conversaId: '5488a0a2-cda1-4872-aebb-1096a20a2410', mensagem: pergunta }) }))).text();
  assert.match(await enviar(), /deixei essa sugestão de nome de lado/);
  assert.equal(escritas.length, 0);
  assert.equal(politica.confirmacaoRegraPendente({ role: 'assistant', content: conteudo }), null);
  conteudo = previa;
  pergunta = 'Sim';
  assert.match(await enviar(), /Williams\*\* — regra salva/);
  assert.deepEqual(escritas, [[13, alvo.id, 'excluir']]);
  const multi = { ...resposta.confirmacao, opcoes: [...resposta.confirmacao.opcoes, { id: 77, nome: 'Wiliam Domingos' }] };
  assert.equal(regras.interpretarConfirmacaoRegra('Sim', multi).operacao, 'especificar');
  assert.deepEqual(regras.interpretarConfirmacaoRegra('Williams Domingos', multi), { operacao: 'excluir', pessoaId: 35 });
});

test('histórico oculta resultado após revogação e resultados antigos não vão para o provedor', async () => {
  const armazenado = politica.codificarResposta('Pessoa Fictícia — designação recusada', 'confirmacoes');
  const id = '5488a0a2-cda1-4872-aebb-1096a20a2410';
  let acesso = permissoes;
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder, ...politica, ...planejamento, ...regras, ...personalizacao,
    NextResponse: Response, todayInBrazil: () => hoje,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: acesso, user: { nome_chamado: 'Zé', nome_completo: 'José Lima' } }),
    lerConversa: async () => ({ mensagens: [{ role: 'assistant', content: armazenado }] }),
    lerContexto: async () => ({ versao: 1, mensagens: [{ role: 'user', content: 'Quem recusou?' }, { role: 'assistant', content: armazenado }] }),
    provedoresConfigurados: () => ['simulado'],
    criarStreamTextoProvedor: ({ messages, systemInstruction }) => {
      assert.equal(messages.some(msg => msg.content.includes('Pessoa Fictícia')), false);
      assert.match(systemInstruction, /pessoa logada é "Zé"/);
      assert.doesNotMatch(systemInstruction, /José Lima|Nome Forjado/);
      return texto('{"acao":"responder"}\nPosso ajudar.');
    },
    salvarInteracao: async (_db, _autor, _id, _versao, _pergunta, resposta) => {
      assert.equal(resposta, 'Posso ajudar.');
      return { id };
    },
  });
  const req = { nextUrl: new URL('https://teste.example/api/admin/assistente?id=' + id) };
  assert.match((await (await route.GET(req)).json()).conversa.mensagens[0].content, /Pessoa Fictícia/);
  acesso = basico;
  assert.match((await (await route.GET(req)).json()).conversa.mensagens[0].content, /Resultado oculto/);
  const post = await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ conversaId: id, mensagem: 'Oi', nome_chamado: 'Nome Forjado' }) }));
  assert.match(await post.text(), /Posso ajudar/);
});

test('o chat envia a prévia confirmável depois de salvar a conversa, sem guardar o comprovante no histórico', async () => {
  const previa = { inicio: hoje, fim: '2030-01-13', vagas: [{ situacao: 'Sugestão' }] };
  let salvou = false;
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder, ...politica, ...planejamento, ...regras, ...personalizacao,
    NextResponse: Response, todayInBrazil: () => hoje,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes, user: { nome_chamado: 'Zé' } }),
    provedoresConfigurados: () => ['simulado'], criarStreamTextoProvedor: () => texto('{"acao":"privilegios"}'),
    executarConsultaAssistente: async () => ({ texto: '### Prévia disponível', acao: 'privilegios', previa }),
    criarComprovantePrevia: () => 'comprovante-ficticio',
    salvarInteracao: async (_db, _autor, _id, _versao, _pergunta, resposta) => {
      assert.doesNotMatch(resposta, /comprovante-ficticio/);
      salvou = true;
      return { id: 'conversa-ficticia' };
    },
  });
  const post = await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ mensagem: 'Monte a escala da semana' }) }));
  const eventos = (await post.text()).trim().split('\n').map(JSON.parse);
  assert.equal(salvou, true);
  assert.match(eventos[0].trecho, /para você, Zé/);
  assert.equal(eventos.at(-1).previa.comprovante, 'comprovante-ficticio');
  assert.equal(eventos.at(-1).conversa.id, 'conversa-ficticia');
});

test('uma prioridade inválida não altera as regras dos territórios', async () => {
  const salvar = consultas({ guardarRegrasSetoriais: async () => assert.fail('regra inválida gravada') }, 'executarRegraPessoal');
  const comando = regrasSetoriais.interpretarRegrasSetoriais('Adicione uma regra para Serviço de Campo: Prioridade dos territórios: 30, 30, 60');
  const resposta = await salvar({}, permissoes, 7, comando);
  assert.match(resposta.texto, /ordem crescente/);
});

test('o chat mostra cobertura e filtra os territórios no mesmo período sem provedor ou prévia', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const mensagens = [];
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {
      async query(sql, parametros) {
        if (sql.includes('to_regclass')) return { rows: [] };
        if (sql.includes('WITH periodos AS')) {
          assert.deepEqual(parametros, [['2029-12-01'], ['2029-12-31'], true]);
          return { rows: [{ indice: 1, nome: 'Grupo 1', grupo: 1, ativos: 4, cobertos: 3, total: 6 }] };
        }
        if (sql.includes('FROM campo_designacoes d JOIN campo_territorios t')) return { rows: [] };
        if (sql.startsWith('SELECT id, nome_grupo')) return { rows: [{ id: 17, nome_grupo: 'Opala' }] };
        assert.match(sql, /WITH historico AS/);
        assert.deepEqual(parametros.slice(0, 2), mensagens.length >= 6 ? ['2029-09-08', hoje] : ['2029-12-01', '2029-12-31']);
        if (parametros[4] === 17) return { rows: [{ numero: 11, total: 2, ultima: '2029-11-30', aberto: false }] };
        return { rows: [{ numero: 3, total: 0, aberto: false, ultima: null, ciclos: 0, dias: 0, parciais: 0, sem_trabalho: 0 }] };
      }
    },
    Response, AbortSignal, AbortController, ReadableStream, TextEncoder, ...politica, ...planejamento, ...regras, ...personalizacao,
    todayInBrazil: () => hoje, getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    responsavelDasRegrasDoAssistente: async () => 7, lerContexto: async () => ({ mensagens }),
    provedoresConfigurados: () => assert.fail('consulta enviada ao provedor'),
    salvarInteracao: async (_db, _autor, _id, _versao, pergunta, resposta) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content: resposta });
      return { id };
    },
  });
  async function enviar(mensagem) {
    const post = await rota.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
      body: JSON.stringify({ conversaId: id, mensagem }) }));
    const eventos = (await post.text()).trim().split('\n').map(JSON.parse);
    assert.equal(eventos.at(-1).previa, undefined);
    return { texto: eventos[0].trecho, sugestoes: eventos.at(-1).sugestoes, formatos: eventos.at(-1).formatos };
  }
  const cobertura = await enviar('Como está a cobertura dos territórios no mês passado?');
  assert.match(cobertura.texto, /0%/);
  assert.equal(cobertura.sugestoes[0], 'Quais ficaram sem conclusão?');
  assert.match((await enviar(cobertura.sugestoes[0])).texto, /3 \| — \| — \| Sem histórico/);
  assert.equal(cobertura.sugestoes[1], 'E por grupo?');
  assert.match((await enviar(cobertura.sugestoes[1])).texto, /Grupo 1 \| 3\/4 \| 75% \| 6/);
  assert.ok(cobertura.sugestoes.includes('Previsão de cobertura'));
  assert.ok(cobertura.sugestoes.includes('Ver alertas de campo'));
  const previsao = await enviar('Previsão de cobertura');
  assert.match(previsao.texto, /não há base para estimar/);
  assert.match(previsao.texto, /Meta semanal/);
  assert.match((await enviar(previsao.sugestoes[0])).texto, /18\/02\/2030/);
  assert.match((await enviar('Ver alertas de campo')).texto, /Sem histórico e sem entrega aberta \| 1 · 3/);
  const opala = await enviar('me fale dos territorios do grupo opala?');
  assert.ok(opala.sugestoes.includes('O que significa a situação atual?'));
  const relatorio = await enviar('Gere esse relatório em PDF e XLSX');
  assert.deepEqual(relatorio.formatos, ['pdf', 'xlsx']);
  assert.match(relatorio.texto, /grupo Opala/);
  const explicacao = await enviar('o que significa a situação atual como "Atenção"?');
  assert.equal(explicacao.formatos, undefined);
  assert.match(explicacao.texto, /31 a 60 dias/);
  assert.match(explicacao.texto, /Território 11.*38 dias/);
});

test('o chat entrega a prévia de campo para um pedido contextual sem recorrer ao provedor', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder, ...politica, ...planejamento, ...regras, ...personalizacao,
    todayInBrazil: () => hoje,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    responsavelDasRegrasDoAssistente: async () => 7,
    lerContexto: async () => ({ mensagens: [{ role: 'user', content: 'Adicione regras para Serviço de Campo:\nTerça: 08:30' }] }),
    provedoresConfigurados: () => assert.fail('A prévia de campo foi enviada ao provedor.'),
    executarPedidoDeCampo: async (_db, _acesso, pedido, regrasId) => {
      assert.equal(regrasId, 7);
      assert.equal(pedido.acao, 'planejar-campo');
      assert.equal(pedido.inicio, '2030-02-01');
      assert.equal(pedido.fim, '2030-02-28');
      return { acao: pedido.acao, texto: 'Preparei a prévia de campo.', previa: { tipo: 'campo', rows: [] } };
    },
    comprovanteDeCampo: () => 'comprovante-campo',
    salvarInteracao: async () => ({ id }),
  });
  const post = await route.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ conversaId: id, mensagem: 'sugira a programação para o proximo mes' }) }));
  const eventos = (await post.text()).trim().split('\n').map(JSON.parse);
  assert.equal(eventos.at(-1).previa?.tipo, 'campo');
  assert.equal(eventos.at(-1).previa?.comprovante, 'comprovante-campo');
});

test('a continuação de uma consulta usa seus parâmetros, mantém o resultado protegido e executa a ferramenta do mesmo setor', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const consultaAnterior = { acao: 'historico-campo', numero: 21, limite: 1 };
  const respostaAnterior = politica.codificarResposta('Conclusão em data protegida', consultaAnterior.acao, undefined, undefined, consultaAnterior);
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao,
    todayInBrazil: () => hoje,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ mensagens: [{ role: 'user', content: 'Qual a última conclusão do território 21?' },
      { role: 'assistant', content: respostaAnterior }] }),
    provedoresConfigurados: () => ['simulado'],
    criarStreamTextoProvedor: ({ messages }) => {
      assert.match(messages.at(-2).content, /"acao":"historico-campo","numero":21,"limite":1/);
      assert.doesNotMatch(messages.at(-2).content, /data protegida/);
      return texto('{"acao":"historico-campo","numero":29,"limite":1}');
    },
    executarPedidoDeCampo: async (_db, _acesso, pedido) => {
      assert.equal(pedido.numero, 29);
      return { acao: pedido.acao, texto: 'A última conclusão foi em 05/12/2029.' };
    },
    salvarInteracao: async (_db, _autor, _id, _versao, _pergunta, resposta) => {
      assert.match(politica.textoDaResposta(resposta, permissoes, true), /"numero":29/);
      assert.doesNotMatch(politica.textoDaResposta(resposta, basico, true), /"numero":29|05\/12\/2029/);
      return { id };
    },
  });
  const post = await rota.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ conversaId: id, mensagem: 'Pode repetir a consulta, mas para o de número 29?' }) }));
  const eventos = (await post.text()).trim().split('\n').map(JSON.parse);
  assert.match(eventos[0].trecho, /05\/12\/2029/);
});
