import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAllPermissions } from '../app/lib/access-control.js';
import { codificarResposta } from '../app/lib/assistente/politica.js';
import { falhaDeInterpretacao } from '../app/lib/assistente/planejamento.js';
import { limitesDePrioridade } from '../app/lib/assistente/regras-setoriais.js';
import { comprovanteDeCampo, executarPedidoDeCampo, pedidoDeCampo, prepararGravacaoDeCampo, verificarComprovanteDeCampo } from '../app/lib/assistente/campo.js';
import { mutateFieldService } from '../app/lib/field-service-server.js';
import { canAccessRoute } from '../app/lib/route-access.js';
import { guardarRegrasSetoriais, interpretarRegrasSetoriais, setoresComRegras } from '../app/lib/assistente/regras-setoriais.js';

const hoje = '2026-12-18';
const permissoes = buildAllPermissions();

function continuarMetricas(pedido, frase) {
  const content = codificarResposta('resposta', pedido.acao, null, null, pedido);
  return pedidoDeCampo(frase, hoje, [{ role: 'assistant', content }]);
}

test('as métricas acompanham o território e o período apenas na conversa sobre campo', () => {
  const pedido = pedidoDeCampo('Me fale sobre o território 15 em outubro', hoje);
  assert.deepEqual(pedido, { acao: 'metricas-campo', modo: 'detalhe', numero: 15, inicio: '2026-10-01', fim: '2026-10-31' });
  assert.deepEqual(continuarMetricas(pedido, 'Quem trabalhou nele pela última vez?'), pedido);
  assert.equal(continuarMetricas(pedido, 'E antes disso?').posicao, 1);
  assert.deepEqual(continuarMetricas(pedido, 'Quais quadras ficaram pendentes?'), pedido);
  const comparar = continuarMetricas(pedido, 'Compare com o território 16');
  assert.deepEqual(comparar, { ...pedido, modo: 'comparar', segundo: 16 });
  assert.deepEqual(continuarMetricas(comparar, 'E no ano passado?'), { ...comparar, inicio: '2025-01-01', fim: '2025-12-31' });
  assert.deepEqual(continuarMetricas(pedido, 'E o 17?'), { ...pedido, numero: 17 });
  assert.equal(continuarMetricas(pedido, 'E as designações do Carlos em outubro?'), null);
  assert.equal(pedidoDeCampo('Quem trabalhou nele?', hoje), null);
  assert.equal(pedidoDeCampo('Quando o território 15 foi trabalhado?', hoje).acao, 'historico-campo');
});

test('a evolução mantém o mesmo corte entre meses, anos e grupos, inclusive em fevereiro', () => {
  const meses = pedidoDeCampo('Compare a cobertura dos territórios nos últimos 3 meses', '2026-01-07');
  assert.deepEqual(meses.periodos, [
    { inicio: '2025-11-01', fim: '2025-11-07' },
    { inicio: '2025-12-01', fim: '2025-12-07' },
    { inicio: '2026-01-01', fim: '2026-01-07' },
  ]);
  const anos = pedidoDeCampo('Compare a cobertura deste ano com o ano passado', '2024-02-29');
  assert.deepEqual(anos.periodos, [{ inicio: '2023-01-01', fim: '2023-02-28' }, { inicio: '2024-01-01', fim: '2024-02-29' }]);
  const fechados = pedidoDeCampo('Compare os territórios em dezembro de 2024 e janeiro de 2025', hoje);
  assert.deepEqual(fechados.periodos, [{ inicio: '2024-12-01', fim: '2024-12-31' }, { inicio: '2025-01-01', fim: '2025-01-31' }]);
  const grupos = continuarMetricas(fechados, 'E por grupo?');
  assert.equal(grupos.porGrupo, true);
  assert.deepEqual(grupos.periodos, fechados.periodos);
  assert.equal(continuarMetricas(grupos, 'Compare este ano com o ano passado').porGrupo, true);
  assert.equal(pedidoDeCampo('Cobertura dos territórios mês a mês em 2025', hoje).periodos.length, 12);
  const fevereiro = pedidoDeCampo('Cobertura dos territórios em fevereiro de 2025', hoje);
  assert.deepEqual(continuarMetricas(fevereiro, 'Compare com o mês passado').periodos,
    [{ inicio: '2025-01-01', fim: '2025-01-31' }, { inicio: '2025-02-01', fim: '2025-02-28' }]);
  assert.equal(pedidoDeCampo('Compare os territórios 15 e 16 em 2025', hoje).modo, 'comparar');
});

