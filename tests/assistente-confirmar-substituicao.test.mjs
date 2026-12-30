import test from 'node:test';
import assert from 'node:assert/strict';
import { loadRoute } from './helpers/load-source.mjs';
import * as politica from '../app/lib/assistente/politica.js';
import { addCalendarDays, calendarWeekStart } from '../app/lib/meeting-calendar.js';
import { substituirAtribuicaoMecanica } from '../app/lib/mechanical-assignment-save.js';
import { gravarAtribuicoesVidaMinisterio } from '../app/lib/life-ministry-save.js';
import { canAccessRoute } from '../app/lib/route-access.js';

const path = '/api/admin/assistente/confirmar-substituicao';
const conversaId = '00000000-0000-4000-8000-000000000001';
const ofertaId = '00000000-0000-4000-8000-000000000002';

function cenario({ vida = false, excecao = !vida, candidatoMudou = false, recusaMudou = false, falhaAuditoria = false } = {}) {
  const acao = vida ? 'vida_ministerio' : 'substitutos';
  const recusada = { id: vida ? 'vida-22' : 'mecanico-22', origem: vida ? 'vida_ministerio' : 'privilegios_mecanicos',
    publicador_id: 13, nome_parte: vida ? 'Leitura da Bíblia' : 'Indicador Interno', data_reuniao: '2030-01-09' };
  const substituicao = { reuniaoId: 7, publicadorId: 19, nome: 'Dani', excecao, ...(vida ? { slot: 'tesouro_0' } : { tipoId: 2 }) };
  const oferta = { ...substituicao, id: ofertaId, acao, data: recusada.data_reuniao, recusaId: '33', designacaoId: recusada.id };
  let resposta = politica.codificarResposta('Sugestão: **Dani**.', acao, undefined, undefined, { oferta });
  let pendente;
  const chamadas = [];
  const permissoes = { pages: { assistente: true, designacoes: true }, actions: { [vida ? 'designacoes_salvar' : 'privilegios_mecanicos_editar']: true } };
  const client = { release() {}, async query(sql, params) {
    chamadas.push({ sql, params });
    if (sql === 'COMMIT') resposta = pendente;
    if (sql === 'ROLLBACK') pendente = undefined;
    if (sql.startsWith('UPDATE assistente_mensagens')) {
      assert.deepEqual(Array.from(params).slice(0, 2), [conversaId, 10]);
      assert.equal(params[3], resposta);
      pendente = params[2];
      return { rowCount: 1 };
    }
    return { rows: [] };
  } };
  const gravacoes = [];
  const handler = loadRoute('../../app/api/admin/assistente/confirmar-substituicao/route.js', {
    ...politica, addCalendarDays, calendarWeekStart,
    Pool: class { connect() { return client; } },
    getUserIdFromRequest: () => 10,
    responsavelDasRegrasDoAssistente: async () => 3,
    getUserAccess: async () => ({ permissions: permissoes }),
    lerConversa: async (_client, userId, id) => {
      assert.equal(userId, 10);
      return id === conversaId ? { mensagens: [{ content: resposta, role: 'assistant' }] } : null;
    },
    bloquearRegrasDoResponsavel: async (_client, id) => assert.equal(id, 3),
    getRefusedAssignment: async (_client, userId, id) => {
      assert.equal(userId, 10);
      assert.equal(id, '33');
      assert.ok(chamadas.some(({ sql }) => sql.includes('FOR UPDATE')));
      return recusaMudou ? null : recusada;
    },
    planoDaSubstituicao: () => ({ inicio: recusada.data_reuniao }),
    executarConsultaAssistente: async (_client, _permissoes, _plano, _hoje, opcoes) => {
      assert.equal(opcoes.responsavelId, 3);
      assert.equal(opcoes.pedidoSubstituicao.publicadorId, 19);
      return { substituicao: candidatoMudou ? undefined : substituicao };
    },
    substituirAtribuicaoMecanica: async (_client, nova, antiga) => { gravacoes.push({ nova, antiga }); return true; },
    gravarAtribuicoesVidaMinisterio: async (_client, [vaga]) => { gravacoes.push({ vaga }); return true; },
    registerAuditLog: async (_client, registro) => {
      assert.equal(registro.details.excecao_intervalo, excecao);
      if (falhaAuditoria) throw new Error('Falha de auditoria.');
    },
  });
  return { permissoes, chamadas, gravacoes,
    oferta: () => politica.ofertaDeSubstituicao({ role: 'assistant', content: resposta }, permissoes),
    confirmar: campos => handler.POST({ json: async () => ({ conversaId, ofertaId, ...campos }) }),
  };
}

