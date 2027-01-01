import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadModule, loadRoute } from './helpers/load-source.mjs';
import { retomarEsclarecimento } from '../app/lib/assistente/esclarecimentos.js';
import { interpretarRegraDeSubstituicao, ordenarCandidatosDeSubstituicao, periodoRecenteDeSubstituicao } from '../app/lib/assistente/regras-substituicao.js';
import { conversarSobreRegra } from '../app/lib/assistente/conversa-de-regras.js';
import { interpretarRegrasSetoriais } from '../app/lib/assistente/regras-setoriais.js';

const politica = await loadModule('../../app/lib/assistente/politica.js');
const planejamento = await loadModule('../../app/lib/assistente/planejamento.js');
const partesVida = await loadModule('../../app/lib/life-ministry-parts.js');
const sugestoesVida = await loadModule('../../app/lib/life-ministry-suggestions.js');
const regras = await loadModule('../../app/lib/assistente/regras.js');
const regrasMecanicas = await loadModule('../../app/lib/assistente/regras-mecanicas.js');
const regrasVidaMinisterio = await loadModule('../../app/lib/assistente/regras-vida-ministerio.js');
const calendario = await loadModule('../../app/lib/meeting-calendar.js');
const mecanica = await loadModule('../../app/lib/mechanical-assignments.js');
const datas = await loadModule('../../app/lib/date-format.js');
const controle = await loadModule('../../app/lib/access-control.js');
const { dateKey, daysBetween } = await loadModule('../../app/lib/alerts.js');
const {
  aplicarAlteracoesVidaMinisterio,
  correspondePreviaVidaMinisterio,
  criarComprovanteVidaMinisterio,
  verificarComprovanteVidaMinisterio,
} = await import('../app/lib/assistente/confirmacao-vida-ministerio.js');
const { gravarAtribuicoesVidaMinisterio } = await import('../app/lib/life-ministry-save.js');

process.env.JWT_SECRET ||= 'segredo-teste-vida-ministerio';
const permissoes = controle.buildAllPermissions();
const semSalvar = controle.normalizePermissions({ pages: { assistente: true, designacoes: true } });

function consultas(dependencias = {}, funcao = 'consultar') {
  const source = readFileSync(new URL('../app/lib/assistente/consultas.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const context = vm.createContext({
    ...regras, ...regrasMecanicas, ...regrasVidaMinisterio, ...partesVida, ...sugestoesVida,
    ...politica, ...calendario, ...mecanica, ...datas, ...controle, dateKey, daysBetween,
    withCalendarState: (meeting, cal) => ({ ...meeting, ...cal.cancelamentos?.[meeting.id] }),
    getCalendarContext: async () => ({}),
    getActiveAssignments: async () => [],
    getPublisherAssignments: async () => [],
    responseLabels: { sim: 'Confirmada', nao: 'Recusada', sem_resposta: 'Sem resposta' },
    withAssignmentResponses: async (_client, assignments) => assignments,
    lerRegrasMecanicas: async () => null,
    lerRegrasVidaMinisterio: async () => null,
    lerRegraDeSubstituicao: async () => null,
    ordenarCandidatosDeSubstituicao,
    periodoRecenteDeSubstituicao,
    ...dependencias,
  });
  vm.runInContext(source + '\nglobalThis.consultar = executarConsultaAssistente; globalThis.regra = executarRegraPessoal; globalThis.prepararSugestoes = prepararSugestoesRegrasVidaMinisterio;', context);
  return context[funcao];
}

test('regras de Vida e Ministério são preparadas como sugestões individuais, sem ativação direta', async () => {
  const preparar = consultas({}, 'prepararSugestoes');
  const comando = regrasVidaMinisterio.interpretarRegrasVidaMinisterio(
    'Adicione uma regra para Vida e Ministério:\nPresidente: João\nNão repita publicadores em semanas seguidas'
  );
  const resultado = await preparar({
    query: async () => ({ rows: [{ id: 1, nome_completo: 'João Silva', nome_chamado: 'João' }] }),
  }, permissoes, comando);

  assert.equal(resultado.sugestoes.length, 2);
  assert.equal(JSON.stringify(resultado.sugestoes[0].publicadores), JSON.stringify({ João: 1 }));
  assert.equal(JSON.stringify(resultado.sugestoes[1].publicadores), JSON.stringify({}));
  assert.match(resultado.texto, /ainda não estão ativas/);
});

test('o chat encaminha uma lista restrita de leitores escrita em linguagem natural para aprovação', async () => {
  const conversaId = '00000000-0000-4000-8000-000000000001';
  const pessoas = ['Nilo Exemplo', 'Tomás Exemplo', 'Bento Exemplo', 'Davi Exemplo'];
  const sugestoes = [];
  const transacoes = [];
  const mensagens = [{ role: 'assistant', content: politica.codificarResposta(
    'Sugestão de substituto', 'substitutos', undefined, undefined, { recusaId: 'recusa:10', alternativas: [pessoas[0]] }) }];
  const client = {
    async query(sql) {
      if (sql.includes('FROM publicadores')) return { rows: pessoas.map((nome_completo, indice) => ({ id: indice + 1, nome_completo })) };
      transacoes.push(sql);
      return { rows: [] };
    },
    release() {},
  };
  const rota = loadRoute('../../app/api/admin/assistente/route.js', {
    ...politica, ...regras, ...regrasMecanicas, ...regrasVidaMinisterio,
    Pool: class { connect() { return client; } }, Response, ReadableStream, AbortController, AbortSignal, TextEncoder,
    interpretarRegraDeSubstituicao, interpretarRegrasSetoriais,
    conversarSobreRegra,
    nomeDeTratamento: () => '',
    getUserIdFromRequest: () => 7,
    getUserAccess: async () => ({ permissions: permissoes }),
    lerContexto: async () => ({ versao: 1, mensagens }),
    pedidoDeDadosDoPublicador: planejamento.pedidoDeDadosDoPublicador,
    retomarEsclarecimento,
    prepararSugestoesRegrasVidaMinisterio: consultas({}, 'prepararSugestoes'),
    salvarInteracao: async (_db, _usuario, _id, _versao, pergunta, content) => {
      mensagens.push({ role: 'user', content: pergunta }, { role: 'assistant', content });
      return { id: conversaId };
    },
    criarSugestoesRegrasVidaMinisterio: async (_db, _usuario, _id, pendentes) => { sugestoes.push(...pendentes); },
  });

  const enviar = async mensagem => (await rota.POST(new Request('https://teste.example/api/admin/assistente', { method: 'POST',
    body: JSON.stringify({ conversaId, mensagem }),
  }))).text();
  assert.match(await enviar('Quero inserir uma regra para vida e ministerio: Para leitor do estudo biblbico coloque apenas: Nilo Exemplo,Tomás Exemplo,\nBento Exemplo e Davi Exemplo'), /Posso enviar para aprovação/);
  assert.match(await enviar('Não'), /Cancelei/);
  assert.equal(sugestoes.length, 0);
  assert.match(await enviar('Queria adicionar uma regra'), /Para qual área/);
  assert.match(await enviar('Vida e Ministério'), /Qual regra/);
  assert.match(await enviar('Para leitor do estudo bíblico coloque apenas:\nNilo Exemplo, Tomás Exemplo\nBento Exemplo e Davi Exemplo'), /Posso enviar para aprovação/);
  assert.equal(sugestoes.length, 0);
  assert.match(await enviar('Isso mesmo'), /Enviei 1 regra.*para aprovação/);
  assert.equal(transacoes.at(-1), 'COMMIT');
  assert.equal(sugestoes.length, 1);
  for (const sugestao of sugestoes) {
    assert.deepEqual(sugestao.regra.nomes, pessoas);
    assert.deepEqual(sugestao.regra.grupos, ['estudo_leitor']);
    const regrasAnteriores = { textos: [], listas: { estudo_leitor: { ids: ['99'] }, presidente: { ids: ['99'] } } };
    const aprovada = regrasVidaMinisterio.compilarRegrasVidaMinisterio([sugestao], nome => sugestao.publicadores[nome], regrasAnteriores);
    assert.deepEqual(aprovada.listas.estudo_leitor.ids, ['1', '2', '3', '4']);
    assert.deepEqual(aprovada.listas.presidente.ids, ['99']);
  }
  assert.match(await enviar('Use Nilo Exemplo, Tomás Exemplo e Bento Exemplo somente como ajudantes'), /Você quer adicionar esta regra/);
  assert.equal(sugestoes.length, 1);
  assert.match(await enviar('Não'), /Cancelei/);
  assert.equal(sugestoes.length, 1);
  assert.match(await enviar('Insira Nilo Exemplo apenas como ajudante'), /somente como ajudantes/);
  assert.match(await enviar('Sim'), /Enviei 1 regra.*para aprovação/);
  const somenteAjudante = sugestoes[1];
  assert.deepEqual(somenteAjudante.regra.nomes, ['Nilo Exemplo']);
  assert.deepEqual(somenteAjudante.regra.grupos, ['ministerio_ajudante']);
  const comRegra = regrasVidaMinisterio.compilarRegrasVidaMinisterio([somenteAjudante], nome => somenteAjudante.publicadores[nome]);
  const pessoa = { id: 1, sexo: 'Feminino' };
  assert.equal(sugestoesVida.isEligibleForLifeMinistrySlot(pessoa, 'ministerio_0_2', 'Iniciando Conversas', comRegra), true);
  assert.equal(sugestoesVida.isEligibleForLifeMinistrySlot(pessoa, 'ministerio_0_1', 'Iniciando Conversas', comRegra), false);
  assert.match(await enviar('Nilo Exemplo e Bento Exemplo não participam de partes.'), /Excluir Nilo Exemplo, Bento Exemplo das sugestões/);
  assert.equal(sugestoes.length, 2);
});