test('a previsão usa territórios distintos, mantém a meta e trata prazos e ciclos separadamente', async () => {
  const pedido = pedidoDeCampo('Quanto tempo falta para trabalharmos todos os territórios?', hoje);
  assert.equal(pedido.modo, 'previsao');
  assert.equal(pedido.prazo, '2027-01-15');
  const itens = [
    { total: 5, ultima: '2026-12-15' }, { total: 1, ultima: '2026-09-20' },
    { total: 0, ultima: null, aberto: true }, { total: 0, ultima: '2026-06-30' },
  ];
  const consultar = async p => (await executarPedidoDeCampo({ query: async () => ({ rows: itens }) }, permissoes, p, 7, hoje)).texto;
  const resposta = await consultar(pedido);
  assert.match(resposta, /2 de 4 territórios ativos/);
  assert.match(resposta, /18\/03\/2027/);
  assert.match(resposta, /após o prazo/);
  const meta = continuarMetricas(pedido, 'E para 75% em 6 semanas?');
  assert.equal(meta.meta, 75);
  assert.equal(meta.prazo, '2027-01-29');
  assert.match(await consultar(meta), /01\/02\/2027/);
  const novoPrazo = continuarMetricas(meta, 'E até 15/02/2027?');
  assert.equal(novoPrazo.meta, 75);
  assert.match(await consultar(novoPrazo), /dentro do prazo/);
  assert.match(await consultar(continuarMetricas(meta, 'E para 50%?')), /já foi atingida/);
  assert.match(await consultar(continuarMetricas(meta, 'E até 31/02/2027?')), /prazo futuro/);
  assert.match(await consultar(continuarMetricas(meta, 'E para 120%?')), /prazo futuro/);
  const ciclo = pedidoDeCampo('Quantos territórios por semana para cobrir todos a cada quatro meses?', hoje);
  assert.match(await consultar(ciclo), /4 territórios distintos.*18\/04\/2027/);
  assert.equal(continuarMetricas(meta, 'Qual a previsão do tempo para o serviço de campo?'), null);
});

test('sem ritmo recente, calcula a meta semanal sem inventar uma data ou acessar dados sem permissão', async () => {
  const pedido = pedidoDeCampo('Quantos territórios por semana para atingir 90% em 4 semanas?', hoje);
  const db = { query: async () => ({ rows: Array.from({ length: 50 }, () => ({ total: 0, ultima: null })) }) };
  const { texto } = await executarPedidoDeCampo(db, permissoes, pedido, 7, hoje);
  assert.match(texto, /45 territórios/);
  assert.match(texto, /Meta semanal de \*\*12 territórios/);
  assert.match(texto, /não há base para estimar/);
  assert.match((await executarPedidoDeCampo({}, {}, pedido, 7, hoje)).texto, /permissão/);
});

test('alertas distinguem esquecidos, entregas vencidas, repetições e saídas sem resultado', async () => {
  const pedido = pedidoDeCampo('Mostre os alertas de campo.', hoje);
  assert.equal(pedido.modo, 'alertas');
  const db = { query: async (sql, params) => {
    if (sql.includes('WITH historico')) return { rows: [
      { numero: 10, total: 0, ultima: '2026-08-01', aberto: false },
      { numero: 11, total: 0, ultima: null, aberto: true, entrega: '2026-11-17' },
      { numero: 12, total: 0, ultima: null, aberto: false },
      { numero: 13, total: 2, ultima: '2026-12-10', aberto: false },
      { numero: 14, total: 0, ultima: null, aberto: true, entrega: '2026-11-18' },
    ] };
    if (sql.includes('to_regclass')) return { rows: [{ tabela: true }] };
    if (sql.startsWith('SELECT setor')) return { rows: [{ setor: 'servico_campo', textos: ['Prioridade dos territórios: 20, 40, 80'] }] };
    assert.match(sql, /d.data_designacao < \$2::date/);
    assert.match(sql, /d.data_transferencia IS NULL AND d.data_devolucao IS NULL/);
    assert.match(sql, /r.territorio_id = t.id/);
    assert.deepEqual(params, ['2026-08-19', hoje]);
    return { rows: [{ data: '2026-12-15', horario: '08:30', numeros: [10, 12] }] };
  } };
  const { texto } = await executarPedidoDeCampo(db, permissoes, pedido, 7, hoje);
  assert.match(texto, /Sem histórico e sem entrega aberta \| 1 · 12/);
  assert.match(texto, /80 dias .*1 · 10/);
  assert.match(texto, /30 dias \| 1 · 11 \(31 dias\)/);
  assert.match(texto, /15\/12\/2026 às 08:30 · Territórios 10, 12/);
  assert.match(texto, /13 \(2 vezes\)/);
  assert.equal(continuarMetricas(pedido, 'Quais ficaram sem conclusão?').modo, 'faltam');
  assert.match((await executarPedidoDeCampo({}, {}, pedido, 7, hoje)).texto, /permissão/);
});

test('explica a situação atual do Opala com as datas exibidas e os limites cadastrados', async () => {
  const data = '2026-12-26';
  const grupo = pedidoDeCampo('me fale dos territorios do grupo opala?', data);
  const contexto = [{ role: 'assistant', content: codificarResposta('tabela', grupo.acao, null, null, grupo) }];
  const pergunta = 'o que significa a situação atual como "Atenção"?';
  const pedido = pedidoDeCampo(pergunta, data, contexto);
  assert.equal(pedido.explicar, 'Atenção');
  assert.deepEqual(pedido.grupos, ['opala']);
  assert.deepEqual(pedidoDeCampo(pergunta, data, [...contexto, { role: 'user', content: pergunta },
    { role: 'assistant', content: falhaDeInterpretacao }]), pedido);
  assert.equal(pedidoDeCampo(pergunta, data, []), null);
  assert.equal(pedidoDeCampo(pergunta, data, [...contexto, { role: 'assistant', content: 'Outro assunto' }]), null);
  const textos = [];
  const db = { query: async (sql, args) => {
    if (sql.startsWith('SELECT id, nome_grupo')) return { rows: [{ id: 8, nome_grupo: 'Opala' }] };
    if (sql.includes('to_regclass')) return { rows: [{ tabela: true }] };
    if (sql.startsWith('SELECT setor')) return { rows: [{ setor: 'servico_campo', textos }] };
    assert.equal(args[4], 8);
    return { rows: [
      { numero: 7, ultima: '2026-11-20', aberto: true, entrega: '2026-12-21', total: 4 },
      { numero: 11, ultima: '2026-11-04', total: 2 },
      { numero: 12, ultima: '2026-11-21', total: 4 },
    ] };
  } };
  const consultar = async p => (await executarPedidoDeCampo(db, permissoes, p, 7, data)).texto;
  const texto = await consultar(pedido);
  assert.match(texto, /31 a 60 dias/);
  assert.match(texto, /100% de cobertura/);
  assert.match(texto, /Território 11.*04\/11\/2026.*52 dias/);
  assert.match(texto, /Território 12.*21\/11\/2026.*35 dias/);
  assert.doesNotMatch(texto, /Território 7/);
  textos.push('Prioridade dos territórios: 40, 70, 100');
  const personalizado = await consultar(pedido);
  assert.match(personalizado, /41 a 70 dias/);
  assert.doesNotMatch(personalizado, /Território 12/);
  assert.match(await consultar(continuarMetricas(pedido, 'E em andamento?')), /Território 7.*21\/12\/2026/);
  assert.match(await consultar(continuarMetricas(pedido, 'O que significa a situação atual?')), /Urgente.*100 dias/);
  assert.match((await executarPedidoDeCampo({}, {}, pedido, 7, data)).texto, /permissão/);
});

