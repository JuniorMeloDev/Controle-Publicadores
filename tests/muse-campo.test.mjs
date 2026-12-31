import { consultarTerritorios, prepararTerritorio } from '../app/lib/assistente/territorios.js';
import test from 'node:test';
import assert from 'node:assert/strict';
import { planoMuse, escoposValidos } from '../app/lib/muse.js';
import { agendaCampoMuse, mapasTerritoriosMuse } from '../app/lib/muse-campo.js';
import { validarSaidaMuse } from '../app/lib/muse-saidas.js';
import { acessoMuse } from '../app/lib/muse-server.js';
import { recursosDisponiveis, recursosMuse, selecaoValida } from '../app/lib/muse-acessos.js';
import { GET } from '../app/muse-openapi.json/route.js';

const hoje = '2030-01-10';
const plano = dados => planoMuse({ inicio: '2030-01-01', fim: '2030-01-31', ...dados }, hoje);

test('agenda_campo aceita passado e futuro, dirigente e página, e rejeita filtros inválidos', () => {
  assert.deepEqual(plano({ operacao: 'agenda_campo' }),
    { acao: 'agenda_campo', inicio: '2030-01-01', fim: '2030-01-31', dirigente: undefined });
  assert.equal(plano({ operacao: 'agenda_campo', dirigente: 'Perfil Alfa' }).dirigente, 'Perfil Alfa');
  assert.equal(planoMuse({ operacao: 'agenda_campo', inicio: '2029-12-01', fim: '2029-12-31' }, hoje).acao, 'agenda_campo');
  for (const dados of [
    { operacao: 'agenda_campo', fim: '2030-03-05' },
    { operacao: 'agenda_campo', pagina: 0 },
    { operacao: 'agenda_campo', pagina: '2' },
    { operacao: 'agenda_campo', dirigente: '...' },
    { operacao: 'agenda_campo', dirigente: 'a'.repeat(101) },
    { operacao: 'agenda_campo', pessoa: 'Perfil Alfa' },
    { operacao: 'agenda_campo', tipo: 'Meio de Semana' },
  ]) assert.match(plano(dados).erro, /\?/);
  assert.equal(escoposValidos(['agenda_campo']), true);
});

test('agenda_campo aparece no OpenAPI 1.19.0 e nos recursos conforme a permissão', async () => {
  const spec = await (await GET(new Request('https://example.test/muse-openapi.json'))).json();
  assert.equal(spec.info.version, '1.19.0');
  const resposta = spec.paths['/api/muse/v1/consulta'].post.responses[200].content['application/json'].schema;
  assert.ok(!Object.hasOwn(resposta.properties, 'mapas'));
  assert.deepEqual(resposta.properties.formato.enum, ['bloco_codigo', 'texto_simples']);
  const operacoes = spec.paths['/api/muse/v1/consulta'].post.requestBody
    .content['application/json'].schema.oneOf;
  const agenda = operacoes.find(op => op.properties.operacao.enum[0] === 'agenda_campo');
  assert.deepEqual(agenda.required, ['operacao', 'inicio', 'fim']);
  assert.deepEqual(Object.keys(agenda.properties).sort(), ['dirigente', 'fim', 'incluirDistribuicao', 'inicio', 'operacao', 'pagina']);
  assert.ok(recursosMuse.agenda_campo);
  const conta = permissoes => ({ ativa: true, super_admin: false, permissoes, areas: [] });
  const comAcesso = conta({ pages: { assistente: true, designacoes: true }, actions: {} });
  const semDesignacoes = conta({ pages: { assistente: true }, actions: {} });
  assert.ok(recursosDisponiveis(comAcesso).includes('agenda_campo'));
  assert.ok(!recursosDisponiveis(semDesignacoes).includes('agenda_campo'));
});

function dbFalso(saidas, total = saidas.length) {
  const consultas = [];
  return {
    consultas,
    async query(sql, parametros) {
      consultas.push({ sql, parametros });
      if (sql.includes('count(*)')) return { rows: [{ total }] };
      if (sql.includes('FROM campo_saidas')) return { rows: saidas };
      if (sql.includes('campo_territorios')) return { rows: [{ id: 7, numero: 20 }, { id: 8, numero: 21 }] };
      if (sql.includes('FROM grupos')) return { rows: [{ id: 2, nome: 'Grupo 2' }] };
      throw new Error('consulta inesperada: ' + sql);
    },
  };
}

