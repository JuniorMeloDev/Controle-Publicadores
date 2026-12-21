import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import { loadModule, loadRoute } from './helpers/load-source.mjs';
import { ordenarCandidatosDeSubstituicao, periodoRecenteDeSubstituicao } from '../app/lib/assistente/regras-substituicao.js';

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
  vm.runInContext(source + '\nglobalThis.consultar = executarConsultaAssistente; globalThis.regra = executarRegraPessoal;', context);
  return context[funcao];
}

test('pedidoDeVidaMinisterio resolve período mensal e intervalo de meses', () => {
  const mensal = planejamento.pedidoDeVidaMinisterio('Monte a escala de Vida e Ministério de março', '2030-01-07');
  assert.deepEqual(mensal, { simulacao: true, inicio: '2030-03-01', fim: '2030-03-31' });

  const intervalo = planejamento.pedidoDeVidaMinisterio('Simule Vida e Ministério de janeiro a fevereiro', '2029-12-10');
  assert.deepEqual(intervalo, { simulacao: true, inicio: '2030-01-01', fim: '2030-02-28' });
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

test('aceita as regras de cargos, preferência e exclusões escritas em linguagem natural', async () => {
  const comando = regrasVidaMinisterio.interpretarRegrasVidaMinisterio(`inclua essas regras em vida e ministerio:
- em Joias espirituais (10 min) use apenas Anciãos e Servos (de preferência Servos)
- Não use os publicadores João Silva, Ana Costa e Marcos Lima para nenhuma parte
- Para oração só use Anciãos e Servos.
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
  assert.match(resultado.texto, /Salvei 4 regras/);
  assert.deepEqual(salva.bloqueios, { 3: ['*'], 4: ['*'], 5: ['*'] });
  assert.deepEqual(salva.cargos.joias, { permitidos: ['anciao', 'servo_ministerial'], preferido: 'servo_ministerial' });
  assert.deepEqual(salva.cargos.estudo_dirigente.permitidos, ['anciao']);
  assert.deepEqual(salva.cargos.estudo_leitor.permitidos, ['anciao']);

  const { isEligibleForLifeMinistrySlot: elegivel, rankLifeMinistryCandidates: ranquear } = sugestoesVida;
  assert.equal(elegivel(pessoas[5], 'oracao_final', 'Oração Final', salva), false);
  assert.equal(elegivel(pessoas[0], 'vida_0_2', 'Estudo Bíblico de Congregação', salva), true);
  assert.equal(elegivel(pessoas[5], 'vida_0_2', 'Estudo Bíblico de Congregação', salva), false);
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
    lerRegrasVidaMinisterio: async () => salva,
    salvarRegrasVidaMinisterio: async (_db, _id, regras) => { salva = regras; },
  }, 'regra');
  const enviar = texto => executar(db, permissoes, 9, regrasVidaMinisterio.interpretarRegrasVidaMinisterio(texto));
  await enviar('Inclua regras de Vida e Ministério:\nPresidente: João\nPara oração só use Anciãos e Servos.');
  await enviar('Adicione uma regra para Vida e Ministério: Presidente: Pedro');
  assert.deepEqual(salva.listas.presidente.ids, ['1', '2']);
  assert.deepEqual(salva.cargos.oracao.permitidos, ['anciao', 'servo_ministerial']);
  await enviar('Adicione uma regra para Vida e Ministério: Para oração só use Anciãos.');
  assert.deepEqual(salva.cargos.oracao.permitidos, ['anciao']);
  const conflito = await enviar('Adicione uma regra para Vida e Ministério: Para oração só use Servos.');
  assert.match(conflito.texto, /conflita/);
  assert.deepEqual(salva.cargos.oracao.permitidos, ['anciao']);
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
  const client = {
    async query(sql, params) {
      queries.push({ sql, params });
      if (sql.includes('FROM reunioes_registro')) {
        return { rows: [{ id: 10, data: '2030-01-09', tipo: 'Meio de Semana', cancelada: false }] };
      }
      if (sql.includes('FROM reunioes_config')) return { rows: [] };
      if (sql.includes('FROM eventos_especiais')) return { rows: [] };
      if (sql.includes('FROM reunioes_dados')) {
        return { rows: [{ id: 50, dados_json: { weekDate: '7-13 de Janeiro', treasures: [], ministry: [], living: [] } }] };
      }
      if (sql.includes('FROM designacoes_reuniao')) return { rows: [] };
      if (sql.includes('INSERT INTO designacoes_reuniao')) return { rows: [{ id: 901 }] };
      if (sql.includes('UPDATE reunioes_dados')) return { rows: [] };
      return { rows: [] };
    },
  };
  const gravou = await gravarAtribuicoesVidaMinisterio(client, troca.vagas);
  assert.equal(gravou, true);
  assert.ok(queries.some(q => q.sql.includes('INSERT INTO designacoes_reuniao')));
  assert.ok(queries.some(q => q.sql.includes('UPDATE reunioes_dados') && typeof q.params[0] === 'string' &&
    (q.params[0].includes('"901":"oracao_inicial"') || q.params[0].includes('"901":"presidente"'))));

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