test('um grupo pelo nome mostra só os seus territórios, preserva o filtro e não amplia uma busca desconhecida', async () => {
  const pedido = pedidoDeCampo('me fale dos territorios do grupo opala?', hoje);
  const consultas = [];
  const db = { query: async (sql, params) => {
    if (sql.startsWith('SELECT id, nome_grupo')) return { rows: [{ id: 19, nome_grupo: 'Opala' }, { id: 3, nome_grupo: 'Sárdio' }] };
    if (sql.includes('to_regclass')) return { rows: [] };
    assert.match(sql, /t.mapa_grupo_id = \$5/);
    consultas.push(params[4]);
    return { rows: params[4] === 19 ? [
      { numero: 10, total: 3, ultima: '2026-12-01' }, { numero: 12, total: 0, aberto: true },
    ] : [{ numero: 15, total: 1, ultima: '2026-11-02' }] };
  } };
  const consultar = async p => (await executarPedidoDeCampo(db, permissoes, p, 1, hoje)).texto;
  const texto = await consultar(pedido);
  assert.match(texto, /Territórios do grupo Opala/);
  assert.match(texto, /1\/2 cobertos \(50%\).*3 conclusões/);
  assert.match(texto, /10 \| 3 \| 01\/12\/2026/);
  assert.doesNotMatch(texto, /Sárdio/);
  const pendentes = await consultar(continuarMetricas(pedido, 'Quais ficaram sem conclusão?'));
  assert.match(pendentes, /12 \| 0 \| — \| Em andamento/);
  assert.doesNotMatch(pendentes, /10 \| 3/);
  assert.match(await consultar(continuarMetricas(pedido, 'E os do sardio?')), /grupo Sárdio/);
  assert.match(await consultar(continuarMetricas(pedido, 'E do grupo desconhecido?')), /Não encontrei/);
  assert.deepEqual(consultas, [19, 19, 3]);
  assert.deepEqual(continuarMetricas(pedido, 'Compare os últimos 3 meses').grupos, ['opala']);
  assert.deepEqual(pedidoDeCampo('Cobertura dos territórios por grupo nos últimos quatro meses', hoje).grupos, []);
  assert.deepEqual(pedidoDeCampo('Cobertura dos territórios do grupo Opala em outubro', hoje).grupos, ['opala']);
  assert.deepEqual(continuarMetricas(pedido, 'Compare os grupos Opala e Sárdio').grupos, ['opala', 'sardio']);
  assert.match((await executarPedidoDeCampo({}, {}, pedido, 1, hoje)).texto, /permissão/);
});

test('a comparação por grupo usa ativos, separa repetições, mostra variação e respeita permissões', async () => {
  const pedido = pedidoDeCampo('Compare a cobertura dos territórios por grupo em março e abril de 2025', hoje);
  const db = { query: async (sql, params) => {
    assert.deepEqual(params, [['2025-03-01', '2025-04-01'], ['2025-03-31', '2025-04-30'], true]);
    assert.match(sql, /d.data_conclusao BETWEEN p.inicio AND p.fim/);
    assert.match(sql, /WHERE t.ativo/);
    return { rows: [
      { indice: 1, grupo: 7, nome: 'Grupo 1', ativos: 4, cobertos: 1, total: 3 },
      { indice: 2, grupo: 7, nome: 'Grupo 1', ativos: 4, cobertos: 2, total: 2 },
      { indice: 1, grupo: null, nome: null, ativos: 2, cobertos: 2, total: 4 },
      { indice: 2, grupo: null, nome: null, ativos: 2, cobertos: 0, total: 0 },
    ] };
  } };
  const { texto } = await executarPedidoDeCampo(db, permissoes, pedido, 1, hoje);
  assert.match(texto, /Grupo 1 .*1\/4 \| 25% \| 3/);
  assert.match(texto, /2\/4 \| 50% \| 2 \| \+25 p.p./);
  assert.match(texto, /Sem grupo .*0% \| 0 \| -100 p.p./);
  assert.match(texto, /vínculos atuais/);
  const semAcesso = await executarPedidoDeCampo({}, { pages: { assistente: true } }, pedido, 1, hoje);
  assert.match(semAcesso.texto, /permissão/);
  const futuro = pedidoDeCampo('Compare a cobertura dos territórios em 2027 e 2028', hoje);
  assert.match((await executarPedidoDeCampo({}, permissoes, futuro, 1, hoje)).texto, /até hoje/);
});