test('a conversa pede nomes ausentes e transforma a resposta em sugestão para aprovação', async () => {
  const preparar = consultas({}, 'prepararSugestoes');
  const pedido = regrasVidaMinisterio.interpretarRegrasVidaMinisterio(
    'quero excluir publicadores para ele não fazerem designados em vida e ministerio'
  );
  assert.equal(pedido.solicitarNomes, true);

  const pergunta = await preparar({ query: async () => ({ rows: [] }) }, permissoes, pedido, 'Pessoa');
  assert.match(pergunta.texto, /^Claro, Pessoa\. Quais publicadores/);
  const mensagem = { role: 'assistant', content: politica.codificarResposta(pergunta.texto, pergunta.acao, pergunta.confirmacao) };
  const pendente = politica.confirmacaoRegraPendente(mensagem);
  assert.equal(pendente.etapa, 'nomes-exclusao');

  const comando = regrasVidaMinisterio.responderRegrasVidaMinisterio('Pessoa A e Pessoa B', pendente);
  assert.equal(comando.linhas[0].regra.tipo, 'bloqueio');
  assert.deepEqual(comando.linhas[0].regra.nomes, ['Pessoa A', 'Pessoa B']);
  const sugestao = await preparar({
    query: async () => ({ rows: [
      { id: 1, nome_completo: 'Pessoa A', nome_chamado: 'Pessoa A' },
      { id: 2, nome_completo: 'Pessoa B', nome_chamado: 'Pessoa B' },
    ] }),
  }, permissoes, comando, 'Pessoa');
  assert.equal(sugestao.sugestoes.length, 1);
  assert.deepEqual(JSON.parse(JSON.stringify(sugestao.sugestoes[0].publicadores)), {
    'Pessoa A': 1, 'Pessoa B': 2,
  });
  assert.match(sugestao.texto, /aprovação do super admin/);

  const estado = politica.confirmacaoRegraPendente({
    role: 'assistant',
    content: politica.codificarResposta(sugestao.texto, sugestao.acao, sugestao.confirmacao),
  });
  assert.equal(estado.etapa, 'adicionar-exclusao');
  assert.equal(regrasVidaMinisterio.responderRegrasVidaMinisterio('Obrigado', estado), null);
  const complemento = regrasVidaMinisterio.responderRegrasVidaMinisterio(
    'coloque Pessoa C também como excluída',
    estado
  );
  assert.deepEqual(complemento.linhas[0].regra.nomes, ['Pessoa C']);
  const novaSugestao = await preparar({
    query: async () => ({ rows: [{ id: 3, nome_completo: 'Pessoa C', nome_chamado: 'Pessoa C' }] }),
  }, permissoes, complemento, 'Pessoa');
  assert.deepEqual(JSON.parse(JSON.stringify(novaSugestao.sugestoes[0].publicadores)), { 'Pessoa C': 3 });
  assert.equal(novaSugestao.confirmacao.etapa, 'adicionar-exclusao');
});

test('preparação de sugestões recusa substituição integral e exige permissão para sugerir', async () => {
  const preparar = consultas({}, 'prepararSugestoes');
  const comando = regrasVidaMinisterio.interpretarRegrasVidaMinisterio(
    'Substitua as regras de Vida e Ministério:\nPresidente: João'
  );
  const substituicao = await preparar({ query: async () => ({ rows: [] }) }, permissoes, comando);
  assert.match(substituicao.texto, /substituição completa ainda não pode/);

  const semPermissao = await preparar({ query: async () => ({ rows: [] }) }, semSalvar,
    regrasVidaMinisterio.interpretarRegrasVidaMinisterio('Adicione uma regra para Vida e Ministério:\nNão repita publicadores em semanas seguidas'));
  assert.equal(semPermissao.sugestoes, undefined);
  assert.match(semPermissao.texto, /precisa da permissão Salvar Designações/);
});

test('regras aprovadas da congregação são combinadas com restrições pessoais sem alterar o conjunto compartilhado', () => {
  const congregacao = {
    textos: ['Presidente: João'],
    intervalo: true,
    listas: { presidente: { ids: ['1'], sequencial: false } },
    cargos: { presidente: { permitidos: ['anciao', 'servo_ministerial'], preferido: 'anciao' } },
    bloqueios: { 2: ['oracao'] },
    exclusivos: { 5: ['oracao'] },
  };
  const pessoal = {
    textos: ['Não repita publicadores em semanas seguidas'],
    intervalo: false,
    listas: { presidente: { ids: ['1', '3'], sequencial: true } },
    cargos: { presidente: { permitidos: ['anciao'], preferido: 'anciao' } },
    bloqueios: { 4: ['*'] },
    exclusivos: { 5: ['presidente'] },
  };

  const combinada = regrasVidaMinisterio.combinarPoliticasVidaMinisterio(congregacao, pessoal);
  assert.deepEqual(combinada.listas.presidente, { ids: ['1'], sequencial: true });
  assert.deepEqual(combinada.cargos.presidente, { permitidos: ['anciao'], preferido: 'anciao' });
  assert.deepEqual(combinada.bloqueios, { 2: ['oracao'], 4: ['*'] });
  assert.deepEqual(combinada.exclusivos, { 5: [] });
  assert.deepEqual(congregacao.listas.presidente.ids, ['1']);
});

test('pedidoDeVidaMinisterio resolve período mensal e intervalo de meses', () => {
  const mensal = planejamento.pedidoDeVidaMinisterio('Monte a escala de Vida e Ministério de março', '2030-01-07');
  assert.deepEqual(mensal, { simulacao: true, inicio: '2030-03-01', fim: '2030-03-31' });

  const intervalo = planejamento.pedidoDeVidaMinisterio('Simule Vida e Ministério de janeiro a fevereiro', '2029-12-10');
  assert.deepEqual(intervalo, { simulacao: true, inicio: '2030-01-01', fim: '2030-02-28' });
});

test('a instrução usa o nome de tratamento com naturalidade ao pedir esclarecimentos', () => {
  const personalizada = planejamento.instrucaoDoAssistente('2030-01-07', 'Bia');
  assert.match(personalizada, /nome de tratamento da pessoa logada é "Bia"/);
  assert.match(personalizada, /Claro, \[nome\]\. Qual tipo de regra/);
  assert.match(personalizada, /Não repita o nome em esclarecimentos consecutivos/);
  assert.match(planejamento.instrucaoDoAssistente('2030-01-07'), /use um tratamento neutro/);
});