test('a confirmação da recusa mecânica exige a autorização explícita da exceção e só grava uma vez', async () => {
  const fixture = cenario();
  assert.equal(canAccessRoute({ permissions: fixture.permissoes }, path, 'POST'), true);
  assert.equal(canAccessRoute({ permissions: fixture.permissoes }, path, 'GET'), false);
  assert.equal((await fixture.confirmar()).status, 400);
  assert.equal(fixture.gravacoes.length, 0);
  assert.equal((await fixture.confirmar({ autorizarExcecao: true, publicadorId: 999 })).status, 200);
  assert.equal(fixture.gravacoes[0].nova.publicadorId, 19);
  assert.equal(fixture.chamadas.at(-1).sql, 'COMMIT');
  assert.equal(fixture.oferta().confirmada, true);
  assert.equal((await fixture.confirmar({ autorizarExcecao: true })).status, 200);
  assert.equal(fixture.gravacoes.length, 1);
});

test('a troca de Vida e Ministério exige a permissão de salvar e grava só a parte validada', async () => {
  const fixture = cenario({ vida: true });
  assert.equal(politica.podeConfirmarSubstituicao({ pages: fixture.permissoes.pages }, 'vida_ministerio'), false);
  assert.equal((await fixture.confirmar()).status, 200);
  assert.equal(fixture.gravacoes[0].vaga.publicadorId, 19);
  assert.equal(fixture.gravacoes[0].vaga.substituida.id, 'vida-22');
});

test('uma recusa alterada ou um candidato diferente impede a troca, e falha de auditoria reverte a confirmação', async () => {
  for (const fixture of [cenario({ recusaMudou: true }), cenario({ candidatoMudou: true })]) {
    assert.equal((await fixture.confirmar({ autorizarExcecao: true })).status, 409);
    assert.equal(fixture.gravacoes.length, 0);
    assert.equal(fixture.chamadas.at(-1).sql, 'ROLLBACK');
  }
  const falha = cenario({ falhaAuditoria: true });
  assert.equal((await falha.confirmar({ autorizarExcecao: true })).status, 500);
  assert.equal(falha.oferta().confirmada, undefined);
  assert.equal(falha.chamadas.at(-1).sql, 'ROLLBACK');
  const foraDaConta = cenario();
  assert.equal((await foraDaConta.confirmar({ conversaId: ofertaId })).status, 404);
  assert.equal(foraDaConta.gravacoes.length, 0);
});

test('a troca mecânica substitui a vaga exata e sincroniza a coluna legada', async () => {
  const chamadas = [];
  const db = { query: async (sql, params) => { chamadas.push({ sql, params }); return { rowCount: 1 }; } };
  assert.equal(await substituirAtribuicaoMecanica(db, { reuniaoId: 7, tipoId: 2, publicadorId: 19 },
    { id: 'mecanico-22', publicador_id: 13, nome_parte: 'Indicador Interno' }), true);
  assert.deepEqual(chamadas[0].params, ['22', 7, 2, 13]);
  assert.deepEqual(chamadas[1].params, [7, 2, 19]);
  assert.match(chamadas[2].sql, /SET indicador_interno_id/);
});