test('a cobertura separa frequência e territórios distintos e não exige permissão de editar', async () => {
  const pedido = pedidoDeCampo('Cobertura dos territórios nos últimos quatro meses', hoje);
  assert.equal(pedido.inicio, '2026-08-19');
  const item = { total: 0, parciais: 0, sem_trabalho: 0, dias: 0, ciclos: 0 };
  const db = { query: async (sql, valores) => {
    assert.match(sql, /data_transferencia IS NULL/);
    assert.match(sql, /data_designacao <= \$3/);
    assert.deepEqual(valores, [pedido.inicio, hoje, hoje, null]);
    return { rows: [{ ...item, total: 2, ultima: '2026-11-20', aberto: true, dias: 30, ciclos: 1 },
      { ...item, total: 1, ultima: '2026-12-03' }, { ...item, parciais: 1 }, { ...item, sem_trabalho: 1 }] };
  } };
  const acesso = buildAllPermissions();
  acesso.actions.servico_campo_editar = false;
  const { texto } = await executarPedidoDeCampo(db, acesso, pedido, 1, hoje);
  assert.match(texto, /50%/);
  assert.match(texto, /repetições \| 3/);
  assert.match(texto, /Média entre conclusões \| 30 dias/);
  assert.match(texto, /Em andamento hoje \| 1/);
  assert.match(texto, /Resultados parciais \| 1/);
  assert.match((await executarPedidoDeCampo({}, {}, pedido, 1, hoje)).texto, /permissão/);
  const invalido = pedidoDeCampo('Cobertura dos territórios de 31/02/2026 a 01/03/2026', hoje);
  assert.match((await executarPedidoDeCampo({}, acesso, invalido, 1, hoje)).texto, /período válido/);
});

test('prioridade aplica limites personalizados, isola entregas em andamento e pagina', async () => {
  assert.deepEqual(limitesDePrioridade(), [30, 60, 90]);
  assert.equal(limitesDePrioridade('Prioridade dos territórios: 10, 9, 20'), null);
  const db = { query: async sql => {
    if (sql.includes('to_regclass')) return { rows: [{ tabela: true }] };
    if (sql.startsWith('SELECT setor')) return { rows: [{ setor: 'servico_campo', textos: ['Prioridade dos territórios: 2, 4, 6'] }] };
    return { rows: Array.from({ length: 17 }, (_, i) => ({ numero: i + 1, ativo: true,
      ultima: i ? '2026-12-' + String(18 - i).padStart(2, '0') : null, aberto: i === 16 })) };
  } };
  const pedido = pedidoDeCampo('Quais territórios precisam de atenção?', hoje);
  const lista = await executarPedidoDeCampo(db, permissoes, pedido, 1, hoje);
  assert.equal(lista.mais, true);
  assert.match(lista.texto, /Sem histórico/);
  assert.match(lista.texto, /4 \| Atenção/);
  assert.match(lista.texto, /6 \| Prioritário/);
  assert.match(lista.texto, /7 \| Urgente/);
  const pagina = await executarPedidoDeCampo(db, permissoes, continuarMetricas(pedido, 'Ver mais'), 1, hoje);
  assert.equal(pagina.mais, false);
  assert.match(lista.texto, /2 \| Recente/);
  assert.match(pagina.texto, /1 \| Recente/);
  assert.match(pagina.texto, /16 \| Em andamento/);
  const atraso = continuarMetricas(pedido, 'Quais estão há mais de 14 dias sem conclusão?');
  const atrasados = await executarPedidoDeCampo(db, permissoes, atraso, 1, hoje);
  assert.match(atrasados.texto, /2 de 17 ativos/);
  assert.doesNotMatch(atrasados.texto, /14 \| Urgente/);
});
const publicadores = [
  { id: 1, nome: 'Paulo César Lima' }, { id: 2, nome: 'Fabrício Costa' }, { id: 3, nome: 'Ives Silva' },
  { id: 4, nome: 'Júnior' }, { id: 5, nome: 'Juliano' }, { id: 6, nome: 'Davidson' }, { id: 7, nome: 'Denisson' },
];

function banco({ saidas = [], designacoes = [], textos = [], semTrabalho = [] } = {}) {
  const grupos = Array.from({ length: 6 }, (_, i) => ({ id: i + 10, nome: `Grupo ${i + 1}`,
    ativo: i < 5, superintendente_id: [1, 4, 5, 6, 7, 2][i] }));
  const territorios = grupos.map(grupo => ({ id: grupo.id, numero: grupo.id, mapa_grupo_id: grupo.id, ativo: true, periodo: 'ambos' }));
  territorios.push({ id: 20, numero: 20, ativo: true, periodo: 'ambos' });
  for (const territorio of territorios) {
    territorio.ultima_conclusao = designacoes.filter(row => row.territorio_id === territorio.id)
      .map(row => row.data_conclusao).filter(Boolean).sort().at(-1);
  }
  return { query: async sql => {
    if (sql.includes('to_regclass')) return { rows: [{ tabela: 'assistente_regras_setoriais' }] };
    if (sql.includes('SELECT setor, textos')) return { rows: [{ setor: 'servico_campo', textos }] };
    if (sql.includes('FROM publicadores')) return { rows: publicadores };
    if (sql.includes('FROM grupos')) return { rows: grupos };
    if (sql.includes('FROM campo_territorios')) return { rows: territorios };
    if (sql.includes('FROM campo_saidas')) return { rows: saidas };
    if (sql.includes('FROM campo_saida_resultados')) return { rows: semTrabalho };
    if (sql.includes('FROM campo_designacoes')) return { rows: designacoes };
    if (sql.includes('FROM campo_locais')) return { rows: [] };
    assert.fail(sql);
  } };
}