test('agendaCampoMuse monta a tabela das saídas salvas com paginação', async () => {
  const db = dbFalso([{
    id: 1, data: '2030-01-12', horario: '09:00', modalidade: 'territorio',
    grupos: [2], territorios: [7, 8], territorios_por_grupo: { 2: [7, 8] },
    dirigente_unico: true, local: 'Salão do Reino', dirigente: 'Perfil Alfa',
  }, {
    id: 2, data: '2030-01-13', horario: '15:00', modalidade: 'cartas',
    grupos: [], territorios: [], territorios_por_grupo: {}, dirigente_unico: true,
    local: null, dirigente: null,
  }], 201);
  const resultado = await agendaCampoMuse(db,
    { inicio: '2030-01-01', fim: '2030-01-31', dirigente: 'Perfil' }, 1);
  assert.deepEqual(resultado.saidas[0].territorios, [20, 21]);
  assert.deepEqual(resultado.saidas[0].grupos, ['Grupo 2']);
  assert.equal(resultado.saidas[0].id, 1);
  assert.match(resultado.texto, /### Agenda de campo · 01\/01\/2030 a 31\/01\/2030/);
  assert.match(resultado.texto, /\| Data \| Horário \| Saída \| Local \| Dirigente \| Território \|/);
  assert.match(resultado.texto, /\| 12\/01\/2030 \| 09:00 \| Território \| Salão do Reino \| Perfil Alfa \| Grupo 2: 20, 21 \|/);
  assert.match(resultado.texto, /\| 13\/01\/2030 \| 15:00 \| Cartas \| — \| A definir \| — \|/);
  assert.deepEqual(resultado.paginacao, { pagina: 1, paginas: 2, total: 201, proximaPagina: 2 });
  const busca = db.consultas.find(consulta => consulta.sql.includes('FROM campo_saidas') && !consulta.sql.includes('count'));
  assert.match(busca.sql, /LIKE ALL\(\$3::text\[\]\)/);
  assert.match(busca.sql, /OFFSET \$4/);
  assert.deepEqual(busca.parametros, ['2030-01-01', '2030-01-31', ['%perfil%'], 0]);
});

test('agendaCampoMuse informa período vazio sem inventar saídas', async () => {
  const resultado = await agendaCampoMuse(dbFalso([]),
    { inicio: '2030-01-01', fim: '2030-01-31' }, 1);
  assert.match(resultado.texto, /Nenhuma saída de campo salva na agenda no período de 01\/01\/2030 a 31\/01\/2030/);
  assert.deepEqual(resultado.paginacao, { pagina: 1, paginas: 1, total: 0, proximaPagina: null });
});

test('edição depende de agenda, permissão do app e escopo da chave', async () => {
  const conta = { ativa: true, areas: [], permissoes: { pages: { assistente: true, designacoes: true }, actions: {} } };
  const escopos = ['agenda_campo', 'editar_campo'];
  assert.equal(selecaoValida(escopos, recursosDisponiveis(conta)), false);
  conta.permissoes.actions.servico_campo_editar = true;
  assert.equal(selecaoValida(escopos, recursosDisponiveis(conta)), true);
  assert.equal(escoposValidos(['editar_campo']), false);
  assert.equal(escoposValidos(escopos), true);
  const acesso = await acessoMuse(null, { super_admin: true, escopos });
  assert.deepEqual(acesso.consultas, ['agenda_campo']);
  const spec = await (await GET(new Request('https://example.test/muse-openapi.json'))).json();
  assert.deepEqual(acesso.acoes, ['preparar','confirmar'].map(op => spec.paths['/api/muse/v1/campo/' + op].post.operationId));
});

test('edição parcial aceita limpar campos, exclusão exige somente o ID e criação limita semanas', () => {
  const criar = { acao: 'criar', data: hoje, horario: '09:00', modalidade: 'cartas' };
  assert.equal(validarSaidaMuse({ ...criar, semanas: 12 }), undefined);
  assert.equal(validarSaidaMuse({ acao: 'alterar', id: 1, local: null, dirigente: null, grupos: [], territorios: [] }), undefined);
  assert.equal(validarSaidaMuse({ acao: 'excluir', id: 1 }), undefined);
  for (const p of [{ ...criar, semanas: 13 }, { ...criar, id: 1 }, { acao: 'alterar', id: 2 },
    { acao: 'excluir' }, { acao: 'excluir', id: 1, data: hoje }, { ...criar, confirmar: true },
    { ...criar, dirigente_publicador_id: 9 }, { ...criar, grupos: [''] }, { ...criar, territorios: [0] }])
    assert.ok(validarSaidaMuse(p));
});

test('mapas por número independem de edição, agenda e período', async () => {
  const operacao = 'mapas_territorios';
  assert.deepEqual(planoMuse({ operacao, numeros: [4, 3, 4] }, hoje), { acao: operacao, numeros: [4, 3] });
  for (const numeros of [null, [], [0], [-1], [1.2], ['3'], [2147483648], Array(21).fill(1)])
    assert.ok(planoMuse({ operacao, numeros }, hoje).erro);
  assert.ok(planoMuse({ operacao, numeros: [1], token: 'extra' }, hoje).erro);
  const acesso = await acessoMuse(null, { super_admin: true, escopos: [operacao] });
  assert.deepEqual(acesso.consultas, [operacao]);
  assert.equal(acesso.acoes, undefined);
  const conta = { ativa: true, areas: [], permissoes: { pages: { assistente: true, designacoes: true }, actions: {} } };
  assert.ok(recursosDisponiveis(conta).includes(operacao));
  conta.permissoes.pages.designacoes = false;
  assert.ok(!recursosDisponiveis(conta).includes(operacao));
});

test('mapas preservam a ordem e só mostram links disponíveis e válidos', async () => {
  const token = 'x'.repeat(43);
  const mapa_url = 'https://maps.app.goo.gl/exemplo';
  const db = { query: async () => ({ rows: [
    { numero: 1, disponivel: true, mapa_share_token: token, mapa_url },
    { numero: 2, disponivel: false, mapa_share_token: token, mapa_url },
    { numero: 3, disponivel: true, mapa_share_token: 'invalido', mapa_url: 'https://maps.google.com.example.test/' },
    { numero: 4, disponivel: true, mapa_share_token: token, mapa_url: 'javascript:teste' },
  ] }) };
  const { mapas, texto } = await mapasTerritoriosMuse(db, [2, 1, 3, 4, 5], 'https://example.test/admin/');
  assert.deepEqual(mapas.map(m => m.numero), [2, 1, 3, 4, 5]);
  assert.ok(texto.includes('🧭 *TERRITÓRIO 1*\n🗺️ *MAPA DO TERRITÓRIO:*\nhttps://example.test/mapa-territorio/' + token));
  assert.equal(mapas[0].mapa, undefined);
  assert.equal(mapas[0].localizacao, mapa_url);
  assert.deepEqual(mapas[1], { numero: 1, mapa: 'https://example.test/mapa-territorio/' + token, localizacao: mapa_url });
  assert.equal(mapas[2].mapa, undefined);
  assert.equal(mapas[2].localizacao, undefined);
  assert.ok(mapas[3].mapa);
  assert.equal(mapas[3].localizacao, undefined);
  assert.match(mapas[4].aviso, /não encontrado/);
  assert.doesNotMatch(texto, /javascript|invalido|google\.com\.example/);
  for (const base of ['http://example.test', 'https://usuario@example.test', 'inválido']) {
    const parcial = await mapasTerritoriosMuse(db, [1], base);
    assert.ok(!parcial.texto.includes(token));
    assert.equal(parcial.mapas[0].localizacao, mapa_url);
  }
});

test('compartilhamento de saída usa um ID da agenda sem misturar números avulsos', () => {
  const operacao = 'mapas_territorios';
  assert.deepEqual(planoMuse({ operacao, saidaId: 42 }, hoje), { acao: operacao, saidaId: 42 });
  for (const saidaId of [null, 0, -1, '42', 1.5, 2147483648]) assert.ok(planoMuse({ operacao, saidaId }, hoje).erro);
  assert.ok(planoMuse({ operacao, saidaId: 42, numeros: [1] }, hoje).erro);
});

test('um mapa avulso com apenas o cartão já vem pronto para encaminhar', async () => {
  const token = 'z'.repeat(43);
  const db = { query: async () => ({ rows: [{ id: 1, numero: 9, disponivel: true, mapa_share_token: token }] }) };
  const { texto } = await mapasTerritoriosMuse(db, [9], 'https://example.test');
  assert.equal(texto, '🧭 *TERRITÓRIO 9*\n🗺️ *MAPA DO TERRITÓRIO:*\nhttps://example.test/mapa-territorio/' + token);
});

test('JJ separa consulta, resultado, transferência e lembrete de território', async () => {
  const operacao = 'territorios_campo';
  const escopos = [operacao, 'lembrar_campo'];
  assert.ok(escoposValidos(escopos));
  assert.equal(escoposValidos(['lembrar_campo']), false);
  const acesso = await acessoMuse({}, { super_admin: true, escopos });
  assert.deepEqual(acesso.consultas, [operacao]);
  assert.deepEqual(acesso.territorios, ['lembrar_campo']);
  assert.equal(plano({ operacao, visao: 'historico', numero: 14 }).numero, 14);
  assert.equal(plano({ operacao, visao: 'reservados' }).inicio, '2030-01-01');
  assert.ok(plano({ operacao, visao: 'historico' }).erro);
  assert.ok(plano({ operacao, visao: 'pendencias' }).erro);
  assert.ok(planoMuse({ operacao, visao: 'parciais', pagina: 0 }, hoje).erro);
  for (const resultado of ['parcial', 'nao_trabalhado']) {
    await assert.rejects(prepararTerritorio({}, { acao: 'resultado', numero: 14, resultado }, hoje), { status: 422 });
  }
});

test('lembrete coletivo inclui somente atrasados sem lembrete manual hoje', async () => {
  const ids = [12, 14, 16, 21];
  const tabelas = {
    campo_territorios: ids.map(id => ({ id, numero: id, ativo: true })),
    campo_saidas: [],
    campo_designacoes: ids.map(id => ({ id, territorio_id: id, publicador_id: 1, data_designacao: id === 12 ? hoje : '2030-01-08',
      lembrete_manual: id === 16 ? hoje : null })),
    campo_saida_resultados: [{ designacao_id: 21, territorio_id: 21, resultado: 'parcial', data: '2030-01-09' }],
    publicadores: [{ id: 1, nome: 'Pessoa teste' }],
  };
  const db = { query: async sql => ({ rows: tabelas[sql.match(/FROM (\w+)/)[1]] }) };
  const pedido = { acao: 'lembrar', todos: true };
  const previa = await prepararTerritorio(db, pedido, hoje);
  assert.deepEqual(previa.comandos.map(c => c.territorio_id), [14]);
  assert.match(previa.texto, /Pessoa teste/);
  await assert.rejects(prepararTerritorio(db, { ...pedido, numero: 14 }, hoje), { status: 422 });
  tabelas.campo_designacoes[2].lembrete_manual = null;
  assert.notEqual((await prepararTerritorio(db, pedido, hoje)).assinatura, previa.assinatura);
});

test('saída antiga sem entrega não aparece como atraso no histórico depois de uma conclusão', async () => {
  const tabelas = {
    campo_territorios: [{ id: 1, numero: 14, ativo: true, ultima_conclusao: '2030-01-09' }],
    campo_saidas: [{ id: 28, territorios: [1], data: '2029-10-31' }],
    campo_designacoes: [{ id: 199, territorio_id: 1, data_designacao: '2030-01-09', data_conclusao: '2030-01-09' }],
    campo_saida_resultados: [], publicadores: [],
  };
  const db = { query: async sql => ({ rows: tabelas[sql.match(/FROM (\w+)/)[1]] }) };
  const ler = async visao => (await consultarTerritorios(db, { visao, numero: 14 }, hoje)).texto;
  assert.match(await ler('situacao'), /Disponível/);
  const historico = await ler('historico');
  assert.match(historico, /Sem entrega vinculada/);
  assert.doesNotMatch(historico, /atrasado/);
});