test('a prévia reserva anciãos para as partes restritas e mantém a regra nas trocas e na confirmação', async () => {
  const schedule = {
    treasures: [{ title: 'Joias espirituais (10 min)' }, { title: 'Leitura da Bíblia (4 min)' }],
    ministry: [{ title: 'Iniciando conversas (3 min)' }],
    living: [{ title: 'Necessidades locais (15 min)' }, { title: 'Estudo bíblico de congregação (30 min)' }],
  };
  const pessoa = (id, nome_completo, privilegios = [], sexo = 'Masculino') => ({ id, nome_completo, privilegios, sexo });
  const publicadores = [
    pessoa(1, 'Ancião Um', ['anciao']), pessoa(2, 'Ancião Dois', ['anciao']), pessoa(3, 'Ancião Três', ['anciao']),
    pessoa(4, 'Servo Um', ['servo_ministerial']), pessoa(5, 'Leitor'), pessoa(6, 'Outro Irmão'), pessoa(7, 'Irmão da Oração'),
    pessoa(8, 'Estudante', [], 'Feminino'), pessoa(9, 'Ajudante', [], 'Feminino'),
  ];
  const db = { async query(sql) {
    if (sql.includes('FROM reunioes_registro r')) return { rows: [{ id: 10, data: '2030-01-09', tipo: 'Meio de Semana', dados_json: schedule }] };
    if (sql.includes('FROM publicadores p')) return { rows: publicadores };
    if (sql.includes('FROM designacoes_reuniao d')) return { rows: [] };
    assert.fail(`Consulta inesperada: ${sql}`);
  } };
  const { previa, edicao } = await consultas()(db, permissoes, { acao: 'vida_ministerio', inicio: '2030-01-09' }, '2030-01-07');
  const vaga = slot => previa.vagas.find(item => item.slot === slot);
  for (const slot of ['presidente', 'vida_0', 'vida_1_1']) {
    assert.equal(vaga(slot).requisito, 'Somente anciãos');
    assert.equal(vaga(slot).situacao, 'Sugestão');
    assert.ok([1, 2, 3].includes(vaga(slot).publicadorId));
    assert.deepEqual(Array.from(edicao.elegiveis[`10:${slot}`]), [1, 2, 3]);
  }
  assert.equal(vaga('tesouro_0').publicadorId, 4);
  assert.ok([5, 6, 7].includes(vaga('tesouro_1').publicadorId));
  assert.ok([8, 9].includes(vaga('ministerio_0_1').publicadorId));
  assert.match(aplicarAlteracoesVidaMinisterio(previa, edicao, [{ reuniaoId: 10, slot: 'vida_0', publicadorId: 4 }]).erro, /indisponível/);
  const edicaoMudou = { ...edicao, elegiveis: { ...edicao.elegiveis, '10:vida_0': [] } };
  assert.match(aplicarAlteracoesVidaMinisterio(previa, edicaoMudou, []).erro, /indisponível/);
});

test('o leitor do Estudo Bíblico segue a lista cadastrada sem exigir cargo', async () => {
  const titulo = 'Estudo bíblico de congregação (30 min)';
  const publicadores = [
    { id: 1, nome_completo: 'Ancião A', sexo: 'Masculino', privilegios: ['anciao'] },
    { id: 2, nome_completo: 'Ancião B', sexo: 'Masculino', privilegios: ['anciao'] },
    { id: 3, nome_completo: 'Publicadora C', sexo: 'Feminino', privilegios: [] },
    { id: 4, nome_completo: 'Publicador D', sexo: 'Masculino', privilegios: [] },
    { id: 5, nome_completo: 'Publicador E', sexo: 'Masculino', nome_grupo: 'Inativos' },
  ];
  const regras = {
    cargos: { estudo_leitor: { permitidos: ['anciao'], preferido: 'anciao' } },
    listas: { estudo_leitor: { ids: ['3', '5'] } },
  };
  const { isEligibleForLifeMinistrySlot: elegivel, requisitoParaParteVidaMinisterio: requisito } = sugestoesVida;
  assert.ok(publicadores.slice(0, 4).every(pessoa => elegivel(pessoa, 'vida_0_2', titulo)));
  assert.equal(requisito('vida_0_2', titulo), 'Qualquer publicador ativo');
  assert.equal(elegivel(publicadores[0], 'vida_0_2', titulo, regras), false);
  assert.equal(elegivel(publicadores[3], 'vida_0_2', titulo, regras), false);
  assert.equal(elegivel(publicadores[4], 'vida_0_2', titulo, regras), false);

  const db = { async query(sql) {
    if (sql.includes('FROM reunioes_registro r')) {
      return { rows: [{ id: 10, data: '2030-01-09', tipo: 'Meio de Semana', dados_json: { living: [{ title: titulo }] } }] };
    }
    if (sql.includes('FROM publicadores p')) return { rows: publicadores };
    if (sql.includes('FROM designacoes_reuniao d')) return { rows: [] };
    assert.fail(sql);
  } };
  const consultar = consultas({ lerRegrasVidaMinisterio: async () => regras });
  const { previa, edicao } = await consultar(db, permissoes, { acao: 'vida_ministerio', inicio: '2030-01-09' }, '2030-01-07');
  const leitor = previa.vagas.find(vaga => vaga.slot === 'vida_0_2');
  assert.equal(leitor.publicadorId, 3);
  assert.equal(leitor.requisito, 'Somente publicadores da lista cadastrada');
  assert.deepEqual(Array.from(edicao.elegiveis['10:vida_0_2']), [3]);
  assert.equal(previa.vagas.find(vaga => vaga.slot === 'vida_0_1').requisito, 'Somente anciãos');
  assert.match(aplicarAlteracoesVidaMinisterio(previa, edicao, [{ reuniaoId: 10, slot: 'vida_0_2', publicadorId: 4 }]).erro, /indisponível/);
});

test('as duas orações aceitam irmãos sem cargo e respeitam a lista aprovada', () => {
  const publicadores = [
    { id: 1, nome_completo: 'Nilo Exemplo', sexo: 'Masculino', privilegios: [] },
    { id: 2, nome_completo: 'Outro Irmão', sexo: 'Masculino', privilegios: ['anciao'] },
    { id: 3, nome_completo: 'Irmã Exemplo', sexo: 'Feminino', privilegios: [] },
  ];
  const anteriores = {
    textos: [], listas: {},
    cargos: { oracao: { permitidos: ['anciao', 'servo_ministerial'], preferido: 'anciao' } },
  };
  const comando = regrasVidaMinisterio.interpretarRegrasVidaMinisterio(
    'Adicione uma regra para Vida e Ministério: Para oração, use apenas: Nilo Exemplo',
  );
  const comLista = regrasVidaMinisterio.compilarRegrasVidaMinisterio(comando.linhas, () => 1, anteriores);
  const { rankLifeMinistryCandidates: ranquear, requisitoParaParteVidaMinisterio: requisito } = sugestoesVida;
  for (const [slot, partTitle] of [['oracao_inicial', 'Oração Inicial'], ['oracao_final', 'Oração Final']]) {
    assert.deepEqual(ranquear({ slot, partTitle, publishers: publicadores, regras: anteriores }).map(pessoa => pessoa.id), [1, 2]);
    assert.equal(requisito(slot, partTitle, anteriores), 'Irmãos');
    assert.deepEqual(ranquear({ slot, partTitle, publishers: publicadores, regras: comLista }).map(pessoa => pessoa.id), [1]);
    assert.equal(requisito(slot, partTitle, comLista), 'Somente irmãos da lista cadastrada');
  }
});

test('regras de oração reconhecem grupos do cadastro e nomes adicionais na mesma frase', async () => {
  const mensagem = 'Crie uma regra para oração final e inicial em vida e ministerio: Pode todos os anciãos e servos e também o Nilo Exemplo, Tomás Exemplo e Bento Exemplo';
  const comando = regrasVidaMinisterio.interpretarRegrasVidaMinisterio(mensagem);
  const conversa = conversarSobreRegra(mensagem, comando);
  assert.match(conversa.texto, /Grupos do cadastro: anciãos e servos ministeriais/);
  assert.match(conversa.texto, /Nomes adicionais do cadastro: Nilo Exemplo, Tomás Exemplo, Bento Exemplo/);
  const confirmado = conversarSobreRegra('Sim', null, conversa.confirmacao);
  const preparar = consultas({}, 'prepararSugestoes');
  const resultado = await preparar({ query: async () => ({ rows: [
    { id: 1, nome_completo: 'Nilo Exemplo' }, { id: 2, nome_completo: 'Tomás Exemplo' }, { id: 3, nome_completo: 'Bento Exemplo' },
  ] }) }, permissoes, confirmado);
  assert.equal(resultado.sugestoes.length, 1);
  const [sugestao] = resultado.sugestoes;
  assert.deepEqual(sugestao.regra.tiposDoCadastro, ['anciao', 'servo_ministerial']);
  assert.deepEqual(JSON.parse(JSON.stringify(sugestao.publicadores)), { 'Nilo Exemplo': 1, 'Tomás Exemplo': 2, 'Bento Exemplo': 3 });
  const atual = { textos: [], listas: { oracao: { ids: ['99'] } } };
  const regras = regrasVidaMinisterio.compilarRegrasVidaMinisterio([sugestao], nome => sugestao.publicadores[nome], atual);
  const { isEligibleForLifeMinistrySlot: elegivel } = sugestoesVida;
  const selecionado = (id, privilegios = []) => elegivel({ id, sexo: 'Masculino', privilegios }, 'oracao_final', 'Oração Final', regras);
  assert.equal(selecionado(1), true);
  assert.equal(selecionado(8, ['anciao']), true);
  assert.equal(selecionado(9, ['servo_ministerial']), true);
  assert.equal(selecionado(9), false);
  assert.equal(selecionado(99), false);
  const combinadas = regrasVidaMinisterio.combinarPoliticasVidaMinisterio(regras, { listas: { oracao: { ids: ['8'] } } });
  assert.equal(elegivel({ id: 8, sexo: 'Masculino', privilegios: ['anciao'] }, 'oracao_final', 'Oração Final', combinadas), true);
  assert.equal(elegivel({ id: 1, sexo: 'Masculino' }, 'oracao_final', 'Oração Final', combinadas), false);

  const pioneiros = regrasVidaMinisterio.interpretarRegrasVidaMinisterio(
    'Adicione uma regra para Vida e Ministério: Para oração: pode todos os pioneiros regulares',
  );
  const regraDePioneiros = regrasVidaMinisterio.compilarRegrasVidaMinisterio(pioneiros.linhas, () => assert.fail('Não há nomes explícitos'));
  const cadastrado = campo => elegivel({ id: 9, sexo: 'Masculino', [campo]: ['pioneiro_regular'] }, 'oracao_inicial', 'Oração Inicial', regraDePioneiros);
  assert.equal(cadastrado('designacoes'), true);
  assert.equal(cadastrado('privilegios'), false);
});