test('o calendário lê regras do chat, mantém datas salvas e reserva os territórios dos cinco grupos ativos', async () => {
  const db = banco({ textos: ['Terça: 09:00 | Ives | 1', 'Quarta: 08:00', 'Quinta: 08:00', 'Sábado: 08:30 | Júnior', 'Sexta: inativa'],
    saidas: [{ data: '2027-01-05', horario: '09:00', grupos: [], territorios: [] }],
    designacoes: [{ territorio_id: 10, data_designacao: '2026-12-29', data_conclusao: '2026-12-29' }] });
  const pedido = pedidoDeCampo('Monte a programação de campo do próximo mês.', hoje);
  const { previa } = await executarPedidoDeCampo(db, permissoes, pedido, 42, hoje);
  assert.equal(previa.grupos.length, 5);
  assert.deepEqual(previa.superintendentes, [1, 4, 5, 6, 7]);
  assert.equal(previa.intervalo, 10);
  assert.ok(!previa.rows.some(row => ['2027-01-01', '2027-01-05'].includes(row.data)));
  const primeiroSabado = previa.rows.find(row => row.data === '2027-01-02');
  assert.equal(primeiroSabado.dirigente_publicador_id, 4);
  assert.deepEqual(primeiroSabado.territorios, [11, 12, 13, 14]);
  const usosDoTerritorio10 = previa.rows.filter(row => row.territorios.includes(10));
  assert.ok(usosDoTerritorio10.length > 0 && usosDoTerritorio10[0].data >= '2027-01-08');
  assert.equal(previa.rows.find(row => row.data === '2027-01-12').dirigente_publicador_id, 3);
  assert.ok(previa.rows.some(row => row.territorios.includes(20)));
});

test('uma prévia mensal com poucos territórios distribui as sugestões pelas semanas', async () => {
  const pedido = pedidoDeCampo('Monte a programação de campo de janeiro de 2027 às 08:30.', hoje);
  const designacoes = [14, 15, 20].map(territorio_id => ({ territorio_id, data_designacao: '2026-12-10' }));
  const { previa } = await executarPedidoDeCampo(banco({ textos: ['Sábado: inativo'], designacoes }), permissoes, pedido, 42, hoje);
  const preenchidas = previa.rows.filter(row => row.territorios.length);
  for (const terca of ['2027-01-05', '2027-01-12', '2027-01-19', '2027-01-26']) {
    assert.ok(preenchidas.some(row => row.data === terca));
  }
  assert.equal(new Set(preenchidas.flatMap(row => row.territorios)).size, 4);
  assert.ok(previa.rows.every((row, i) => i === 0 || previa.rows[i - 1].data < row.data));
});

test('sugerir a programação pelo contexto de campo abre a prévia mensal com os dados cadastrados', async () => {
  const pergunta = 'sugira a programação para o proximo mes';
  const mensagens = [{ role: 'user', content: 'Adicione regras para Serviço de Campo:\nTerça: 08:30' }];
  assert.equal(pedidoDeCampo(pergunta, hoje), null);
  assert.equal(pedidoDeCampo(pergunta, hoje, [...mensagens, { role: 'user', content: 'Consulte Privilégios Mecânicos.' }]), null);
  assert.equal(pedidoDeCampo('não sugira a programação para o próximo mês', hoje, mensagens), null);
  const pedido = pedidoDeCampo(pergunta, hoje, mensagens);
  assert.deepEqual(pedido, { acao: 'planejar-campo', inicio: '2027-01-01', fim: '2027-01-31' });
  const { previa } = await executarPedidoDeCampo(banco({ textos: ['Terça: 08:30', 'Quarta: 08:30', 'Quinta: 08:30', 'Sábado: 08:30'] }),
    permissoes, pedido, 42, hoje);
  assert.equal(previa.tipo, 'campo');
  assert.deepEqual(previa.rows.find(row => row.data === '2027-01-02').territorios, [10, 11, 12, 13, 14]);
});

test('pedido individual reconhece dirigente e número do território e mantém os roteiros no chat geral', async () => {
  assert.equal(pedidoDeCampo('Escreva um roteiro de consideração de campo para amanhã.', hoje), null);
  const pedido = pedidoDeCampo('Cadastre uma consideração de campo na próxima terça com Paulo César às 09:00 e território 20.', hoje);
  const { previa } = await executarPedidoDeCampo(banco(), permissoes, pedido, 42, hoje);
  assert.equal(previa.rows[0].data, '2026-12-22');
  assert.equal(previa.rows[0].dirigente_publicador_id, 1);
  assert.deepEqual(previa.rows[0].territorios, [20]);
});

