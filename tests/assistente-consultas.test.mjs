import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadModule, loadRoute } from './helpers/load-source.mjs';

const politica = await loadModule('../../app/lib/assistente/politica.js');
const planejamento = await loadModule('../../app/lib/assistente/planejamento.js');
const personalizacao = await loadModule('../../app/lib/assistente/personalizacao.js');
const regras = await loadModule('../../app/lib/assistente/regras.js');
const calendario = await loadModule('../../app/lib/meeting-calendar.js');
const mecanica = await loadModule('../../app/lib/mechanical-assignments.js');
const datas = await loadModule('../../app/lib/date-format.js');
const controle = await loadModule('../../app/lib/access-control.js');
const { dateKey, daysBetween } = await loadModule('../../app/lib/alerts.js');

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
    ...regras,
    ...politica, ...calendario, ...mecanica, ...datas, ...controle, dateKey, daysBetween,
    withCalendarState: (meeting, calendario) => ({ ...meeting, ...calendario.cancelamentos?.[meeting.id] }),
    getCalendarContext: async () => ({}),
    getActiveAssignments: async () => [],
    getPublisherAssignments: async () => [],
    responseLabels: { sim: 'Confirmada', nao: 'Recusada', sem_resposta: 'Sem resposta' },
    withAssignmentResponses: async (_client, assignments) => assignments,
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
    getPublisherAssignments: async () => [{ publicador_id: 8, data_reuniao: '2030-01-09', origem: 'vida_ministerio' }],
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