test('prévia multi-semana de Vida e Ministério aplica regras, evita repetição consecutiva e gera edicao', async () => {
  const schedule = {
    weekDate: 'Semana',
    treasures: [{ title: 'Leitura da Bíblia (4 min)' }],
    ministry: [],
    living: [{ title: 'Estudo bíblico de congregação (30 min)' }],
  };
  const publicadores = [
    { id: 1, nome_completo: 'Ancião Um', nome_chamado: 'A1', sexo: 'Masculino', privilegios: ['anciao'] },
    { id: 2, nome_completo: 'Ancião Dois', nome_chamado: 'A2', sexo: 'Masculino', privilegios: ['anciao'] },
    { id: 3, nome_completo: 'Irmão Leitor', nome_chamado: 'L1', sexo: 'Masculino', privilegios: [] },
    { id: 4, nome_completo: 'Irmão Dois', nome_chamado: 'L2', sexo: 'Masculino', privilegios: [] },
  ];
  const regrasAtivas = {
    textos: ['Não repita publicadores em semanas seguidas', 'Presidente: A1, A2'],
    intervalo: true,
    listas: { presidente: { ids: ['1', '2'], sequencial: false } },
    exclusivos: {},
    bloqueios: {},
  };
  const consultar = consultas({
    lerRegrasVidaMinisterio: async () => regrasAtivas,
    listarExclusoes: async () => [],
  });
  const db = {
    async query(sql) {
      if (sql.includes('FROM reunioes_registro r')) {
        return {
          rows: [
            { id: 10, data: '2030-01-09', tipo: 'Meio de Semana', dados_json: schedule },
            { id: 11, data: '2030-01-16', tipo: 'Meio de Semana', dados_json: schedule },
          ],
        };
      }
      if (sql.includes('FROM designacoes_reuniao d')) return { rows: [] };
      if (sql.includes('FROM publicadores p')) return { rows: publicadores };
      assert.fail('Consulta inesperada: ' + sql);
    },
  };

  const resultado = await consultar(
    db,
    permissoes,
    { acao: 'vida_ministerio', inicio: '2030-01-01', fim: '2030-01-31' },
    '2030-01-07',
    { responsavelId: 5 },
  );
  assert.equal(resultado.previa.tipo, 'vida_ministerio');
  assert.ok(resultado.previa.vagas.some(v => v.reuniaoId === 10 && v.slot === 'presidente'));
  assert.ok(resultado.previa.vagas.some(v => v.reuniaoId === 11 && v.slot === 'presidente'));
  const pres1 = resultado.previa.vagas.find(v => v.reuniaoId === 10 && v.slot === 'presidente').publicadorId;
  const pres2 = resultado.previa.vagas.find(v => v.reuniaoId === 11 && v.slot === 'presidente').publicadorId;
  assert.notEqual(pres1, pres2);
  assert.ok(resultado.edicao.semanasVidaMinisterio);
  assert.ok(resultado.edicao.elegiveis['10:presidente'].includes(1));
});

test('o rodízio considera quem ficou sem parte e aplica exclusões gerais, bloqueios e funções exclusivas', async () => {
  const pessoa = (id, nome_completo, sexo = 'Masculino') => ({ id, nome_completo, sexo, privilegios: [] });
  const pessoas = [pessoa(1, 'Excluído'), pessoa(2, 'Bloqueado'), pessoa(3, 'Ana', 'Feminino'), pessoa(4, 'Beto'),
    pessoa(5, 'Caio'), { ...pessoa(6, 'Inativo'), nome_grupo: 'Inativos' }];
  const db = { query: async () => ({ rows: pessoas }) };
  const consultar = consultas({
    listarExclusoes: async (_db, id) => { assert.equal(id, 7); return [{ id: '1' }]; },
    lerRegrasVidaMinisterio: async () => ({ bloqueios: { 2: ['*'] }, exclusivos: { 3: ['ministerio_ajudante'] } }),
    getActiveAssignments: async (_db, filtro) => {
      assert.equal(filtro.origem, 'vida_ministerio');
      return [
        { publicador_id: 3, nome_parte: 'Comentários iniciais', data_reuniao: '2030-01-06', origem: 'vida_ministerio' },
        { publicador_id: 4, nome_parte: 'Leitura', data_reuniao: '2030-01-05', origem: 'vida_ministerio' },
        { publicador_id: 5, nome_parte: 'Leitura', data_reuniao: '2030-01-11', origem: 'vida_ministerio' },
      ];
    },
  });
  const hoje = '2030-01-07';
  const pedido = planejamento.pedidoDeAnalise('Quem está há mais tempo sem receber uma parte de Vida e Ministério?', hoje, []);
  const rodizio = await consultar(db, permissoes, pedido, hoje, { responsavelId: 7 });
  assert.match(rodizio.texto, /2 de 3/);
  assert.match(rodizio.texto, /Ana \| Sem registro \| — \| Ajudante \|/);
  assert.match(rodizio.texto, /Beto \| 05\/01\/2030/);
  assert.match(rodizio.texto, /Caio \| Sem registro \| 11\/01\/2030/);
  assert.doesNotMatch(rodizio.texto, /Excluído|Bloqueado|Inativo/);
  const filtro = planejamento.pedidoDeAnalise('Quem ficou sem parte nos últimos 90 dias?', hoje, []);
  const salvo = politica.codificarResposta('resultado protegido', filtro.acao, undefined, undefined, filtro);
  const livres = planejamento.pedidoDeAnalise('Oculte quem já tem uma próxima parte', hoje, [{ role: 'assistant', content: salvo }]);
  assert.equal(livres.dias, 90);
  const resposta = await consultar(db, permissoes, livres, hoje, { responsavelId: 7 });
  assert.match(resposta.texto, /Ana/);
  assert.doesNotMatch(resposta.texto, /Beto|Caio/);
  const semRegras = await consultar({}, permissoes, pedido, hoje, { responsavelId: null });
  assert.match(semRegras.texto, /verificar as exclusões/);
  assert.equal((await consultar({}, {}, pedido, hoje, { responsavelId: 7 })).texto, politica.consultaNaoPermitida);
});

test('a última parte de um homônimo não interfere no rodízio do outro', () => {
  const nomes = [1, 2].map(id => ({ id, nome_completo: 'José Lima', sexo: 'Masculino', privilegios: ['anciao'] }));
  const ordem = sugestoesVida.rankLifeMinistryCandidates({
    slot: 'presidente', partTitle: 'Presidente', publishers: nomes,
    history: [{ publicador_id: '1', nome_completo: 'José Lima', data_reuniao: '2030-01-01' }],
  });
  assert.deepEqual(ordem.map(item => [item.id, item.ultima_designacao]), [[2, null], [1, '2030-01-01']]);
});

test('a prévia usa o ID do homônimo escolhido e impede reintroduzir excluídos ou bloqueados na troca', async () => {
  const publicadores = ['José Lima', 'José Lima', 'Carlos', 'Beto', 'Paulo'].map((nome_completo, i) =>
    ({ id: i + 1, nome_completo, sexo: 'Masculino', privilegios: ['anciao'] }));
  const consultar = consultas({
    listarExclusoes: async () => [{ id: '3' }],
    lerRegrasVidaMinisterio: async () => ({ bloqueios: { 2: ['presidente'], 4: ['*'] } }),
  });
  const db = { async query(sql) {
    if (sql.includes('FROM reunioes_registro r')) return { rows: [{ id: 10, data: '2030-01-09', tipo: 'Meio de Semana',
      dados_json: { living: [{ title: 'Necessidades locais' }] } }] };
    if (sql.includes('FROM publicadores p')) return { rows: publicadores };
    if (sql.includes('FROM designacoes_reuniao d')) return { rows: [] };
    assert.fail(sql);
  } };
  const { previa, edicao } = await consultar(db, permissoes, { acao: 'vida_ministerio', inicio: '2030-01-09' }, '2030-01-07', { responsavelId: 7 });
  assert.equal(previa.vagas.find(v => v.slot === 'presidente').publicadorId, 1);
  assert.deepEqual(Array.from(edicao.elegiveis['10:presidente']), [1, 5]);
  assert.deepEqual(Array.from(edicao.motivos['10:presidente'].alternativas), [5]);
  assert.equal(edicao.publicadores.some(p => [3, 4].includes(p.id)), false);
  for (const publicadorId of [2, 3, 4]) {
    const mudanca = [{ reuniaoId: 10, slot: 'presidente', publicadorId }];
    assert.match(aplicarAlteracoesVidaMinisterio(previa, edicao, mudanca).erro, /indisponível/);
  }
});