test('território vinculado a grupo aparece em uma saída de terça quando seu período permite', async () => {
  const pedido = pedidoDeCampo('Cadastre uma saída de campo na próxima terça às 09:00 e território 10.', hoje);
  const { previa } = await executarPedidoDeCampo(banco(), permissoes, pedido, 42, hoje);
  assert.deepEqual(previa.rows[0].territorios, [10]);
  assert.deepEqual(previa.rows[0].grupos, []);
  const comPendencia = await executarPedidoDeCampo(banco({ designacoes: [{ territorio_id: 10, data_designacao: '2026-12-12' }] }),
    permissoes, pedido, 42, hoje);
  assert.match(comPendencia.texto, /indisponível/);
});

test('uma nova linha pelo chat substitui só a configuração do mesmo dia naquela conta', async () => {
  const setor = setoresComRegras.find(item => item.id === 'servico_campo');
  const anterior = ['Terça: 09:00 | Paulo César | 1', 'Sábado: 08:30', 'Prepare uma consideração breve.'];
  let gravadas;
  const db = { query: async (sql, params) => {
    if (sql.includes('to_regclass')) return { rows: [{ tabela: 'assistente_regras_setoriais' }] };
    if (sql.startsWith('SELECT setor')) return { rows: [{ setor: setor.id, textos: anterior }] };
    assert.deepEqual(params.slice(0, 2), [42, setor.id]);
    gravadas = JSON.parse(params[2]);
    return { rows: [] };
  } };
  const comando = interpretarRegrasSetoriais('Adicione regras para Serviço de Campo:\nTerça-feira: 10:00 | Paulo César | 2');
  await guardarRegrasSetoriais(db, 42, setor, comando.textos, comando.substituir);
  assert.deepEqual(gravadas, [...anterior.slice(1), 'Terça-feira: 10:00 | Paulo César | 2']);
});

test('a confirmação vincula a prévia ao responsável e bloqueia um dirigente de sábado sem autorização', async t => {
  const anterior = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'teste-local-campo';
  t.after(() => { if (anterior === undefined) delete process.env.JWT_SECRET; else process.env.JWT_SECRET = anterior; });
  const pedido = pedidoDeCampo('Monte a agenda de campo de amanhã às 09:00.', hoje);
  const { previa } = await executarPedidoDeCampo(banco(), permissoes, pedido, 42, hoje);
  const token = comprovanteDeCampo(pedido, previa, 42);
  assert.equal(verificarComprovanteDeCampo(token, 99), null);
  const comprovante = verificarComprovanteDeCampo(token, 42);
  assert.equal(prepararGravacaoDeCampo(previa, comprovante, [{ indice: 0, dirigente: 2 }]).status, 422);
  assert.equal(prepararGravacaoDeCampo({ ...previa, intervalo: 11 }, comprovante, [{ indice: 0, dirigente: 4 }]).status, 409);
  assert.equal(prepararGravacaoDeCampo(previa, comprovante, [{ indice: 0, dirigente: 4 }]).records[0].dirigente_publicador_id, 4);
});

test('a faixa vem antes da frequência e a prévia mantém o dirigente configurado', async () => {
  const pedido = pedidoDeCampo('Monte a programação de campo na próxima terça.', hoje);
  const designacoes = [12, 13, 14, 15, 20].map(territorio_id => ({ territorio_id }));
  designacoes.push({ territorio_id: 10, data_conclusao: '2026-08-21' },
    { territorio_id: 10, data_conclusao: '2026-09-16' }, { territorio_id: 11, data_conclusao: '2026-10-08' });
  const textos = ['Terça: 08:30 | Ives | 1'];
  const sugerir = async () => (await executarPedidoDeCampo(banco({ designacoes, textos }), permissoes, pedido, 42, hoje)).previa;
  const padrao = await sugerir();
  assert.deepEqual(padrao.rows[0].territorios, [10]);
  assert.equal(padrao.territorios[0].faixa, 'Urgente');
  assert.equal(padrao.territorios[0].total, 2);
  textos.push('Prioridade dos territórios: 30, 60, 100');
  const personalizada = await sugerir();
  assert.deepEqual(personalizada.rows[0].territorios, [11]);
  assert.equal(personalizada.rows[0].dirigente_publicador_id, 3);
  assert.equal(personalizada.territorios[0].faixa, 'Prioritário');
  assert.equal(personalizada.territorios[0].total, 1);
});

test('saída passada não vira conclusão e a tentativa sem trabalho desempata até a próxima conclusão', async () => {
  const pedido = pedidoDeCampo('Monte a programação de campo na próxima terça às 08:30.', hoje);
  const designacoes = [12, 13, 14, 15, 20].map(territorio_id => ({ territorio_id }));
  designacoes.push({ territorio_id: 10, data_conclusao: '2026-10-02' }, { territorio_id: 11, data_conclusao: '2026-10-05' });
  const saidas = [{ data: '2026-12-01', territorios: [10, 11], grupos: [], horario: '08:30' }];
  const semTrabalho = [];
  const sugerir = async () => (await executarPedidoDeCampo(banco({ designacoes, saidas, semTrabalho }), permissoes, pedido, 42, hoje)).previa;
  assert.deepEqual((await sugerir()).rows[0].territorios, [10]);
  semTrabalho.push({ territorio_id: 11, data: '2026-12-01' });
  const tentativa = await sugerir();
  assert.deepEqual(tentativa.rows[0].territorios, [11]);
  assert.equal(tentativa.territorios[0].ultima, '2026-10-05');
  assert.equal(tentativa.territorios[0].semTrabalho, '2026-12-01');
  designacoes.push({ territorio_id: 11, data_conclusao: '2026-12-08' });
  assert.deepEqual((await sugerir()).rows[0].territorios, [10]);
  const explicito = await executarPedidoDeCampo(banco({ designacoes, saidas, semTrabalho }), permissoes, { ...pedido, numero: 11 }, 42, hoje);
  assert.equal(explicito.previa.territorios[0].semTrabalho, undefined);
});

