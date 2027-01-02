import { dadosPdfMuse, gerarPdfMuse } from '../app/lib/muse-pdf.js';
import { agendaCampoMuse, mapasTerritoriosMuse, mensagemSaidaMuse } from '../app/lib/muse-campo.js';
import { fieldTerritoryResponsible } from '../app/lib/field-territory-responsibility.js';
import * as campoModelo from '../app/lib/field-service.js';
import { fieldError, mutateFieldService, readFieldService } from '../app/lib/field-service-server.js';
import { generateFieldSchedule } from '../app/lib/field-planner.js';
import { prioridadeDosTerritorios } from '../app/lib/assistente/campo.js';
import { responsavelDasRegrasDoAssistente } from '../app/lib/assistente/regras.js';
import * as regrasSetoriais from '../app/lib/assistente/regras-setoriais.js';
import { meetingVisitors, validateMeetingVisitors } from '../app/lib/meeting-visitors.js';
import { getCalendarContext, withCalendarState } from '../app/lib/meeting-calendar-service.js';
import { gravarAtribuicoesVidaMinisterio } from '../app/lib/life-ministry-save.js';
import * as planejados from '../app/lib/muse-acessos.js';
// Executar com node --env-file=.env.local tests/muse.integration.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { randomBytes, randomUUID } from 'node:crypto';
import * as politica from '../app/lib/assistente/politica.js';
import * as calendar from '../app/lib/meeting-calendar.js';
import { buildAllPermissions } from '../app/lib/access-control.js';
import { substituirAtribuicaoMecanica } from '../app/lib/mechanical-assignment-save.js';
import { dateKey } from '../app/lib/alerts.js';
import pg from 'pg';
import vm from 'node:vm';
import { REFUSAL_ASSIGNMENT_TYPES, refusalRecipientCondition } from '../app/lib/assignment-refusal-responsibles.js';
import { assignmentVersion, recordAssignmentResponse } from '../app/lib/assignment-response.js';
import { loadRoute } from './helpers/load-source.mjs';
import * as muse from '../app/lib/muse.js';
import * as server from '../app/lib/muse-server.js';

const db = new pg.Client({ connectionTimeoutMillis: 10000, query_timeout: 10000,
  connectionString: process.env.POSTGRES_URL_NON_POOLING || process.env.POSTGRES_URL.replace('-pooler.', '.') });