test('a edição recebe até três designações anteriores de Vida e Ministério por publicador, incluindo opções de troca', async () => {
  const pessoa = (id, nome_completo) => ({ id, nome_completo, sexo: 'Masculino', privilegios: ['anciao'] });
  const publicadores = [pessoa(1, 'Ancião A'), pessoa(2, 'Ancião B')];
  const entrada = (id, data_reuniao, nome_parte, origem = 'vida_ministerio') => ({ publicador_id: id, data_reuniao, nome_parte, origem });
  const historico = [
    entrada(1, '2029-11-01', 'Parte antiga'),
    entrada(1, '2030-01-05', 'Joias espirituais'),
    entrada(1, '2030-01-10', 'Parte futura'),
    entrada(1, '2030-01-03', 'Presidente'),
    entrada(1, '2029-12-27', 'Estudo bíblico'),
    entrada(1, '2030-01-06', 'Parte cancelada'),
    { ...entrada(1, '2030-01-07', 'Cancelada na reunião'), reuniao_cancelada: true },
    entrada(2, '2030-01-05', 'Volante', 'privilegios_mecanicos'),
    entrada(2, '2029-12-27', 'Necessidades locais'),
  ];
  const consultar = consultas({
    getPublisherAssignments: async (_db, opcoes) => {
      assert.equal(opcoes.includeMeetingStatus, true);
      return historico;
    },
    withCalendarState: reuniao => ({ ...reuniao, cancelado: reuniao.data === '2030-01-06' }),
  });
  const db = { async query(sql) {
    if (sql.includes('FROM reunioes_registro r')) return { rows: [{ id: 10, data: '2030-01-09', tipo: 'Meio de Semana', dados_json: { living: [{ title: 'Necessidades locais' }] } }] };
    if (sql.includes('FROM publicadores p')) return { rows: publicadores };
    if (sql.includes('FROM designacoes_reuniao d')) return { rows: [] };
    assert.fail(`Consulta inesperada: ${sql}`);
  } };
  const { edicao } = await consultar(db, permissoes, { acao: 'vida_ministerio', inicio: '2030-01-09' }, '2030-01-07');
  assert.deepEqual(Array.from(edicao.elegiveis['10:presidente']), [1, 2]);
  assert.deepEqual(JSON.parse(JSON.stringify(edicao.historicoPorPublicador)), {
    1: [
      { data: '2030-01-05', parte: 'Joias espirituais' },
      { data: '2030-01-03', parte: 'Presidente' },
      { data: '2029-12-27', parte: 'Estudo bíblico' },
    ],
    2: [{ data: '2029-12-27', parte: 'Necessidades locais' }],
  });
});

test('Presidente pode assumir a oração inicial por escolha explícita, com as regras revalidadas na confirmação', async () => {
  const data = '2030-01-09';
  const pessoas = ['Perfil Titular', 'Perfil Presidente'].map((nome_completo, i) =>
    ({ id: i + 1, nome_completo, sexo: 'Masculino', privilegios: ['anciao'] }));
  const parte = { id: 'vida-51', publicador_id: 1, reuniao_id: 10, data_reuniao: data,
    nome_parte: 'Oração Inicial', origem: 'vida_ministerio' };
  const escala = [{ ...parte, id: 51, nome_completo: pessoas[0].nome_completo },
    ...['Presidente', 'Comentários Iniciais'].map((nome_parte, i) => ({
      ...parte, id: 52 + i, publicador_id: 2, nome_completo: pessoas[1].nome_completo, nome_parte,
    }))];
  const db = { async query(sql) {
    if (sql.includes('FROM reunioes_registro r')) return { rows: [{ id: 10, data, tipo: 'Meio de Semana', dados_json: {} }] };
    if (sql.includes('FROM designacoes_reuniao d')) return { rows: escala };
    if (sql.includes('FROM publicadores p')) return { rows: pessoas };
    assert.fail(sql);
  } };
  const regras = { listas: { oracao: { tiposDoCadastro: ['anciao', 'servo_ministerial'], ids: [] } } };
  const executar = consultas({ listarExclusoes: async () => [], lerRegrasVidaMinisterio: async () => regras });
  const plano = consultas({}, 'planoDaSubstituicao')(parte);
  const consultar = pedidoSubstituicao => executar(db, permissoes, plano, data,
    { responsavelId: 99, designacaoRecusada: parte, pedidoSubstituicao });
  const confirmar = () => consultar({ publicadorId: 2 });
  assert.equal((await consultar()).substituicao, undefined);
  assert.equal((await consultar({ tipo: 'escolher', nome: 'perfil presidente' })).substituicao.publicadorId, 2);
  assert.equal((await confirmar()).substituicao.slot, 'oracao_inicial');
  pessoas[1].privilegios = [];
  assert.equal((await confirmar()).substituicao, undefined);
  pessoas[1].privilegios = ['anciao'];
  escala.push({ ...escala[1], id: 54, nome_parte: 'Oração Final' });
  assert.equal((await confirmar()).substituicao, undefined);
  escala.pop();
  escala[0].nome_parte = 'Oração Final';
  assert.equal((await confirmar()).substituicao, undefined);
});

test('Muse e Assistente excluem publicador livre sem cargo do discurso de Tesouros, inclusive na escolha e revalidação', async () => {
  const data = '2030-01-09';
  const parte = 'Discurso fictício (10 min)';
  const pessoas = [
    ['Titular Fictício', ['anciao']], ['Livre Fictício', []], ['Ancião Fictício', ['anciao']], ['Servo Fictício', ['servo_ministerial']],
  ].map(([nome_completo, privilegios], i) => ({ id: i + 1, nome_completo, privilegios, sexo: 'Masculino' }));
  const designacao = { id: 'vida-51', publicador_id: 1, reuniao_id: 10, data_reuniao: data, nome_parte: parte,
    nome_completo: pessoas[0].nome_completo, origem: 'vida_ministerio', categoria: 'Vida e Ministério' };
  const db = { async query(sql) {
    if (sql.includes('FROM reunioes_registro r')) return { rows: [{ id: 10, data, tipo: 'Meio de Semana',
      dados_json: { treasures: [{ title: parte }], designacoes_slots: { 51: 'tesouro_0' } } }] };
    if (sql.includes('FROM designacoes_reuniao d')) return { rows: [{ ...designacao, id: 51 }] };
    if (sql.includes('FROM publicadores p')) return { rows: pessoas };
    if (sql.includes('SAVEPOINT sugestao_muse')) return {};
    if (sql.startsWith('UPDATE muse_piloto')) return { rows: [] };
    assert.fail(sql);
  } };
  let regrasAtivas = null;
  const executarConsultaAssistente = consultas({ listarExclusoes: async () => [], lerRegrasVidaMinisterio: async () => regrasAtivas });
  const planoDaSubstituicao = consultas({}, 'planoDaSubstituicao');
  const fonte = readFileSync(new URL('../app/lib/muse-substituicoes.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const { preparar, sugerirParaAvisoMuse } = vm.runInNewContext(fonte + '\n({ preparar, sugerirParaAvisoMuse })', {
    REFUSAL_ASSIGNMENT_TYPES: { vida_ministerio: designacao.categoria }, getUserAccess: async () => ({ permissions: permissoes }),
    ...politica, executarConsultaAssistente, planoDaSubstituicao, getRefusedAssignment: async () => designacao,
    responsavelDasRegrasDoAssistente: async () => 99,
  });
  const politicaMuse = { areasSugestao: [designacao.categoria], areasTroca: [designacao.categoria] };
  const aviso = await sugerirParaAvisoMuse(db, 99, designacao, data);
  assert.deepEqual(Array.from(aviso.alternativas).sort(), ['Ancião Fictício', 'Servo Fictício']);
  const pedido = { recusaId: 'recusa:1' };
  assert.equal((await preparar(db, 99, permissoes, pedido, data, true, {})).status, 403);
  const sugerir = async () => (await preparar(db, 99, permissoes, pedido, data, true, politicaMuse)).body;
  const lista = await sugerir();
  assert.match(lista.requisito, /Anciãos ou servos ministeriais/);
  assert.deepEqual(Array.from(lista.alternativas).sort(), ['Ancião Fictício', 'Servo Fictício']);
  assert.doesNotMatch(lista.texto, /Livre Fictício/);
  const invalida = await preparar(db, 99, permissoes, { ...pedido, substituto: 'Livre Fictício' }, data, false, politicaMuse);
  assert.equal(invalida.body.propostaId, undefined);
  assert.match(invalida.body.texto, /não está entre os candidatos/);
  const validar = publicadorId => executarConsultaAssistente(db, permissoes, planoDaSubstituicao(designacao), data,
    { responsavelId: 99, designacaoRecusada: designacao, pedidoSubstituicao: { publicadorId } });
  assert.equal((await validar(2)).substituicao, undefined);
  assert.equal((await validar(4)).substituicao.publicadorId, 4);
  pessoas[3].privilegios = [];
  assert.equal((await validar(4)).substituicao, undefined);
  regrasAtivas = { listas: { tesouros: { ids: ['2'] } } };
  assert.equal((await sugerir()).alternativas.length, 0);
});