test('uma reserva futura reduz repetições sem apagar o intervalo mínimo nem contar para cobertura', async () => {
  const pedido = pedidoDeCampo('Monte a programação de campo de janeiro de 2027 às 08:30.', hoje);
  const saidas = [{ data: '2027-01-27', territorios: [10], grupos: [], horario: '08:30' }];
  const textos = ['Quarta: inativa', 'Quinta: inativa', 'Sábado: inativo'];
  const { previa } = await executarPedidoDeCampo(banco({ saidas, textos }), permissoes, pedido, 42, hoje);
  assert.deepEqual(previa.rows.map(r => r.territorios[0]), [11, 12, 13, 14]);
  assert.ok(previa.territorios.every(t => t.total === 0 && t.faixa === 'Sem histórico'));
  const proxima = { ...pedido, inicio: '2027-01-26', fim: '2027-01-26', numero: 10 };
  const bloqueada = await executarPedidoDeCampo(banco({ saidas, textos }), permissoes, proxima, 42, hoje);
  assert.match(bloqueada.texto, /indisponível/);
});

test('a prévia repete um território no mês usando a última conclusão como referência', async () => {
  const pedido = pedidoDeCampo('Monte a programação de campo de janeiro de 2027 às 08:30.', hoje);
  const textos = ['Terça: inativa', 'Quarta: inativa', 'Quinta: inativa'];
  const designacoes = [11, 12, 13, 14, 15, 20].map(territorio_id => ({ territorio_id, data_designacao: '2026-12-10' }));
  designacoes.push({ territorio_id: 10, data_designacao: '2026-12-10', data_conclusao: '2026-12-25' });
  const { previa } = await executarPedidoDeCampo(banco({ textos, designacoes }), permissoes, pedido, 42, hoje);
  assert.deepEqual(previa.rows.filter(row => row.territorios.includes(10)).map(row => row.data), ['2027-01-09', '2027-01-23']);
});

test('a gravação aceita a repetição no mesmo mês a partir de dez dias da conclusão e da reserva', async () => {
  let inserts = 0;
  const db = { query: async sql => {
    if (sql.includes('FROM publicadores') && sql.includes('FOR SHARE')) return { rows: [{ id: 1 }] };
    if (sql.startsWith('SELECT id, periodo')) return { rows: [{ id: 20, periodo: 'ambos' }] };
    if (sql.includes('FROM campo_territorios') && sql.includes('FOR SHARE')) return { rows: [{ id: 20, ativo: true }] };
    if (sql.includes('MAX(data_conclusao)')) return { rows: [{ territorio_id: 20, data: '2027-01-06' }] };
    if (sql.includes('FROM campo_saidas WHERE territorios &&')) return { rows: [{ data: '2027-01-05', territorios: [20] }] };
    if (sql.startsWith('INSERT')) return { rows: [{ id: ++inserts }] };
    return { rows: [] };
  } };
  const gravar = data => mutateFieldService(db, { entity: 'saidas', action: 'batch', intervalo: 10,
    records: [{ data, horario: '09:00', dirigente_publicador_id: 1, modalidade: 'territorio', territorios: [20] }] });
  await assert.rejects(gravar('2027-01-15'), error => error.status === 409);
  assert.equal(inserts, 0);
  assert.deepEqual((await gravar('2027-01-16')).ids, [1]);
  assert.equal(inserts, 2);
});

test('consultar a agenda exige acesso a Designações e confirmar exige permissão para editar campo', async () => {
  const acesso = { permissions: { pages: { assistente: true, designacoes: true }, actions: {} } };
  const pedido = pedidoDeCampo('Consulte a agenda de campo deste mês.', hoje);
  const { texto } = await executarPedidoDeCampo(banco(), acesso.permissions, pedido, 42, hoje);
  assert.match(texto, /Nenhuma saída/);
  assert.equal(canAccessRoute(acesso, '/api/admin/assistente/confirmar-campo', 'POST'), false);
  assert.equal(canAccessRoute({ permissions: permissoes }, '/api/admin/assistente/confirmar-campo', 'POST'), true);
});

test('uma pergunta sobre a última vez em que o território foi trabalhado consulta a última conclusão', async () => {
  const pedido = pedidoDeCampo('qual foi a ultima vez que foi trabalhado o territorio 21', hoje);
  assert.deepEqual(pedido, { acao: 'historico-campo', numero: 21, limite: 1 });
  const db = { query: async (sql, params) => {
    assert.match(sql, /data_conclusao <= \$2::date/);
    assert.match(sql, /ORDER BY data DESC LIMIT \$3/);
    assert.deepEqual(params, [21, hoje, 1]);
    return { rows: [{ numero: 21, conclusoes: ['2026-12-01'] }] };
  } };
  const leitura = { pages: { assistente: true, designacoes: true } };
  const resultado = await executarPedidoDeCampo(db, leitura, pedido, 42, hoje);
  assert.equal(resultado.acao, 'historico-campo');
  assert.match(resultado.texto, /território 21.*01\/12\/2026/);
  const negado = await executarPedidoDeCampo({ query: () => assert.fail('Consulta sem acesso a Designações') },
    { pages: { assistente: true } }, pedido, 42, hoje);
  assert.equal(negado.texto, 'Você não tem permissão para essa consulta');
});

