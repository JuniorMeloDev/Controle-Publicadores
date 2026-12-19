import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadModule, loadRoute as carregarRota } from './helpers/load-source.mjs';
import { pedidoDeCampo, executarPedidoDeCampo, comprovanteDeCampo } from '../app/lib/assistente/campo.js';

const politica = await loadModule('../../app/lib/assistente/politica.js');
const planejamento = await loadModule('../../app/lib/assistente/planejamento.js');
const partesVida = await loadModule('../../app/lib/life-ministry-parts.js');
const sugestoesVida = await loadModule('../../app/lib/life-ministry-suggestions.js');
const personalizacao = await loadModule('../../app/lib/assistente/personalizacao.js');
const regras = await loadModule('../../app/lib/assistente/regras.js');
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
  instrucaoDasRegrasSetoriais: async () => '',
  pedidoDeCampo,
  executarPedidoDeCampo,
  comprovanteDeCampo,
  criarComprovanteVidaMinisterio,
  ...dependencias,
});

const hoje = '2030-01-07';
const permissoes = controle.buildAllPermissions();
const basico = controle.normalizePermissions({ pages: { assistente: true } });
async function* texto(...partes) { yield* partes; }
async function coletar(fluxo) { const saida = []; for await (const item of fluxo) saida.push(item); return saida; }

test('o tratamento usa nome chamado, primeiro nome ou saudação neutra', () => {
  const { nomeDeTratamento } = personalizacao;
  assert.equal(nomeDeTratamento({ nome_chamado: ' Zé Carlos ', nome_completo: 'José Carlos Lima' }), 'Zé Carlos');
  assert.equal(nomeDeTratamento({ nome_chamado: ' ', nome_completo: ' Ana-Maria Lopes ' }), 'Ana-Maria');
  assert.equal(nomeDeTratamento(null), '');
});

function consultas(dependencias = {}, funcao = 'consultar') {
  const source = readFileSync(new URL('../app/lib/assistente/consultas.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const context = vm.createContext({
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
    ...dependencias,
  });
  vm.runInContext(source + '\nglobalThis.consultar = executarConsultaAssistente; globalThis.regra = executarRegraPessoal;', context);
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
    assert.match(resultado[0].texto, /Não consegui interpretar/);
  }
});

test('as permissões de cada consulta são exigidas antes de acessar o banco', async () => {
  const consultar = consultas();
  const proibido = { query: () => assert.fail('Uma consulta negada acessou o banco.') };
  for (const acao of ['designacoes', 'confirmacoes', 'privilegios', 'substitutos', 'salvar']) {
    const resultado = await consultar(proibido, basico, { acao }, hoje);
    assert.match(resultado.texto, /não tem permissão/);
    assert.equal(resultado.acao, null);
  }
  assert.equal(politica.podeConsultar(controle.normalizePermissions({ pages: { assistente: true, designacoes: true } }), 'confirmacoes'), false);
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
    return { rows: [{ reuniao_id: 1, tipo_id: 1, publicador_id: 9, nome_completo: 'Publicador Atual', nome_chamado: 'Paco' }] };
  } };
  const previa = await consultar(db, permissoes, { acao: 'privilegios', inicio: hoje }, hoje);
  assert.match(previa.texto, /Microfone \| Paco \| Já na escala/);
  assert.match(previa.texto, /Volante \| Léo \| Sugestão/);
  assert.deepEqual([...previa.edicao.ocupados[hoje]].sort(), ['8', '9']);
  assert.doesNotMatch(previa.texto, /^\| 13\/01\/2030/m);
  const troca = await consultar(db, permissoes, { acao: 'substitutos', privilegio: 'Microfone', pessoa: 'paco' }, hoje);
  assert.match(troca.texto, /Léo/);
  assert.doesNotMatch(troca.texto, /Candidato Livre|Candidato Ocupado|Candidato Inelegível|Publicador Atual/);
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

test('a memória funciona sem provedor e reverte o armazenamento se o histórico conflitar', async () => {
  const chamadas = [];
  let conflitou = false;
  const client = { query: async sql => { chamadas.push(sql); }, release() {} };
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class { connect() { return client; } }, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...regras, NextResponse: Response,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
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

test('o painel Minhas regras usa o identificador da sessão e só aceita super admin', async () => {
  let acesso = permissoes;
  let isSuperAdmin = true;
  let leituras = 0;
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, NextResponse: Response, ...politica,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: acesso, isSuperAdmin }),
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
  });
  isSuperAdmin = false;
  assert.equal((await route.GET(request)).status, 403);
  assert.equal(leituras, 1);
  isSuperAdmin = true;
  acesso = basico;
  assert.equal((await route.GET(request)).status, 403);
});

test('regras dos novos setores acumulam por conta e entram nas recomendações do setor em outra conversa', async () => {
  const registros = new Map();
  const executar = consultas({}, 'regra');
  class Pool {
    async connect() { return this; }
    release() {}
    async query(sql, params) {
      if (['BEGIN', 'COMMIT', 'ROLLBACK'].includes(sql)) return { rows: [] };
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
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool, Response, AbortSignal, AbortController, ReadableStream, TextEncoder,
    ...politica, ...planejamento, ...regras, ...personalizacao,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: acesso }),
    executarRegraPessoal: executar,
    bloquearRegrasDoResponsavel: async (_db, id) => assert.equal(id, 13),
    salvarInteracao: async () => ({ id: 'nova-conversa' }),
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
  assert.match(await enviar('Como você recomenda organizar a limpeza semanal?'), /Sugestão de limpeza/);

  acesso = controle.normalizePermissions({ pages: { assistente: true }, actions: { limpeza_semanal_editar: true } });
  assert.match(await enviar('Adicione uma regra para Discursos Públicos: Regra sem permissão.'), /não tem permissão/);
  assert.deepEqual(registros.get('13:discursos_publicos'), ['Convide por telefone.']);
  assert.equal(await regrasSetoriais.instrucaoDasRegrasSetoriais(new Pool(), 13, acesso, 'Como organizar discursos públicos?', []), '');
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
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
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
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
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
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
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

test('o chat entrega a prévia de campo para um pedido contextual sem recorrer ao provedor', async () => {
  const id = '00000000-0000-4000-8000-000000000001';
  const route = loadRoute('../../app/api/admin/assistente/route.js', {
    Pool: class {}, Response, AbortSignal, AbortController, ReadableStream, TextEncoder, ...politica, ...planejamento, ...regras, ...personalizacao,
    todayInBrazil: () => hoje,
    getUserIdFromRequest: () => 13, getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ mensagens: [{ role: 'user', content: 'Adicione regras para Serviço de Campo:\nTerça: 08:30' }] }),
    provedoresConfigurados: () => assert.fail('A prévia de campo foi enviada ao provedor.'),
    executarPedidoDeCampo: async (_db, _acesso, pedido) => {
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