test('substitutos de Vida e Ministério ranqueia candidatos elegíveis para a parte solicitada', async () => {
  let gravadas = [];
  let regra = null;
  let historicoExtra = [];
  const schedule = {
    treasures: [{ title: 'Leitura da Bíblia (4 min)' }],
    ministry: [],
    living: [],
  };
  const publicadores = [
    { id: 1, nome_completo: 'Ancião Atual', nome_chamado: 'A1', sexo: 'Masculino', privilegios: ['anciao'] },
    { id: 2, nome_completo: 'Leitor Antigo', nome_chamado: 'Beto', sexo: 'Masculino', privilegios: [] },
    { id: 3, nome_completo: 'Leitor Recente', nome_chamado: 'Caio', sexo: 'Masculino', privilegios: [] },
  ];
  const consultar = consultas({
    lerRegraDeSubstituicao: async () => regra,
    listarExclusoes: async () => [],
    getPublisherAssignments: async () => [
      { origem: 'vida_ministerio', publicador_id: 3, nome_completo: 'Leitor Recente', data_reuniao: '2030-01-02' },
      ...historicoExtra,
    ],
    withAssignmentResponses: async (_db, partes) => {
      assert.deepEqual(Array.from(partes, parte => parte.data_reuniao), ['2030-01-02', '2029-12-20', '2029-12-27']);
      return partes.map(parte => ({ ...parte, resposta: parte.publicador_id === 2 ? 'nao' : 'sem_resposta' }));
    },
  });
  const db = {
    async query(sql) {
      if (sql.includes('FROM reunioes_registro r')) {
        return { rows: [{ id: 10, data: '2030-01-09', tipo: 'Meio de Semana', dados_json: schedule }] };
      }
      if (sql.includes('FROM designacoes_reuniao d')) return { rows: gravadas };
      if (sql.includes('FROM publicadores p')) return { rows: publicadores };
      assert.fail('Consulta inesperada: ' + sql);
    },
  };

  const resultado = await consultar(
    db,
    permissoes,
    { acao: 'substitutos', categoria: 'vida_ministerio', privilegio: 'Leitura da Bíblia', inicio: '2030-01-09', fim: '2030-01-09' },
    '2030-01-07',
  );
  assert.equal(resultado.acao, 'vida_ministerio');
  assert.match(resultado.texto, /Substitutos para Leitura da Bíblia/);
  assert.match(resultado.texto, /\| 1 \| Beto \| Sem registro anterior \|/);
  assert.match(resultado.texto, /\| 2 \| Caio \| 02\/01\/2030 \|/);
  gravadas = [{ ...publicadores[0], id: 51, publicador_id: 1, reuniao_id: 10, data_reuniao: '2030-01-09', nome_parte: 'Leitura da Bíblia (4 min)' }];
  const recusa = await consultar(db, permissoes,
    { acao: 'substitutos', categoria: 'vida_ministerio', privilegio: 'Leitura da Bíblia (4 min)', inicio: '2030-01-09', fim: '2030-01-09' },
    '2030-01-07', { designacaoRecusada: { id: 'vida-51', publicador_id: 1, reuniao_id: 10 } });
  assert.match(recusa.texto, /Sugestão: \*\*Beto\*\*/);
  assert.doesNotMatch(recusa.texto, /Caio/);

  const revalidada = await consultar(db, permissoes,
    { acao: 'substitutos', categoria: 'vida_ministerio', privilegio: 'Leitura da Bíblia (4 min)', inicio: '2030-01-09', fim: '2030-01-09' },
    '2030-01-07', { designacaoRecusada: { id: 'vida-51', publicador_id: 1, reuniao_id: 10 }, pedidoSubstituicao: { publicadorId: 3 } });
  assert.equal(revalidada.substituicao.publicadorId, 3);

  const planoRecusa = { acao: 'substitutos', categoria: 'vida_ministerio', privilegio: 'Leitura da Bíblia (4 min)', inicio: '2030-01-09', fim: '2030-01-09' };
  const opcoes = { responsavelId: 42, designacaoRecusada: { id: 'vida-51', publicador_id: 1, reuniao_id: 10 } };
  regra = { exclusiva: false, ids: [1, 3] };
  assert.equal((await consultar(db, permissoes, planoRecusa, '2030-01-07', opcoes)).substituicao.publicadorId, 3);
  regra = { exclusiva: true, ids: [1, 3] };
  assert.equal((await consultar(db, permissoes, planoRecusa, '2030-01-07',
    { ...opcoes, pedidoSubstituicao: { tipo: 'escolher', nome: 'beto' } })).substituicao, undefined);
  regra = { exclusiva: true, ids: [1] };
  assert.match((await consultar(db, permissoes, planoRecusa, '2030-01-07', opcoes)).texto, /Não encontrei candidatos/);

  historicoExtra = [
    { data_reuniao: '2029-09-30' },
    { data_reuniao: '2029-12-13', reuniao_cancelada: true },
    { data_reuniao: '2029-12-20' },
    { data_reuniao: '2029-12-27' },
    { data_reuniao: '2030-01-09' },
  ].map(parte => ({ origem: 'vida_ministerio', publicador_id: 2, nome_completo: 'Leitor Antigo', ...parte }));
  regra = { exclusiva: false, ids: [], mesesRecentes: 3 };
  const porHistorico = await consultar(db, permissoes, planoRecusa, '2030-01-07', opcoes);
  assert.equal(porHistorico.substituicao.publicadorId, 3);
  assert.deepEqual(periodoRecenteDeSubstituicao('2028-05-31', 3), { inicio: '2028-02-29', ate: '2028-05-31' });
});

test('regras de Vida e Ministério salva bloco, pede desambiguação e renomeia título', async () => {
  const bloco = 'Insira estas regras para Vida e Ministério:\nNão repita publicadores em semanas seguidas\nPresidente: João, Pedro';
  const comando = regrasVidaMinisterio.interpretarRegrasVidaMinisterio(bloco);
  assert.equal(comando.operacao, 'regras-vida-ministerio');
  assert.equal(comando.linhas.length, 2);

  const pessoas = [
    { id: 1, nome_completo: 'João Silva', nome_chamado: 'João' },
    { id: 2, nome_completo: 'Pedro Alvares', nome_chamado: 'Pedro' },
    { id: 3, nome_completo: 'Pedro Costa', nome_chamado: 'Pedro' },
  ];
  let salva = null;
  const executar = consultas({ salvarRegrasVidaMinisterio: async (_db, _id, pol) => { salva = pol; } }, 'regra');
  const db = { query: async () => ({ rows: pessoas }) };

  const pendente = await executar(db, permissoes, 9, comando);
  assert.equal(pendente.confirmacao.operacao, 'regras-vida-ministerio');
  assert.match(pendente.texto, /Pedro Alvares, Pedro Costa/);

  const resposta = regrasVidaMinisterio.responderRegrasVidaMinisterio('Pedro é Pedro Costa', pendente.confirmacao);
  const concluido = await executar(db, permissoes, 9, resposta);
  assert.match(concluido.texto, /Salvei 2 regras de Vida e Ministério/);
  assert.deepEqual(salva.listas.presidente.ids, ['1', '3']);
  assert.equal(salva.intervalo, true);

  const edicao = regrasVidaMinisterio.interpretarEdicaoRegraVidaMinisterio("Troque 'Presidente' por 'Presidente da Reunião' nas minhas regras de Vida e Ministério");
  assert.equal(edicao.operacao, 'editar-titulo-regra-vida-ministerio');
  const renomeado = regrasVidaMinisterio.renomearTituloRegraVidaMinisterio(salva, edicao.de, edicao.para);
  assert.equal(renomeado.politica.textos[1], 'Presidente da Reunião: João, Pedro');
});