test('histórico distingue território ausente de território sem conclusões e oferece até três datas', async () => {
  const pedido = pedidoDeCampo('Mostre as três últimas conclusões do território nº 21.', hoje);
  assert.deepEqual(pedido, { acao: 'historico-campo', numero: 21, limite: 3 });
  for (const [rows, esperado] of [
    [[], /não foi encontrado/],
    [[{ numero: 21, conclusoes: [] }], /não tem uma conclusão registrada/],
    [[{ numero: 21, conclusoes: ['2026-12-01', '2026-11-01', '2026-10-01'] }], /01\/12\/2026\n- 01\/11\/2026\n- 01\/10\/2026/],
  ]) {
    const db = { query: async (_sql, params) => {
      assert.deepEqual(params, [21, hoje, 3]);
      return { rows };
    } };
    assert.match((await executarPedidoDeCampo(db, permissoes, pedido, 42, hoje)).texto, esperado);
  }
});

test('perguntas curtas mantêm o assunto e mudam apenas o território ou a quantidade de conclusões', () => {
  const mensagens = [{ role: 'user', content: 'qual foi a ultima vez que foi trabalhado o territorio 21' },
    { role: 'assistant', content: 'O território 21 ainda não tem uma conclusão registrada.' }];
  const ultima29 = { acao: 'historico-campo', numero: 29, limite: 1 };
  assert.deepEqual(pedidoDeCampo('a ultima do territorio 29', hoje, mensagens), ultima29);
  assert.deepEqual(pedidoDeCampo('e o 29?', hoje, mensagens), ultima29);
  mensagens.push({ role: 'user', content: 'e o 29?' });
  assert.deepEqual(pedidoDeCampo('e as três últimas?', hoje, mensagens), { ...ultima29, limite: 3 });
  mensagens.push({ role: 'user', content: 'Agora monte a escala de privilégios mecânicos.' });
  assert.equal(pedidoDeCampo('e o 30?', hoje, mensagens), null);
});

test('uma continuação de período mantém o tipo de agenda ou prévia de campo e seus filtros', () => {
  const mensagens = [{ role: 'user', content: 'Monte a programação de campo de janeiro de 2027 às 08:30.' }];
  assert.deepEqual(pedidoDeCampo('e em fevereiro?', hoje, mensagens), {
    acao: 'planejar-campo', inicio: '2027-02-01', fim: '2027-02-28', horario: '08:30',
  });
  assert.equal(pedidoDeCampo('e em março?', hoje, [{ role: 'user', content: 'Consulte Vida e Ministério.' }]), null);
});

test('consulta com “desse mes” retorna apenas as saídas do mês atual', async () => {
  const pedido = pedidoDeCampo('consulte a agenda de campo desse mes?', hoje);
  assert.deepEqual(pedido, { acao: 'agenda-campo', inicio: '2026-12-01', fim: '2026-12-31' });
  const saida = { horario: '09:00', modalidade: 'cartas', dirigente_publicador_id: 1 };
  const db = banco({ saidas: [{ ...saida, data: '2026-12-31' }, { ...saida, data: '2027-01-01' }] });
  const { texto } = await executarPedidoDeCampo(db, permissoes, pedido, 42, hoje);
  assert.match(texto, /01\/12\/2026 a 31\/12\/2026/);
  assert.match(texto, /31\/12\/2026 · 09:00 · Cartas/);
  assert.doesNotMatch(texto, /01\/01\/2027/);
  const proximo = pedidoDeCampo('Consulte a agenda de campo do próximo mês', hoje);
  assert.deepEqual(proximo, { acao: 'agenda-campo', inicio: '2027-01-01', fim: '2027-01-31' });
  const vazia = await executarPedidoDeCampo(banco(), permissoes, proximo, 42, hoje);
  assert.match(vazia.texto, /Nenhuma saída cadastrada no período de 01\/01\/2027 a 31\/01\/2027/);
});

test('acompanhamento de territórios distingue consulta, resultado, transferência e lembrete em lote', async () => {
  const pedir = texto => pedidoDeCampo(texto, hoje);
  assert.equal(pedir('Qual a situação do território 14?').visao, 'situacao');
  assert.equal(pedir('Histórico completo do território 14').visao, 'historico');
  assert.equal(pedir('Territórios disponíveis').visao, 'disponiveis');
  assert.equal(pedir('Territórios atrasados').visao, 'atrasados');
  assert.equal(pedir('Pendências de campo do Paulo').responsavel, 'paulo');
  assert.deepEqual(pedir('Registre o território 14 como parcial, falta a quadra 3').comando,
    { acao: 'resultado', resultado: 'parcial', numero: 14, observacoes: 'falta a quadra 3', data: hoje });
  assert.equal(pedir('Transfira o território 21 para Ana').comando.responsavel, 'ana');
  assert.deepEqual(pedir('Envie lembretes para todos os territórios atrasados').comando, { acao: 'lembrar', todos: true });
  assert.ok(!pedir('Não envie lembretes para todos os territórios atrasados')?.comando);
  assert.match((await executarPedidoDeCampo({}, {}, pedir('Marque o território 14 como concluído'), 7, hoje)).texto, /permissão/);
});
