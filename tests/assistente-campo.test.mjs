import assert from 'node:assert/strict';
import test from 'node:test';
import { buildAllPermissions } from '../app/lib/access-control.js';
import { comprovanteDeCampo, executarPedidoDeCampo, pedidoDeCampo, prepararGravacaoDeCampo, verificarComprovanteDeCampo } from '../app/lib/assistente/campo.js';
import { mutateFieldService } from '../app/lib/field-service-server.js';
import { canAccessRoute } from '../app/lib/route-access.js';
import { guardarRegrasSetoriais, interpretarRegrasSetoriais, setoresComRegras } from '../app/lib/assistente/regras-setoriais.js';

const hoje = '2026-12-18';
const permissoes = buildAllPermissions();
const publicadores = [
  { id: 1, nome: 'Paulo César Lima' }, { id: 2, nome: 'Fabrício Costa' }, { id: 3, nome: 'Ives Silva' },
  { id: 4, nome: 'Júnior' }, { id: 5, nome: 'Juliano' }, { id: 6, nome: 'Davidson' }, { id: 7, nome: 'Denisson' },
];

function banco({ saidas = [], designacoes = [], textos = [] } = {}) {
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
    if (sql.startsWith('SELECT id, periodo')) return { rows: [{ id: 20, periodo: 'ambos' }] };
    if (sql.includes('FROM campo_territorios') && sql.includes('FOR SHARE')) return { rows: [{ id: 20, ativo: true }] };
    if (sql.includes('MAX(data_conclusao)')) return { rows: [{ territorio_id: 20, data: '2027-01-06' }] };
    if (sql.includes('FROM campo_saidas WHERE territorios &&')) return { rows: [{ data: '2027-01-05', territorios: [20] }] };
    if (sql.startsWith('INSERT')) return { rows: [{ id: ++inserts }] };
    return { rows: [] };
  } };
  const gravar = data => mutateFieldService(db, { entity: 'saidas', action: 'batch', intervalo: 10,
    records: [{ data, horario: '09:00', modalidade: 'territorio', territorios: [20] }] });
  await assert.rejects(gravar('2027-01-15'), error => error.status === 409);
  assert.equal(inserts, 0);
  assert.deepEqual((await gravar('2027-01-16')).ids, [1]);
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