test('renomear uma regra aprovada mantém separadas as condições da regra legada', async () => {
  const texto = 'Presidente: João';
  const aprovada = { textos: [texto], listas: { presidente: { ids: ['1'] } } };
  const legada = { textos: ['Presidente: João, Pedro'], listas: { presidente: { ids: ['1', '2'] } } };
  let salva;
  const db = {
    async query(sql, params) {
      if (['CREATE', 'INSERT'].includes(sql.trim().split(/\s+/)[0])) return { rows: [] };
      if (sql.includes("to_regclass('assistente_regras_vida_ministerio')")) return { rows: [{ tabela: true }] };
      if (sql.includes('FROM assistente_regras_vida_ministerio')) {
        assert.deepEqual(params, [9]);
        return { rows: [{ politica: legada }] };
      }
      if (sql.includes('FROM assistente_regras_vm_congregacao')) return { rows: [{ politica: aprovada }] };
      assert.fail(sql);
    },
  };
  const ambiguo = await regrasVidaMinisterio.atualizarTituloRegraVidaMinisterio(db, 9, 42, 'Presidente', 'Presidente da Reunião');
  assert.match(ambiguo.erro, /mais de uma linha/);

  legada.textos = ['Presidente da Reunião: João, Pedro'];
  const consultar = db.query;
  db.query = async (sql, params) => {
    if (!sql.includes('UPDATE assistente_regras_vm_congregacao')) return consultar(sql, params);
    assert.equal(params[1], 42);
    salva = JSON.parse(params[0]);
    return { rows: [] };
  };
  const resultado = await regrasVidaMinisterio.atualizarTituloRegraVidaMinisterio(db, 9, 42, 'Presidente', 'Presidente da Reunião');
  assert.equal(resultado.erro, undefined);
  assert.deepEqual(salva, { ...aprovada, textos: ['Presidente da Reunião: João'] });
});

test('aceita as regras de cargos, preferência e exclusões escritas em linguagem natural', async () => {
  const comando = regrasVidaMinisterio.interpretarRegrasVidaMinisterio(`inclua essas regras em vida e ministerio:
- em Joias espirituais (10 min) use apenas Anciãos e Servos (de preferência Servos)
- Não use os publicadores João Silva, Ana Costa e Marcos Lima para nenhuma parte
- Estudos bíblico de congregação so use Anciãos`);
  assert.ok(comando.linhas.every(linha => linha.regra));

  const pessoas = [
    { id: 1, nome_completo: 'Ancião A', sexo: 'Masculino', privilegios: ['anciao'] },
    { id: 2, nome_completo: 'Servo B', sexo: 'Masculino', privilegios: ['servo_ministerial'] },
    { id: 3, nome_completo: 'João Silva', sexo: 'Masculino', privilegios: ['servo_ministerial'] },
    { id: 4, nome_completo: 'Ana Costa', sexo: 'Feminino', privilegios: [] },
    { id: 5, nome_completo: 'Marcos Lima', sexo: 'Masculino', privilegios: [] },
    { id: 6, nome_completo: 'Outro Irmão', sexo: 'Masculino', privilegios: [] },
  ];
  let salva;
  const executar = consultas({ salvarRegrasVidaMinisterio: async (_db, _id, politica) => { salva = politica; } }, 'regra');
  const resultado = await executar({ query: async () => ({ rows: pessoas }) }, permissoes, 9, comando);
  assert.match(resultado.texto, /Salvei 3 regras/);
  assert.deepEqual(salva.bloqueios, { 3: ['*'], 4: ['*'], 5: ['*'] });
  assert.deepEqual(salva.cargos.joias, { permitidos: ['anciao', 'servo_ministerial'], preferido: 'servo_ministerial' });
  assert.deepEqual(salva.cargos.estudo_dirigente.permitidos, ['anciao']);
  assert.equal(salva.cargos.estudo_leitor, undefined);

  const { isEligibleForLifeMinistrySlot: elegivel, rankLifeMinistryCandidates: ranquear } = sugestoesVida;
  assert.equal(elegivel(pessoas[5], 'oracao_final', 'Oração Final', salva), true);
  assert.equal(elegivel(pessoas[0], 'vida_0_2', 'Estudo Bíblico de Congregação', salva), true);
  assert.equal(elegivel(pessoas[5], 'vida_0_2', 'Estudo Bíblico de Congregação', salva), true);
  assert.equal(elegivel(pessoas[2], 'oracao_inicial', 'Oração Inicial', salva), false);
  assert.equal(elegivel(pessoas[3], 'ministerio_0_1', 'Iniciando Conversas', salva), false);
  assert.deepEqual(ranquear({ slot: 'tesouro_1', partTitle: 'Joias espirituais', publishers: pessoas, regras: salva }).map(p => p.id), [2, 1]);
  const escala = sugestoesVida.suggestLifeMinistryAssignments({
    schedule: { treasures: [{ title: 'Joias espirituais' }] }, publishers: pessoas,
    regras: salva, existing: { presidente: 'Outra pessoa' }, random: () => 0.9, priorizarPartesRestritas: true,
  });
  assert.equal(escala.tesouro_0, 'Servo B');
});

test('menções à leitura na descrição de Joias espirituais não mudam a elegibilidade da parte', async () => {
  const joias = '2. Joias espirituais (10 min). Que joias você encontrou na leitura da Bíblia desta semana?';
  const leitura = '3. Leitura da Bíblia (4 min): Isaías 10:1-12';
  const regras = { cargos: { joias: { permitidos: ['anciao', 'servo_ministerial'], preferido: 'servo_ministerial' } } };
  const publica = (id, nome_completo, privilegios = []) => ({ id, nome_completo, sexo: 'Masculino', privilegios });
  const irmao = publica(1, 'Publicador');
  const servo = publica(2, 'Servo', ['servo_ministerial']);
  const schedule = { treasures: [{ title: joias }, { title: leitura }] };
  assert.equal(regrasVidaMinisterio.grupoDoSlotVidaMinisterio('tesouro_0', joias), 'tesouros');
  assert.equal(sugestoesVida.isEligibleForLifeMinistrySlot(irmao, 'tesouro_0', joias, regras), false);
  const semServo = sugestoesVida.suggestLifeMinistryAssignments({ schedule, publishers: [irmao], regras, random: () => 0 });
  assert.equal(semServo.tesouro_0, '');

  const db = { async query(sql) {
    if (sql.includes('FROM reunioes_registro r')) return { rows: [{ id: 10, data: '2030-01-09', tipo: 'Meio de Semana', dados_json: schedule }] };
    if (sql.includes('FROM publicadores p')) return { rows: [irmao, servo] };
    if (sql.includes('FROM designacoes_reuniao d')) return { rows: [] };
    assert.fail(`Consulta inesperada: ${sql}`);
  } };
  const consultar = consultas({ lerRegrasVidaMinisterio: async () => regras });
  const { previa, edicao } = await consultar(db, permissoes, { acao: 'vida_ministerio', inicio: '2030-01-09' }, '2030-01-07');
  assert.equal(previa.vagas.find(vaga => vaga.slot === 'tesouro_0').publicadorId, 2);
  assert.deepEqual(Array.from(edicao.elegiveis['10:tesouro_0']), [2]);
  assert.equal(previa.vagas.find(vaga => vaga.slot === 'tesouro_1').publicadorId, 1);
});

test('novas regras de Vida e Ministério preservam as anteriores até uma substituição explícita', async () => {
  const pessoas = [{ id: 1, nome_completo: 'João Silva', nome_chamado: 'João' }, { id: 2, nome_completo: 'Pedro Luz', nome_chamado: 'Pedro' }];
  const db = { query: async () => ({ rows: pessoas }) };
  let salva;
  const executar = consultas({
    lerRegrasVidaMinisterioLegadas: async () => salva,
    salvarRegrasVidaMinisterio: async (_db, _id, regras) => { salva = regras; },
  }, 'regra');
  const enviar = texto => executar(db, permissoes, 9, regrasVidaMinisterio.interpretarRegrasVidaMinisterio(texto));
  await enviar('Inclua regras de Vida e Ministério:\nPresidente: João\nPara Joias Espirituais só use Anciãos e Servos.');
  await enviar('Adicione uma regra para Vida e Ministério: Presidente: Pedro');
  assert.deepEqual(salva.listas.presidente.ids, ['1', '2']);
  assert.deepEqual(salva.cargos.joias.permitidos, ['anciao', 'servo_ministerial']);
  await enviar('Adicione uma regra para Vida e Ministério: Para Joias Espirituais só use Anciãos.');
  assert.deepEqual(salva.cargos.joias.permitidos, ['anciao']);
  const conflito = await enviar('Adicione uma regra para Vida e Ministério: Para Joias Espirituais só use Servos.');
  assert.match(conflito.texto, /conflita/);
  assert.deepEqual(salva.cargos.joias.permitidos, ['anciao']);
  await enviar('Substitua as regras de Vida e Ministério: Presidente: Pedro');
  assert.deepEqual(salva.listas.presidente.ids, ['2']);
  assert.equal(salva.cargos, undefined);
});

