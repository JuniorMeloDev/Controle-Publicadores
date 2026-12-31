import test from 'node:test';
import assert from 'node:assert/strict';
import { planoMuse, escoposValidos } from '../app/lib/muse.js';
import { agendaCampoMuse } from '../app/lib/muse-campo.js';
import { recursosDisponiveis, recursosMuse } from '../app/lib/muse-acessos.js';
import { GET } from '../app/muse-openapi.json/route.js';

const hoje = '2030-01-10';
const plano = dados => planoMuse({ inicio: '2030-01-01', fim: '2030-01-31', ...dados }, hoje);

test('agenda_campo aceita passado e futuro, dirigente e página, e rejeita filtros inválidos', () => {
  assert.deepEqual(plano({ operacao: 'agenda_campo' }),
    { acao: 'agenda_campo', inicio: '2030-01-01', fim: '2030-01-31', dirigente: undefined });
  assert.equal(plano({ operacao: 'agenda_campo', dirigente: 'Junior Melo' }).dirigente, 'Junior Melo');
  assert.equal(planoMuse({ operacao: 'agenda_campo', inicio: '2029-12-01', fim: '2029-12-31' }, hoje).acao, 'agenda_campo');
  for (const dados of [
    { operacao: 'agenda_campo', fim: '2030-03-05' },
    { operacao: 'agenda_campo', pagina: 0 },
    { operacao: 'agenda_campo', pagina: '2' },
    { operacao: 'agenda_campo', dirigente: '...' },
    { operacao: 'agenda_campo', dirigente: 'a'.repeat(101) },
    { operacao: 'agenda_campo', pessoa: 'Junior Melo' },
    { operacao: 'agenda_campo', tipo: 'Meio de Semana' },
  ]) assert.match(plano(dados).erro, /\?/);
  assert.equal(escoposValidos(['agenda_campo']), true);
});

test('agenda_campo aparece no OpenAPI 1.13.0 e nos recursos conforme a permissão', async () => {
  const spec = await (await GET(new Request('https://example.test/muse-openapi.json'))).json();
  assert.equal(spec.info.version, '1.13.0');
  const operacoes = spec.paths['/api/muse/v1/consulta'].post.requestBody
    .content['application/json'].schema.oneOf;
  const agenda = operacoes.find(op => op.properties.operacao.enum[0] === 'agenda_campo');
  assert.deepEqual(agenda.required, ['operacao', 'inicio', 'fim']);
  assert.deepEqual(Object.keys(agenda.properties).sort(), ['dirigente', 'fim', 'inicio', 'operacao', 'pagina']);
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
    dirigente_unico: true, local: 'Salão do Reino', dirigente: 'Junior Melo',
  }, {
    id: 2, data: '2030-01-13', horario: '15:00', modalidade: 'cartas',
    grupos: [], territorios: [], territorios_por_grupo: {}, dirigente_unico: true,
    local: null, dirigente: null,
  }], 201);
  const resultado = await agendaCampoMuse(db,
    { inicio: '2030-01-01', fim: '2030-01-31', dirigente: 'Junior' }, 1);
  assert.match(resultado.texto, /### Agenda de campo · 01\/01\/2030 a 31\/01\/2030/);
  assert.match(resultado.texto, /\| Data \| Horário \| Saída \| Local \| Dirigente \| Território \|/);
  assert.match(resultado.texto, /\| 12\/01\/2030 \| 09:00 \| Território \| Salão do Reino \| Junior Melo \| Grupo 2: 20, 21 \|/);
  assert.match(resultado.texto, /\| 13\/01\/2030 \| 15:00 \| Cartas \| — \| A definir \| — \|/);
  assert.deepEqual(resultado.paginacao, { pagina: 1, paginas: 2, total: 201, proximaPagina: 2 });
  const busca = db.consultas.find(consulta => consulta.sql.includes('FROM campo_saidas') && !consulta.sql.includes('count'));
  assert.match(busca.sql, /LIKE ALL\(\$3::text\[\]\)/);
  assert.match(busca.sql, /OFFSET \$4/);
  assert.deepEqual(busca.parametros, ['2030-01-01', '2030-01-31', ['%junior%'], 0]);
});

test('agendaCampoMuse informa período vazio sem inventar saídas', async () => {
  const resultado = await agendaCampoMuse(dbFalso([]),
    { inicio: '2030-01-01', fim: '2030-01-31' }, 1);
  assert.match(resultado.texto, /Nenhuma saída de campo salva na agenda no período de 01\/01\/2030 a 31\/01\/2030/);
  assert.deepEqual(resultado.paginacao, { pagina: 1, paginas: 1, total: 0, proximaPagina: null });
});