await db.connect();
try {
  await db.query('SET search_path TO pg_temp');
  await db.query('CREATE TEMP TABLE acessos_app(publicador_id int PRIMARY KEY, super_admin boolean)');
  await db.query('INSERT INTO acessos_app VALUES (1,true), (2,false)');
  await db.query('CREATE TEMP TABLE publicadores(id int PRIMARY KEY, grupo_id int, nome_chamado text, nome_completo text)');
  const sql = readFileSync(new URL('../scripts/sql/adicionar-muse.sql', import.meta.url), 'utf8').replaceAll('CREATE TABLE', 'CREATE TEMP TABLE');
  await db.query(sql);
  await db.query('UPDATE acessos_app SET super_admin = true');
  await db.query(sql);
  let id = 1;
  const fonte = readFileSync(new URL('../app/lib/assignment-refusals.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const ativas = [{ versao: 'ativa' }];
  const getRefusalUpdates = vm.runInNewContext(fonte + '\ngetRefusalUpdates', {
    REFUSAL_ASSIGNMENT_TYPES, refusalRecipientCondition, assignmentVersion: item => item.versao ?? assignmentVersion(item),
    getActiveAssignments: async () => ativas,
  });
  const deps = {
    ...server, ...muse, agendaCampoMuse,
    mensagemSaidaMuse: (client, id) => mensagemSaidaMuse(client, id, 'https://example.test'),
    mapasTerritoriosMuse: (client, numeros) => mapasTerritoriosMuse(client, numeros, 'https://example.test'),
    randomBytes, getUserIdFromRequest: () => id, getRefusalUpdates,
    poolMuse: { connect: async () => ({ query: db.query.bind(db), release() {} }) },
    executarConsultaAssistente: async (client, permissoes, plano) => {
      assert.equal((await client.query('SHOW transaction_read_only')).rows[0].transaction_read_only, 'on');
      assert.equal(permissoes.actions.s21_visualizar, false);
      assert.ok(['designacoes', 'assistencia'].includes(plano.acao));
      return { texto: 'Resultado [Escala](/admin/designacoes?highlight=1)', interno: true };
    },
  };
  const admin = loadRoute('../../app/api/admin/muse/route.js', deps);
  const api = loadRoute('../../app/api/muse/v1/consulta/route.js', deps);
  const req = (method, dados, chave) => new Request('https://example.test/', { method, headers: {
    'Content-Type': 'application/json', 'X-Muse-Config': '1', Authorization: 'Bearer ' + chave,
  }, body: JSON.stringify(dados) });
  const criar = () => admin.POST(req('POST', { escopos: ['designacoes'] }));
  id = 2;
  assert.equal((await criar()).status, 403);
  assert.equal((await admin.GET(req('GET'))).status, 403);
  assert.equal((await admin.DELETE(req('DELETE'))).status, 403);
  id = 1;
  const ativacao = await criar();
  assert.equal(ativacao.status, 200);
  const { chave, expira_em, versao_chave } = await ativacao.json();
  assert.equal(expira_em, null);
  assert.ok(versao_chave);
  assert.equal((await admin.PATCH(req('PATCH', { escopos: ['assistencia'], anteriores: ['designacoes'], versao_chave: 'antiga' }))).status, 409);
  const editar = (escopos, anteriores = ['designacoes']) => admin.PATCH(req('PATCH', { escopos, anteriores, versao_chave }));
  id = 2;
  assert.equal((await editar(['assistencia'])).status, 403);
  id = 1;
  assert.equal((await editar([])).status, 400);
  assert.equal((await editar(['editar'])).status, 400);
  assert.equal((await criar()).status, 409);
  assert.equal((await (await admin.GET(req('GET'))).text()).includes(chave), false);
  const consulta = (operacao, token = chave) => api.POST(req('POST', {
    operacao, inicio: '2030-01-07', fim: '2030-01-31',
  }, token));
  assert.equal((await consulta('designacoes', 'invalida')).status, 401);
  assert.equal((await consulta('assistencia')).status, 403);
  assert.equal((await consulta('editar')).status, 400);
  const perfil = async extra => api.POST(req('POST', { operacao: 'acesso', ...extra }, chave));
  const inicial = { consultas: ['designacoes'], areasRecusas: [] };
  assert.deepEqual(await (await perfil()).json(), { operacao: 'acesso', acesso: inicial });
  assert.equal((await perfil({ publicador_id: 2, super_admin: true })).status, 400);
  const agenda = await (await consulta('designacoes')).json();
  assert.deepEqual(agenda.acesso, inicial);
  assert.match(agenda.texto, /^Resultado\n\nEsta agenda só inclui designações preenchidas/);
  assert.match(agenda.texto, /A escala não valida substitutos/);
  const avisos = apos => api.POST(req('POST', { operacao: 'avisos_recusas', apos }, chave));
  assert.equal((await avisos()).status, 403);
  const ampliados = ['designacoes', 'assistencia', 'avisos_recusas'];
  const atualizado = await (await editar(ampliados)).json();
  assert.equal(atualizado.expira_em, expira_em);
  assert.equal(atualizado.chave, undefined);
  assert.deepEqual(atualizado.escopos, ampliados);
  assert.deepEqual((await (await perfil()).json()).acesso, { consultas: ampliados, areasRecusas: Object.values(REFUSAL_ASSIGNMENT_TYPES) });
  assert.equal((await editar(ampliados)).status, 200);
  assert.deepEqual((await (await admin.GET(req('GET'))).json()).escopos, ampliados);
  assert.equal((await editar(['horas'])).status, 409);
  assert.equal((await consulta('assistencia')).status, 200);
  await db.query('ALTER TABLE acessos_app ADD COLUMN permissoes jsonb');
  await db.query("INSERT INTO publicadores VALUES (1,NULL,NULL,'Perfil A'), (2,NULL,NULL,'Perfil B')");
  await db.query('CREATE TEMP TABLE grupos(id int, ativo boolean)');
  await db.query('CREATE TEMP TABLE designacoes_recusas_responsaveis(publicador_id int, origem text)');
  await db.query('CREATE TEMP TABLE designacoes_respostas(versao text, resposta text, dados jsonb, publicador_id int)');
  await db.query(`INSERT INTO designacoes_respostas SELECT v, 'nao',
    '{"nome_parte":"Parte fictícia","data_reuniao":"2030-01-07","origem":"vida_ministerio"}'::jsonb, 2 FROM unnest(ARRAY['ativa','substituida','anterior']) AS v`);
  await db.query('CREATE TEMP TABLE designacoes_recusas_avisos(id bigint GENERATED BY DEFAULT AS IDENTITY (START WITH 10) PRIMARY KEY, versao text, destinatario_id int, criado_em timestamptz DEFAULT now(), UNIQUE(versao,destinatario_id))');
  await db.query("INSERT INTO designacoes_recusas_avisos(id,versao,destinatario_id) VALUES (1,'anterior',1),(2,'ativa',2)");
  const inicio = await (await avisos()).json();
  assert.equal(inicio.cursor, '1');
  assert.deepEqual(inicio.avisos, []);
  await db.query("INSERT INTO designacoes_recusas_avisos(id,versao,destinatario_id) VALUES (3,'ativa',1),(4,'substituida',1)");
  const lote = await (await avisos(inicio.cursor)).json();
  assert.equal(lote.cursor, '4');
  assert.deepEqual(lote.avisos.map(x => x.id), ['recusa:3']);
  assert.equal(lote.avisos[0].urgente, true);
  assert.deepEqual((await (await avisos(lote.cursor)).json()).avisos, []);

  // A distribuição parte de recusas reais da rotina de gravação em tabelas temporárias.
  await db.query('UPDATE acessos_app SET super_admin = false WHERE publicador_id = 2');
  await db.query(`INSERT INTO acessos_app VALUES (3,false,NULL),(4,false,NULL),
    (5,false,'{"actions":{"designacoes_confirmacoes":true}}')`);
  await db.query("INSERT INTO publicadores SELECT i,NULL,NULL,'Perfil ' || i FROM generate_series(3,5) i");
  await db.query(`INSERT INTO designacoes_recusas_responsaveis VALUES
    (2,'vida_ministerio'), (3,'privilegios_mecanicos'), (3,'limpeza_semanal'), (1,'discursos_publicos')`);
  await db.query(`ALTER TABLE designacoes_respostas ADD COLUMN designacao_id text, ADD COLUMN expira_em timestamptz,
    ADD COLUMN respondida_em timestamptz, ADD COLUMN origem text, ALTER COLUMN resposta SET DEFAULT 'sem_resposta'`);
  for (const origem of Object.keys(REFUSAL_ASSIGNMENT_TYPES)) {
    const parte = { id: origem, origem, publicador_id: 4, data_reuniao: '2099-01-07', nome_parte: 'Parte fictícia' };
    ativas.push(parte);
    assert.equal(await recordAssignmentResponse(db, parte, 'nao', 'app'), true);
  }
  const areas = async titular => Array.from((await getRefusalUpdates(db, titular, '2030-01-07', lote.cursor)).avisos, aviso => aviso.area);
  assert.deepEqual((await (await avisos(lote.cursor)).json()).avisos.map(item => item.area), Object.values(REFUSAL_ASSIGNMENT_TYPES));
  assert.deepEqual(await areas(2), ['Vida e Ministério']);
  assert.deepEqual(await areas(3), ['Privilégios mecânicos', 'Limpeza semanal e geral']);
  assert.deepEqual(await areas(4), []);
  assert.deepEqual(await areas(5), Object.values(REFUSAL_ASSIGNMENT_TYPES));
  const comSugestoes = await getRefusalUpdates(db, 1, '2030-01-07', lote.cursor,
    async item => item.origem === 'vida_ministerio' ? { alternativas: ['Perfil fictício'] } : null);
  assert.equal(comSugestoes.temMais, true);
  assert.equal(comSugestoes.avisos.length, 3);
  assert.equal(comSugestoes.avisos.filter(a => a.substituicao).length, 1);
  assert.equal((await getRefusalUpdates(db, 1, '2030-01-07', comSugestoes.cursor)).avisos.length, 1);
  const planos = loadRoute('../../app/api/admin/muse/acessos/route.js', {
    ...deps, ...planejados, registerAuditLog: async () => {},
  });
  const salvar = (id, recursos, revisao = 0) => planos.PUT(req('PUT', { id, recursos, revisao }));
  await db.query(`UPDATE acessos_app SET permissoes='{"pages":{"assistente":true,"designacoes":true}}' WHERE publicador_id=2`);
  await db.query(`UPDATE acessos_app SET permissoes='{"pages":{"assistente":true,"designacoes":true},"actions":{"privilegios_mecanicos_editar":true,"designacoes_salvar":true}}' WHERE publicador_id=3`);
  id = 2;
  assert.equal((await planos.GET(req('GET'))).status, 403);
  assert.equal((await salvar(3, [])).status, 403);
  id = 1;
  assert.equal((await salvar(1, [])).status, 400);
  const lista = (await (await planos.GET(req('GET'))).json()).perfis;
  assert.ok(lista.every(p => p.id !== 1));
  assert.equal((await salvar(2, ['sugerir:privilegios_mecanicos'])).status, 400);
  assert.equal((await salvar(2, ['sugerir:vida_ministerio','substituir:vida_ministerio'])).status, 400);
  assert.equal((await salvar(3, ['substituir:privilegios_mecanicos'])).status, 400);
  assert.equal((await salvar(2, ['avisos_recusas','sugerir:vida_ministerio'])).status, 200);
  assert.equal((await salvar(2, [])).status, 409);
  assert.equal((await salvar(3, ['avisos_recusas','sugerir:privilegios_mecanicos','substituir:privilegios_mecanicos'])).status, 200);
  assert.equal((await salvar(5, ['avisos_recusas'])).status, 200);
  assert.deepEqual((await (await perfil()).json()).acesso.consultas, ampliados);
  const futuroPerfil = publicador_id => server.acessoMuse(db, { publicador_id, super_admin: false, escopos: Object.keys(muse.escoposMuse) });
  assert.deepEqual((await futuroPerfil(2)).areasRecusas, ['Vida e Ministério']);
  assert.deepEqual((await futuroPerfil(2)).areasSugestao, ['Vida e Ministério']);
  assert.deepEqual((await futuroPerfil(2)).areasTroca, []);
  assert.deepEqual((await futuroPerfil(3)).areasTroca, ['Privilégios mecânicos']);
  assert.deepEqual((await futuroPerfil(3)).areasRecusas.sort(), (await areas(3)).sort());
  assert.deepEqual((await futuroPerfil(5)).areasRecusas.sort(), (await areas(5)).sort());
  assert.deepEqual(await futuroPerfil(4), { consultas: [], areasRecusas: [] });
  await db.query('UPDATE designacoes_recusas_responsaveis SET publicador_id = 3 WHERE publicador_id = 2');
  assert.deepEqual(await areas(2), []);
  assert.deepEqual(await futuroPerfil(2), { consultas: [], areasRecusas: [] });
  assert.deepEqual((await futuroPerfil(3)).areasTroca, ['Privilégios mecânicos']);
  assert.equal((await salvar(2, [], 1)).status, 200);
  assert.ok((await futuroPerfil(3)).areasRecusas.includes('Vida e Ministério'));
  assert.equal((await editar(['designacoes'], ampliados)).status, 200);
  assert.equal((await avisos(lote.cursor)).status, 403);
  assert.equal((await consulta('assistencia')).status, 403);
  await db.query('UPDATE acessos_app SET super_admin = false WHERE publicador_id = 1');
  assert.equal((await consulta('designacoes')).status, 401);
  await db.query('UPDATE acessos_app SET super_admin = true');
  await db.query("UPDATE muse_piloto SET consultas = 30, minuto = date_trunc('minute', now())");
  assert.equal((await consulta('designacoes')).status, 429);
  await db.query('UPDATE muse_piloto SET expira_em = now()');
  assert.equal((await editar(ampliados)).status, 409);
  assert.equal((await consulta('designacoes')).status, 401);
  const nova = await (await criar()).json();
  assert.equal((await consulta('designacoes')).status, 401);
  assert.equal((await admin.DELETE(req('DELETE'))).status, 200);
  assert.equal((await consulta('designacoes', nova.chave)).status, 401);
  assert.deepEqual((await db.query('SELECT evento FROM muse_auditoria ORDER BY id')).rows.map(x => x.evento),
    ['ativacao', 'assistencia', 'invalida', 'acesso', 'invalida', 'designacoes', 'avisos_recusas', 'permissoes', 'acesso', 'assistencia',
      'avisos_recusas', 'avisos_recusas', 'avisos_recusas', 'avisos_recusas', 'acesso', 'permissoes', 'avisos_recusas', 'assistencia',
      'limite', 'ativacao', 'revogacao']);
  const fonteTroca = readFileSync(new URL('../app/lib/muse-substituicoes.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  await db.query('CREATE TEMP TABLE reunioes_registro(id int,data date)');
  await db.query("INSERT INTO reunioes_registro VALUES (7,'2030-01-09')");
  await db.query('CREATE TEMP TABLE reunioes_privilegios(id serial, reuniao_id int, privilegio_tipo_id int, publicador_id int)');
  await db.query('INSERT INTO reunioes_privilegios VALUES (22,7,3,10)');
  const atual = { id: 'mecanico-22', origem: 'privilegios_mecanicos', categoria: 'Privilégios mecânicos', publicador_id: 10,
    nome_completo: 'Perfil Fictício', data_reuniao: '2030-01-09', nome_parte: 'Função fictícia', reuniao_id: 7 };
  let candidato = 11, falha = false, excecao = false, vida = 0, ambiguo = false;
  const processar = vm.runInNewContext(fonteTroca + '\nprocessarTrocaMuse', {
    ...deps, REFUSAL_ASSIGNMENT_TYPES, ...calendar, ...politica, assignmentVersion, randomUUID, dateKey, substituirAtribuicaoMecanica,
    todayInBrazil: () => '2030-01-07',
    getUserAccess: async () => ({ isSuperAdmin: true, permissions: buildAllPermissions() }),
    getActiveAssignments: async () => ambiguo ? [atual, atual] : [atual],
    getRefusedAssignment: async (_, titular, aviso) => titular === 1 && aviso === '10' ? atual : null,
    responsavelDasRegrasDoAssistente: async () => 1, bloquearRegrasDoResponsavel: async () => {},
    planoDaSubstituicao: item => ({ inicio: item.data_reuniao }),
    executarConsultaAssistente: async (_, __, ___, ____, { pedidoSubstituicao: escolha }) => {
      if (escolha?.tipo === 'alternativas') return { texto: 'Opções', alternativas: ['Perfil Alternativo'] };
      if (escolha?.tipo === 'escolher') assert.equal(escolha.nome, 'perfil alternativo');
      return { texto: 'Prévia', substituicao: { reuniaoId: 7, publicadorId: candidato, nome: 'Perfil Alternativo', excecao,
        ...(atual.origem === 'vida_ministerio' ? { slot: 'tesouro_0' } : { tipoId: 3 }) } };
    },
    gravarAtribuicoesVidaMinisterio: async (_, [vaga]) => { assert.equal(vaga.substituida.id, 'vida-23'); vida++; return true; },
    registerAuditLog: async (_, registro) => { assert.equal(registro.details.origem, 'muse'); if (falha) throw new Error('teste'); },
  });
  const credencial = await (await criar()).json();
  const trocar = (dados, confirmar = false) => processar(req('POST', dados, credencial.chave), confirmar);
  const pedido = { data: atual.data_reuniao, pessoa: atual.nome_completo, parte: atual.nome_parte };
  const responsavel = async () => (await db.query('SELECT publicador_id FROM reunioes_privilegios')).rows[0].publicador_id;
  assert.equal((await trocar(pedido)).status, 403);
  const permitir = escopos => admin.PATCH(req('PATCH', { escopos, anteriores: ['designacoes'], versao_chave: credencial.versao_chave }));
  assert.equal((await permitir(['designacoes', 'substituir'])).status, 200);
  assert.equal((await trocar({ ...pedido, confirmar: true })).status, 400);
  ambiguo = true;
  assert.equal((await trocar(pedido)).status, 422);
  ambiguo = false;
  assert.equal((await trocar({ recusaId: 'recusa:99' })).status, 404);
  assert.equal((await (await trocar({ ...pedido, alternativas: true })).json()).propostaId, undefined);
  const previa = await (await trocar({ ...pedido, substituto: 'Perfil Alternativo' })).json();
  assert.equal(previa.confirmada, false);
  const sugerir = dados => processar(req('POST', dados, credencial.chave), false, true);
  const sugestoes = await (await sugerir(pedido)).json();
  assert.deepEqual(sugestoes.alternativas, ['Perfil Alternativo']);
  assert.equal(sugestoes.propostaId, undefined);
  assert.equal((await sugerir({ ...pedido, substituto: 'Perfil Alternativo' })).status, 400);
  assert.equal(await responsavel(), 10);
  const confirmar = { propostaId: previa.propostaId, confirmar: true };
  assert.equal((await trocar({ propostaId: previa.propostaId }, true)).status, 400);
  assert.equal((await trocar({ ...confirmar, publicadorId: 12 }, true)).status, 400);
  candidato = 12;
  assert.equal((await trocar(confirmar, true)).status, 409);
  candidato = 11;
  falha = true;
  assert.equal((await trocar(confirmar, true)).status, 503);
  assert.equal(await responsavel(), 10);
  falha = false;
  assert.equal((await trocar(confirmar, true)).status, 200);
  assert.equal(await responsavel(), 11);
  assert.equal((await trocar(confirmar, true)).status, 200);
  Object.assign(atual, { origem: 'vida_ministerio', id: 'vida-23' });
  excecao = true;
  const outra = await (await trocar({ recusaId: 'recusa:10' })).json();
  const aceitar = { propostaId: outra.propostaId, confirmar: true };
  assert.equal((await trocar(confirmar, true)).status, 409);
  assert.equal((await trocar(aceitar, true)).status, 400);
  assert.equal((await trocar({ ...aceitar, autorizarExcecao: true }, true)).status, 200);
  assert.equal(vida, 1);
  const expirada = await (await trocar(pedido)).json();
  await db.query("UPDATE muse_piloto SET proposta=jsonb_set(proposta,'{expira}','0')");
  assert.equal((await trocar({ ...aceitar, propostaId: expirada.propostaId }, true)).status, 409);
  assert.equal((await admin.DELETE(req('DELETE'))).status, 200);
  assert.equal((await trocar(aceitar, true)).status, 401);
  // Gravação de escala com tabelas temporárias e proposta gerada pela consulta.
  const cred = await (await criar()).json();
  await db.query("ALTER TABLE reunioes_registro ADD COLUMN tipo text DEFAULT 'Meio de Semana'");
  await db.query('CREATE TEMP TABLE configuracoes_gerais(ano int,dia_meio_semana int,dia_fim_semana int)');
  await db.query('CREATE TEMP TABLE eventos_especiais(data date,tipo text,nome text)');
  await db.query('CREATE TEMP TABLE reunioes_dados(data_reuniao date,reuniao_id int,dados_json jsonb)');
  await db.query("INSERT INTO reunioes_dados VALUES ('2030-01-09',7,'{}')");
  await db.query('CREATE TEMP TABLE designacoes_reuniao(id serial,data_reuniao date,reuniao_id int,publicador_id int,nome_parte text,descricao_semana text)');
  const simulacao = { inicio: '2030-01-09', fim: '2030-01-09', vagas: [
    { reuniaoId: 7, slot: 'presidente', publicadorId: 2, situacao: 'Sugestão' },
    { reuniaoId: 7, slot: 'oracao_final', publicadorId: null, situacao: 'Sem candidato' },
    { reuniaoId: 7, slot: 'oracao_inicial', publicadorId: 3, situacao: 'Já na escala' },
  ] };
  let falhar = false;
  const contexto = { ...deps, ...politica, randomUUID, gravarAtribuicoesVidaMinisterio,
    responsavelDasRegrasDoAssistente: async () => 1, bloquearRegrasDoResponsavel: async () => {},
    getUserAccess: async () => ({ isSuperAdmin: true, permissions: buildAllPermissions() }),
    executarConsultaAssistente: async (_, __, plano, ___, opcoes) => {
      assert.equal(plano.acao, 'vida_ministerio');
      assert.ok(opcoes.somenteLeitura);
      return { texto: 'Prévia', previa: opcoes.proporEscala ? simulacao : null };
    },
    registerAuditLog: async () => { if (falhar) throw new Error('Falha de teste'); },
  };
  const gerar = loadRoute('../../app/api/muse/v1/consulta/route.js', contexto);
  const salvarVm = loadRoute('../../app/api/muse/v1/vida-ministerio/confirmar/route.js', contexto);
  const escalar = async () => (await gerar.POST(req('POST', { operacao: 'sugerir_vida_ministerio',
    inicio: simulacao.inicio, fim: simulacao.fim }, cred.chave))).json();
  const gravar = dados => salvarVm.POST(req('POST', dados, cred.chave));
  const quantidade = async () => (await db.query('SELECT count(*)::int AS n FROM designacoes_reuniao')).rows[0].n;
  const leitura = ['sugerir_vida_ministerio'];
  const escrita = [...leitura, 'gravar_vida_ministerio'];
  const alterar = async (anteriores, escopos) => assert.equal((await admin.PATCH(req('PATCH',
    { anteriores, escopos, versao_chave: cred.versao_chave }))).status, 200);
  await alterar(['designacoes'], leitura);
  assert.equal((await escalar()).propostaId, undefined);
  assert.equal((await gravar({ propostaId: randomUUID(), confirmar: true })).status, 403);
  await alterar(leitura, escrita);
  const proposta = { propostaId: (await escalar()).propostaId, confirmar: true };
  assert.ok(proposta.propostaId);
  assert.equal((await gravar({ ...proposta, confirmar: false })).status, 400);
  assert.equal((await gravar({ ...proposta, vagas: [] })).status, 400);
  simulacao.vagas[0].publicadorId = 3;
  assert.equal((await gravar(proposta)).status, 409);
  simulacao.vagas[0].publicadorId = 2;
  falhar = true;
  assert.equal((await gravar(proposta)).status, 503);
  assert.equal(await quantidade(), 0);
  falhar = false;
  assert.equal((await (await gravar(proposta)).json()).total, 1);
  assert.equal((await gravar(proposta)).status, 200);
  assert.equal(await quantidade(), 4);
  await alterar(escrita, leitura);
  assert.equal((await gravar(proposta)).status, 403);
  const fonteAcao = readFileSync(new URL('../app/lib/muse-acao.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const fontePresencas = readFileSync(new URL('../app/lib/muse-presencas.js', import.meta.url), 'utf8')
    .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
  const presencas = vm.runInNewContext(fonteAcao + fontePresencas + '\nprocessarPresencasMuse', {
    ...contexto, URL, process: { env: { APP_URL: 'https://example.test' } }, meetingVisitors, validateMeetingVisitors, randomUUID, getCalendarContext, withCalendarState, ...calendar, todayInBrazil: () => '2030-01-09',
  });
  const chamar = (dados, confirmar = false) => presencas(req('POST', dados, cred.chave), confirmar);
  await db.query('UPDATE muse_piloto SET consultas=0');
  await db.query('ALTER TABLE reunioes_registro ADD COLUMN cancelada boolean DEFAULT false, ADD COLUMN motivo_cancelamento text');
  await db.query('ALTER TABLE reunioes_registro ADD COLUMN visitantes int DEFAULT 3, ADD COLUMN visitantes_presencial int, ADD COLUMN visitantes_zoom int DEFAULT 0');
  await db.query('CREATE TEMP TABLE assistencia_detalhe(reuniao_id int,publicador_id int,modalidade text,UNIQUE(reuniao_id,publicador_id))');
  await db.query("INSERT INTO assistencia_detalhe VALUES (7,1,'Zoom'),(7,4,'Presencial')");
  const listaVm = { data: '2030-01-09', pessoas: [
    { nome: 'Perfil A', modalidade: 'Zoom' }, { nome: 'Perfil B', modalidade: 'Presencial' },
    { nome: 'Perfil 3', modalidade: 'Zoom' },
  ] };
  const contar = async () => (await db.query('SELECT count(*)::int AS n FROM assistencia_detalhe')).rows[0].n;
  assert.equal((await chamar(listaVm)).status, 403);
  const abrir = () => presencas(req('POST', { data: listaVm.data }, cred.chave), false, true);
  await alterar(leitura, ['registrar_presencas']);
  assert.equal((await (await abrir()).json()).link, 'https://example.test/admin/reunioes/7?modo=compacto');
  assert.equal((await chamar({ ...listaVm, data: '2030-01-10' })).status, 400);
  assert.equal((await chamar({ ...listaVm, pessoas: [{ nome: 'Perfil', modalidade: 'Zoom' }] })).status, 422);
  assert.equal((await chamar({ ...listaVm, pessoas: [{ nome: 'Perfil A', modalidade: 'Presencial' }] })).status, 422);
  const prepararLista = async () => (await chamar(listaVm)).json();
  const primeira = await prepararLista();
  assert.equal(primeira.total, 2);
  assert.equal(primeira.pessoas[0].existente, true);
  assert.equal(await contar(), 2);
  const aprovar = { propostaId: primeira.propostaId, confirmar: true };
  assert.equal((await chamar({ ...aprovar, pessoas: [] }, true)).status, 400);
  await db.query('UPDATE reunioes_registro SET cancelada=true');
  assert.equal((await abrir()).status, 422);
  assert.equal((await chamar(aprovar, true)).status, 409);
  await db.query('UPDATE reunioes_registro SET cancelada=false');
  await db.query("UPDATE muse_piloto SET proposta=jsonb_set(proposta,'{expira}','0')");
  assert.equal((await chamar(aprovar, true)).status, 409);
  aprovar.propostaId = (await prepararLista()).propostaId;
  falhar = true;
  assert.equal((await chamar(aprovar, true)).status, 503);
  assert.equal(await contar(), 2);
  falhar = false;
  assert.equal((await (await chamar(aprovar, true)).json()).total, 2);
  assert.equal((await chamar(aprovar, true)).status, 200);
  assert.equal(await contar(), 4);
  assert.deepEqual((await db.query('SELECT modalidade FROM assistencia_detalhe ORDER BY publicador_id')).rows.map(r => r.modalidade),
    ['Zoom', 'Presencial', 'Zoom', 'Presencial']);
  assert.equal((await prepararLista()).propostaId, undefined);
  await db.query('UPDATE muse_piloto SET consultas=0');
  const visitantes = { data: listaVm.data, visitantes: { modo: 'acrescentar', zoom: 2 } };
  assert.equal((await chamar(visitantes)).status, 403);
  await alterar(['registrar_presencas'], ['registrar_visitantes']);
  assert.equal((await abrir()).status, 403);
  assert.equal((await chamar(listaVm)).status, 403);
  const prepararVisitas = async pedido => (await (await chamar(pedido)).json());
  const verVisitas = async () => (await db.query('SELECT visitantes, visitantes_presencial, visitantes_zoom FROM reunioes_registro WHERE id=7')).rows[0];
  const propostaVisitas = await prepararVisitas(visitantes);
  assert.equal(propostaVisitas.visitantes.anterior.visitantes_presencial, 3);
  assert.equal(propostaVisitas.visitantes.depois.visitantes, 5);
  const confirmarVisitas = propostaId => chamar({ propostaId, confirmar: true }, true);
  await db.query('UPDATE reunioes_registro SET visitantes=4 WHERE id=7');
  assert.equal((await confirmarVisitas(propostaVisitas.propostaId)).status, 409);
  const novaVisita = await prepararVisitas(visitantes);
  assert.equal((await confirmarVisitas(novaVisita.propostaId)).status, 200);
  assert.equal((await confirmarVisitas(novaVisita.propostaId)).status, 200);
  assert.deepEqual(await verVisitas(), { visitantes: 6, visitantes_presencial: 4, visitantes_zoom: 2 });
  assert.equal(await contar(), 4);
  await alterar(['registrar_visitantes'], ['registrar_visitantes','registrar_presencas']);
  const mista = { data: listaVm.data, visitantes: { modo: 'total', presencial: 0 },
    pessoas: [{ nome: 'Perfil 5', modalidade: 'Zoom' }] };
  const loteMisto = await prepararVisitas(mista);
  falhar = true;
  assert.equal((await confirmarVisitas(loteMisto.propostaId)).status, 503);
  assert.equal(await contar(), 4);
  assert.equal((await verVisitas()).visitantes, 6);
  falhar = false;
  assert.equal((await confirmarVisitas(loteMisto.propostaId)).status, 200);
  assert.equal(await contar(), 5);
  assert.deepEqual(await verVisitas(), { visitantes: 2, visitantes_presencial: 0, visitantes_zoom: 2 });
  assert.equal((await prepararVisitas(mista)).propostaId, undefined);
  {
    const fonteCampo = readFileSync(new URL('../app/lib/muse-saidas.js', import.meta.url), 'utf8')
      .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
    const campo = vm.runInNewContext(fonteAcao + fonteCampo + '\nprocessarCampoMuse', {
      ...contexto, ...campoModelo, ...regrasSetoriais, fieldTerritoryResponsible, fieldError, mutateFieldService,
      readFieldService, generateFieldSchedule, prioridadeDosTerritorios, responsavelDasRegrasDoAssistente, todayInBrazil: () => '2030-01-09',
    });
    const prepararCampo = dados => campo(req('POST', dados, cred.chave), false);
    const gravarCampo = propostaId => campo(req('POST', { propostaId, confirmar: true }, cred.chave), true);
    await db.query('UPDATE muse_piloto SET consultas=0');
    await alterar(['registrar_visitantes','registrar_presencas'], ['agenda_campo']);
    const criar = { acao: 'criar', data: '2030-01-10', horario: '09:00', modalidade: 'territorio',
      local: 'Ponto Alfa', dirigente: 'Perfil A', territorios: [20], semanas: 2 };
    assert.equal((await prepararCampo(criar)).status, 403);
    await alterar(['agenda_campo'], ['agenda_campo','editar_campo']);
    await db.query('ALTER TABLE grupos ADD COLUMN nome_grupo text, ADD COLUMN superintendente_id int');
    await db.query('CREATE TEMP TABLE campo_locais(id int, nome text, ativo boolean)');
    await db.query("INSERT INTO campo_locais VALUES (1,'Ponto Alfa',true)");
    await db.query('CREATE TEMP TABLE campo_territorios(id int, numero int, ativo boolean, mapa_grupo_id int)');
    await db.query('INSERT INTO campo_territorios VALUES (7,20,true,null)');
    await db.query('CREATE TEMP TABLE campo_saida_resultados(saida_id int, territorio_id int, designacao_id int)');
    await db.query(`CREATE TEMP TABLE campo_designacoes(id serial, territorio_id int, publicador_id int, data_devolucao date, lembrete_manual date, observacoes text, data_designacao date, data_conclusao date,
      data_transferencia date, designacao_anterior_id int, quadras_concluidas int[])`);
    await db.query(`CREATE TEMP TABLE campo_saidas(id serial primary key, data date, horario text, modalidade text, local_id int,
      dirigente_id int, dirigente_publicador_id int, grupos int[], territorios int[], observacoes text,
      dirigente_unico boolean, territorios_por_grupo jsonb, acompanhamento jsonb default '{}')`);
    const totalCampo = async () => (await db.query('SELECT COUNT(*)::int AS n FROM campo_saidas')).rows[0].n;
    assert.equal((await prepararCampo({ ...criar, dirigente: 'Perfil' })).status, 422);
    assert.equal((await prepararCampo({ ...criar, data: '2030-01-12' })).status, 200);
    assert.equal((await prepararCampo({ ...criar, dirigente: null })).status, 422);
    const previaCampo = await (await prepararCampo(criar)).json();
    assert.deepEqual(previaCampo.datas, ['2030-01-10','2030-01-17']);
    assert.equal(await totalCampo(), 0);
    assert.equal((await gravarCampo(randomUUID())).status, 409);
    assert.equal((await gravarCampo(previaCampo.propostaId)).status, 200);
    assert.equal((await gravarCampo(previaCampo.propostaId)).status, 200);
    assert.equal(await totalCampo(), 2);
    assert.match(previaCampo.texto, /Entrega automática/);
    assert.equal((await db.query('SELECT id FROM campo_designacoes WHERE territorio_id=7')).rowCount, 1);
    assert.equal((await prepararCampo(criar)).status, 409);
    const editar = { acao: 'alterar', id: 1, horario: '10:00' };
    const antiga = await (await prepararCampo(editar)).json();
    await db.query("UPDATE campo_saidas SET observacoes='Preservar' WHERE id=1");
    assert.equal((await gravarCampo(antiga.propostaId)).status, 409);
    const nova = await (await prepararCampo(editar)).json();
    assert.equal(nova.antes.horario, '09:00');
    assert.equal(nova.depois.horario, '10:00');
    assert.equal((await gravarCampo(nova.propostaId)).status, 200);
    assert.deepEqual((await db.query('SELECT horario, observacoes, territorios FROM campo_saidas WHERE id=1')).rows[0],
      { horario: '10:00', observacoes: 'Preservar', territorios: [7] });
    const excluir = { acao: 'excluir', id: 1 };
    const remocao = await (await prepararCampo(excluir)).json();
    await db.query('INSERT INTO campo_saida_resultados VALUES (1,7,NULL)');
    assert.equal((await gravarCampo(remocao.propostaId)).status, 409);
    const outra = await (await prepararCampo({ ...excluir, id: 2 })).json();
    assert.equal((await gravarCampo(outra.propostaId)).status, 200);
    assert.equal(await totalCampo(), 1);
    await alterar(['agenda_campo','editar_campo'], ['agenda_campo']);
    assert.equal((await gravarCampo(outra.propostaId)).status, 403);
    await db.query('UPDATE muse_piloto SET consultas=0');
    await db.query('ALTER TABLE campo_territorios ADD COLUMN mapa_share_token text, ADD COLUMN mapa_url text, ADD COLUMN limites jsonb, ADD COLUMN mapa_layout jsonb');
    await db.query('CREATE TEMP TABLE campo_mapas(territorio_id int, chave text)');
    await db.query("UPDATE campo_territorios SET mapa_share_token=repeat('a',43), mapa_layout='{}'::jsonb");
    await db.query("INSERT INTO campo_territorios(id,numero,ativo,mapa_share_token,limites) VALUES (8,21,false,repeat('b',43),'{}')");
    const consulta = dados => api.POST(req('POST', dados, cred.chave));
    const agenda = await (await consulta({ operacao: 'agenda_campo', inicio: criar.data, fim: criar.data })).json();
    assert.deepEqual(agenda.saidas[0].territorios, [20]);
    assert.ok(!JSON.stringify(agenda).includes('a'.repeat(43)));
    const mapas = { operacao: 'mapas_territorios', numeros: [20, 21] };
    const compartilhar = { operacao: 'mapas_territorios', saidaId: 1 };
    assert.equal((await consulta(compartilhar)).status, 403);
    assert.equal((await consulta(mapas)).status, 403);
    await alterar(['agenda_campo'], ['mapas_territorios']);
    const links = await (await consulta(mapas)).json();
    const urlMapa = 'https://example.test/mapa-territorio/' + 'a'.repeat(43);
    assert.ok(links.texto.includes('🧭 *TERRITÓRIO 20*\n🗺️ *MAPA DO TERRITÓRIO:*\n' + urlMapa));
    assert.ok(!Object.hasOwn(links, 'mapas'));
    assert.equal(links.formato, 'bloco_codigo');
    const semLink = await (await consulta({ ...mapas, numeros: [21] })).json();
    assert.equal(semLink.formato, 'texto_simples');
    assert.equal(JSON.stringify(links).split(urlMapa).length - 1, 1);
    assert.ok(!JSON.stringify(links).includes('b'.repeat(43)));
    assert.equal((await consulta(compartilhar)).status, 403);
    await alterar(['mapas_territorios'], ['mapas_territorios', 'agenda_campo']);
    await db.query('ALTER TABLE campo_locais ADD COLUMN endereco text, ADD COLUMN mapa_url text');
    await db.query("UPDATE campo_locais SET endereco='Rua de Teste, 10', mapa_url='https://share.google/exemplo'");
    await db.query("INSERT INTO grupos(id,nome_grupo,ativo) VALUES (81,'Grupo Alfa',true),(82,'Grupo Beta',true)");
    await db.query(`UPDATE campo_saidas SET data='2030-01-12', grupos=ARRAY[82,81],
      territorios_por_grupo='{"82":[7]}' WHERE id=1`);
    const planoPdf = { area: 'servico_campo', inicio: '2030-01-12', fim: '2030-01-12' };
    assert.deepEqual(await dadosPdfMuse(db, { ...planoPdf, inicio: '2030-01-11', fim: '2030-01-11' }), []);
    const dadosCampoPdf = await dadosPdfMuse(db, planoPdf);
    assert.deepEqual(dadosCampoPdf.map(item => item.data), ['2030-01-12']);
    const arquivoCampo = Buffer.from(gerarPdfMuse(planoPdf.area, dadosCampoPdf)).toString('latin1');
    assert.match(arquivoCampo, /Grupo Beta: 20/);
    assert.match(arquivoCampo, /Perfil A/);
    assert.match(arquivoCampo, /Ponto Alfa/);
    assert.doesNotMatch(arquivoCampo, /Preservar|share\.google|Rua de Teste|mapa-territorio/);
    const mensagem = await (await consulta(compartilhar)).json();
    assert.equal(mensagem.formato, 'bloco_codigo');
    assert.equal(JSON.stringify(mensagem).split(urlMapa).length - 1, 1);
    assert.equal(mensagem.texto, [
      '🌿 *SERVIÇO DE CAMPO*', '📅 *Data:* 12/01/2030', '🕒 *Horário:* 10:00',
      '👤 *Dirigente:* Perfil A', '👥 *Grupos:* Grupo Beta, Grupo Alfa', '',
      '📋 *Modalidade:* Território',
      '', '*Grupo Beta*', '🧭 *TERRITÓRIO 20*', '🗺️ *MAPA DO TERRITÓRIO:*',
      'https://example.test/mapa-territorio/' + 'a'.repeat(43), '', '*Grupo Alfa*', 'Territórios a definir',
    ].join('\n'));
    await alterar(['mapas_territorios', 'agenda_campo'], ['agenda_campo', 'editar_campo']);
    await db.query('UPDATE muse_piloto SET consultas=0');
    await db.query("UPDATE grupos SET superintendente_id=(SELECT dirigente_publicador_id FROM campo_saidas WHERE id=1) WHERE id IN (81,82)");
    await db.query("ALTER TABLE campo_territorios ADD COLUMN periodo text DEFAULT 'ambos'");
    await db.query("ALTER TABLE campo_saida_resultados ADD COLUMN data date, ADD COLUMN resultado text");
    await db.query('CREATE TEMP TABLE assistente_regras_setoriais(responsavel_id int, setor text, textos jsonb)');
    await db.query(`INSERT INTO assistente_regras_setoriais
      SELECT min(publicador_id), 'servico_campo', '["Sábado: 08:30 | Perfil A | 1","Intervalo mínimo: 10"]'
      FROM acessos_app WHERE super_admin`);
    await db.query("INSERT INTO campo_territorios(id,numero,ativo,mapa_grupo_id) VALUES (9,22,true,81),(10,23,true,82)");
    const porGrupo = { acao: 'criar', data: '2030-01-26', horario: '08:30', modalidade: 'territorio',
      dirigente: 'Perfil A', grupos: ['Grupo Alfa','Grupo Beta'] };
    const mapa = await (await consulta({ operacao: 'agenda_campo', inicio: porGrupo.data, fim: porGrupo.data, incluirDistribuicao: true })).json();
    assert.ok(mapa.distribuicao?.mapa.some(item => item.grupo === 'Grupo Alfa' && item.numero === 22), mapa.erro);
    assert.equal((await prepararCampo({ ...porGrupo, territoriosPorGrupo: [{ grupo: 'Grupo Alfa', territorios: [23] }] })).status, 422);
    const respostaPorGrupo = await prepararCampo({ ...porGrupo, horario: undefined, sugerirPorGrupo: true });
    const previaPorGrupo = await respostaPorGrupo.json();
    assert.equal(respostaPorGrupo.status, 200, previaPorGrupo.erro);
    assert.equal(previaPorGrupo.depois.horario, '08:30');
    assert.deepEqual(previaPorGrupo.depois.territoriosPorGrupo, [
      { grupo: 'Grupo Alfa', territorios: [22] }, { grupo: 'Grupo Beta', territorios: [23] },
    ]);
    assert.equal((await gravarCampo(previaPorGrupo.propostaId)).status, 200);
    const { rows: [salva] } = await db.query('SELECT territorios_por_grupo FROM campo_saidas WHERE data=$1', [porGrupo.data]);
    assert.deepEqual(salva.territorios_por_grupo, { 81: [9], 82: [10] });
    await alterar(['agenda_campo','editar_campo'], ['mapas_territorios']);
    assert.equal((await consulta({ operacao: 'agenda_campo', inicio: criar.data, fim: criar.data })).status, 403);
  }
  console.log('Muse — integração com PostgreSQL concluída em tabelas temporárias.');
} finally { await db.end(); }