test('confirmação de Vida e Ministério valida JWT, trocas e grava slots no banco', async () => {
  const previa = {
    tipo: 'vida_ministerio',
    inicio: '2030-01-07',
    fim: '2030-01-13',
    vagas: [
      { reuniaoId: 10, data: '2030-01-09', slot: 'presidente', parte: 'Presidente', publicadorId: 1, nome: 'A1', situacao: 'Sugestão' },
      { reuniaoId: 10, data: '2030-01-09', slot: 'oracao_inicial', parte: 'Oração Inicial', publicadorId: 2, nome: 'A2', situacao: 'Sugestão' },
    ],
  };
  const edicao = {
    ocupados: { '2030-01-07': [] },
    elegiveis: { '10:presidente': [1, 2], '10:oracao_inicial': [1, 2] },
    semanasVidaMinisterio: { '2030-01-07': [] },
  };
  const token = criarComprovanteVidaMinisterio(previa, 42);
  assert.ok(verificarComprovanteVidaMinisterio(token, 42));
  assert.equal(verificarComprovanteVidaMinisterio(token, 99), null);
  assert.equal(correspondePreviaVidaMinisterio(previa, verificarComprovanteVidaMinisterio(token, 42)), true);

  // Swap válida entre dois elegíveis
  const troca = aplicarAlteracoesVidaMinisterio(previa, edicao, [
    { reuniaoId: 10, slot: 'presidente', publicadorId: 2 },
    { reuniaoId: 10, slot: 'oracao_inicial', publicadorId: 1 },
  ]);
  assert.equal(troca.erro, undefined);
  assert.equal(troca.vagas.length, 2);

  // Duplicidade na mesma semana é rejeitada
  const duplicado = aplicarAlteracoesVidaMinisterio(previa, edicao, [
    { reuniaoId: 10, slot: 'presidente', publicadorId: 2 },
  ]);
  assert.match(duplicado.erro, /mais de uma designação na mesma semana/);

  // Gravação no banco atualiza designacoes_reuniao e designacoes_slots
  const queries = [];
  let proximoId = 901;
  const client = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes('FROM reunioes_registro')) {
        return { rows: [{ id: 10, data: '2030-01-09', tipo: 'Meio de Semana', cancelada: false }] };
      }
      if (sql.includes('FROM reunioes_config')) return { rows: [] };
      if (sql.includes('FROM eventos_especiais')) return { rows: [] };
      if (sql.includes('FROM reunioes_dados')) {
        return { rows: [{ dados_json: { weekDate: '7-13 de Janeiro', treasures: [], ministry: [], living: [] } }] };
      }
      if (sql.includes('FROM designacoes_reuniao')) return { rows: [] };
      if (sql.includes('INSERT INTO designacoes_reuniao')) return { rows: [{ id: proximoId++ }] };
      if (sql.includes('UPDATE reunioes_dados')) return { rows: [] };
      return { rows: [] };
    },
  };
  const gravou = await gravarAtribuicoesVidaMinisterio(client, troca.vagas);
  assert.equal(gravou, true);
  assert.ok(queries.some(q => q.sql.includes('INSERT INTO designacoes_reuniao')));
  const leitura = queries.find(q => q.sql.includes('FROM reunioes_dados'));
  assert.match(leitura.sql, /SELECT dados_json FROM reunioes_dados\s+WHERE data_reuniao = \$1/);
  const atualizacao = queries.find(q => q.sql.includes('UPDATE reunioes_dados'));
  assert.match(atualizacao.sql, /WHERE data_reuniao = \$3/);
  assert.deepEqual(atualizacao.params.slice(1), [10, '2030-01-09']);
  assert.deepEqual(Object.values(JSON.parse(atualizacao.params[0]).designacoes_slots).sort(),
    ['cantico_meio', 'comentarios_finais', 'comentarios_iniciais', 'oracao_inicial', 'presidente']);

  // Rota exige permissão designacoes_salvar
  const route = loadRoute('../../app/api/admin/assistente/confirmar-vida-ministerio/route.js', {
    Pool: class { async connect() { return { query: async () => ({ rows: [] }), release() {} }; } },
    getUserIdFromRequest: () => 42,
    getUserAccess: async () => ({ permissions: semSalvar }),
    isAllowed: controle.isAllowed,
    podeConsultar: politica.podeConsultar,
    verificarComprovanteVidaMinisterio,
    correspondePreviaVidaMinisterio,
    aplicarAlteracoesVidaMinisterio,
    gravarAtribuicoesVidaMinisterio,
    bloquearRegrasDoResponsavel: async () => {},
    executarConsultaAssistente: async () => ({ previa, edicao }),
    registerAuditLog: async () => {},
  });
  const negado = await route.POST({
    headers: new Headers({ 'content-length': '100' }),
    json: async () => ({ comprovante: token, alteracoes: [] }),
  });
  assert.equal(negado.status, 403);
});

test('prévia do Muse usa partes sem atribuição e respeita privilégios mecânicos da reunião', async () => {
  const registros = [
    [2, '2029-12-05', 'Mais antiga'],
    [2, '2029-12-12', 'Parte A'],
    [2, '2029-12-26', 'Parte C'],
    [2, '2029-12-19', 'Parte B'],
    [2, '2030-01-02', 'Parte cancelada', true],
    [2, '2030-01-02', 'Comentários finais'],
    [2, '2030-01-16', 'Parte de janeiro'],
    [2, '2030-02-06', 'Parte no mesmo dia'],
    [2, '2030-02-13', 'Parte futura'],
    [1, '2030-01-02', 'Histórico de outra pessoa'],
  ].map(([publicador_id, data_reuniao, nome_parte, reuniao_cancelada]) =>
    ({ publicador_id, data_reuniao, nome_parte, reuniao_cancelada, origem: 'vida_ministerio' }));
  const consultar = consultas({
    getPublisherAssignments: async () => registros,
    lerRegrasVidaMinisterio: async (_, id, opcoes) => {
      assert.equal(id, 7);
      assert.equal(opcoes.somenteLeitura, true);
      return null;
    },
    listarExclusoes: async () => [],
  });
  const data = '2030-02-06';
  const hoje = '2030-01-02';
  const db = { async query(sql, params) {
    assert.match(sql.trim(), /^SELECT/);
    if (sql.includes('FROM reunioes_registro r')) {
      assert.deepEqual(Array.from(params), [data, data]);
      return { rows: [{ id: 10, data, tipo: 'Meio de Semana', dados_json: { treasures: [{ title: 'Parte fictícia (10 min)' }] } }] };
    }
    if (sql.includes('FROM designacoes_reuniao d')) return { rows: [] };
    if (sql.includes('FROM reunioes_privilegios rp')) return { rows: [{ reuniao_id: 10, publicador_id: 1 }] };
    if (sql.includes('FROM publicadores p')) return { rows: ['Perfil Ocupado', 'Perfil Livre', 'Perfil Alternativo']
      .map((nome_completo, i) => ({ id: i + 1, nome_completo, sexo: 'Masculino', privilegios: ['anciao'] })) };
    assert.fail(sql);
  } };
  const resultado = await consultar(db, semSalvar, { acao: 'vida_ministerio', inicio: data, fim: data }, hoje,
    { responsavelId: 7, somenteLeitura: true });
  const proposta = bloquearReunioes => consultar(db, permissoes, { acao: 'vida_ministerio', inicio: data, fim: data }, hoje,
    { responsavelId: 7, somenteLeitura: true, proporEscala: true, bloquearReunioes });
  const { previa } = await proposta(false);
  assert.ok(previa.vagas.some(v => v.situacao === 'Sugestão'));
  assert.deepEqual((await proposta(true)).previa, previa);
  assert.deepEqual(Array.from(resultado.datas), [data]);
  assert.match(resultado.texto, /Parte fictícia/);
  assert.match(resultado.texto, /\n\n📅 \*Reunião de 06\/02\/2030\*\n\n🔹 \*Presidente — /);
  assert.doesNotMatch(resultado.texto, /•|####/);
  assert.match(resultado.texto, / — Perfil Livre\*\n\n📋 _Últimas designações_\n\n16\/01\/2030 · Parte de janeiro\n26\/12\/2029 · Parte C\n19\/12\/2029 · Parte B\n\n/);
  assert.match(resultado.texto, /Perfil Alternativo\*\n\n📋 _Últimas designações_\n\nSem designações anteriores registradas/);
  assert.doesNotMatch(resultado.texto, /Perfil Ocupado|Mais antiga|Parte A|Parte cancelada|Comentários finais|Parte no mesmo dia|Parte futura|Histórico de outra pessoa/);
  assert.doesNotMatch(JSON.stringify(previa), /Parte C/);
  assert.equal(resultado.edicao, undefined);
  assert.equal(resultado.previa, undefined);
});