test('a troca de Vida e Ministério preserva o vínculo da parte ao gerar a nova designação', async () => {
  const chamadas = [];
  const schedule = { treasures: [{ title: 'Leitura da Bíblia' }], designacoes_slots: { 22: 'tesouro_0' } };
  const db = { async query(sql, params) {
    chamadas.push({ sql, params });
    if (sql.startsWith('DELETE')) return { rowCount: 1 };
    if (sql.includes('FROM reunioes_registro')) return { rows: [{ id: 7, data: '2030-01-09', tipo: 'Meio de Semana' }] };
    if (sql.includes('FROM reunioes_dados')) return { rows: [{ dados_json: schedule }] };
    if (sql.includes('FROM designacoes_reuniao')) return { rows: [{ id: 22, publicador_id: 13, nome_parte: 'Leitura da Bíblia', descricao_semana: 'Semana original' }] };
    if (sql.startsWith('INSERT')) return { rows: [{ id: 23 }] };
    return { rows: [], rowCount: 1 };
  } };
  const feita = await gravarAtribuicoesVidaMinisterio(db, [{
    reuniaoId: 7, slot: 'tesouro_0', publicadorId: 19, substituida: { id: 'vida-22', publicador_id: 13 },
  }]);
  assert.equal(feita, true);
  assert.deepEqual(chamadas.find(c => c.sql.startsWith('DELETE')).params, [22, 13]);
  assert.deepEqual(chamadas.find(c => c.sql.startsWith('INSERT')).params, [19, '2030-01-09', 'Semana original', 'Leitura da Bíblia', 7]);
  assert.deepEqual(JSON.parse(chamadas.at(-1).params[0]).designacoes_slots, { 23: 'tesouro_0' });
});

test('a troca de presidente sincroniza comentários e cântico, cria a parte que falta e preserva as orações', async () => {
  const schedule = { openingComments: 'Comentários Iniciais (1 min)', middleSong: 'Cântico 42',
    finalComments: 'Comentários Finais (3 min)', designacoes_slots: {
      1: 'presidente', 2: 'comentarios_iniciais', 3: 'comentarios_finais', 4: 'oracao_inicial', 5: 'oracao_final',
    } };
  const anteriores = ['Presidente', schedule.openingComments, schedule.finalComments, 'Oração Inicial', 'Oração Final']
    .map((nome_parte, i) => ({ id: i + 1, nome_parte, publicador_id: i === 4 ? 32 : 13 }));
  const removidas = [];
  const inseridas = [];
  let salvo;
  const db = { async query(sql, params) {
    if (sql.includes('FROM reunioes_registro')) return { rows: [{ id: 7, data: '2030-01-09', tipo: 'Meio de Semana' }] };
    if (sql.includes('FROM reunioes_dados')) return { rows: [{ dados_json: schedule }] };
    if (sql.startsWith('DELETE')) { removidas.push(params[0]); return { rowCount: 1 }; }
    if (sql.includes('FROM designacoes_reuniao')) return { rows: anteriores };
    if (sql.startsWith('INSERT')) {
      inseridas.push([params[0], params[3]]);
      return { rows: [{ id: 10 + inseridas.length }] };
    }
    if (sql.includes('UPDATE reunioes_dados')) salvo = JSON.parse(params[0]);
    return { rows: [] };
  } };
  const trocar = () => gravarAtribuicoesVidaMinisterio(db, [{
    reuniaoId: 7, slot: 'presidente', publicadorId: 19, substituida: { id: 'vida-1', publicador_id: 13 },
  }]);
  assert.equal(await trocar(), true);
  assert.deepEqual(removidas, [1, 2, 3]);
  assert.deepEqual(inseridas, [[19, 'Presidente'], [19, schedule.openingComments], [19, schedule.finalComments], [19, schedule.middleSong]]);
  assert.deepEqual(salvo.designacoes_slots, { 4: 'oracao_inicial', 5: 'oracao_final', 11: 'presidente',
    12: 'comentarios_iniciais', 13: 'comentarios_finais', 14: 'cantico_meio' });
  schedule.participantes_externos = [{ parte_id: 'cantico_meio' }];
  assert.equal(await trocar(), false);
  assert.equal(inseridas.length, 4);
});
