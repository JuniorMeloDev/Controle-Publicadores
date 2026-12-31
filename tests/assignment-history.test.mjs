import assert from 'node:assert/strict';
import test from 'node:test';
import { loadModule, loadRoute } from './helpers/load-source.mjs';
import { buildLifeMinistryHistory, getLifeMinistryHistory, lifeMinistryHistoryParts } from '../app/lib/life-ministry-history.js';

const { getPublisherAssignments } = await loadModule('../../app/lib/publisher-assignments.js');
const { addCalendarDays } = await loadModule('../../app/lib/meeting-calendar.js');
const fixtureAssignments = [
    { id: 'vida-940001', publicador_id: 900001, data_reuniao: '2030-01-10', nome_parte: 'Parte fictícia', categoria: 'Vida e Ministério', origem: 'vida_ministerio' },
    { id: 'mecanico-950001', publicador_id: 900001, data_reuniao: '2030-01-09', nome_parte: 'Volante', categoria: 'Privilégios Mecânicos', origem: 'privilegios_mecanicos' },
    { id: 'presidente-960001', publicador_id: 900001, data_reuniao: '2030-01-13', nome_parte: 'Presidente do discurso público', categoria: 'Discursos Públicos', origem: 'discursos_publicos' },
    { id: 'limpeza-970001-900001', publicador_id: 900001, data_reuniao: '2030-01-12', nome_parte: 'Limpeza semanal', categoria: 'Limpeza Semanal', origem: 'limpeza_semanal' }
];

test('unified history reads all assignment sources with parameterized filters', async () => {
    let query;
    let params;
    const rows = await getPublisherAssignments({ query: async (sql, values) => {
        query = sql; params = values; return { rows: fixtureAssignments };
    } }, { publisherId: 900001, futureOnly: true, since: '2029-01-01' });
    assert.equal(rows.length, 4);
    for (const table of ['designacoes_reuniao', 'reunioes_privilegios', 'discursos_publicos', 'limpeza_semanal']) assert.ok(query.includes(table));
    assert.match(query, /America\/Sao_Paulo/);
    assert.match(query, /a.publicador_id = \$1/);
    assert.match(query, /a.data_reuniao >= \$2::date/);
    assert.deepEqual(params, [900001, '2029-01-01']);
});

test('publisher assignments count the president and omit comments and songs', async () => {
    const titles = ['Presidente', 'Comentários iniciais (1 min)', ' COMENTARIOS  FINAIS ', 'Cântico 153', 'Cantemos com alegria', 'Oração final'];
    const rows = titles.map(nome_parte => ({ nome_parte }));
    const assignments = await getPublisherAssignments({ query: async () => ({ rows }) }, { publisherId: 900001 });
    assert.deepEqual(assignments.map(item => item.nome_parte), ['Presidente', 'Oração final']);
});

test('personal assignments identify both roles and resolve partners from the matching ministry slot', async () => {
    const title = 'Cultivando o interesse (4 min)';
    const data = '2030-01-10';
    const programa = {
        ministry: [{ title }, { title }],
        designacoes_slots: { 11: 'ministerio_0_1', 12: 'ministerio_0_2', 13: 'ministerio_1_1' },
        participantes_externos: [{ parte_id: 'ministerio_1_2', nome_completo: 'Ajudante externa' }],
    };
    const names = ['Estudante A', 'Ajudante A', 'Estudante B'];
    const rows = names.map((nome_completo, index) => ({
        id: 11 + index, nome_completo, nome_parte: title, data, programa,
    }));
    for (const [id, papel, dupla] of [
        [11, 'Estudante', 'Ajudante A'],
        [12, 'Ajudante', 'Estudante A'],
        [13, 'Estudante', 'Ajudante externa'],
    ]) {
        const assignments = await getPublisherAssignments({
            query: async (sql, params) => {
                if (sql.includes('WITH assignments')) {
                    return { rows: [{ id: `vida-${id}`, origem: 'vida_ministerio', data_reuniao: data, nome_parte: title }] };
                }
                assert.deepEqual(params, [[data]]);
                return { rows };
            },
        }, { publisherId: id, includePartners: true });
        assert.equal(assignments[0].papel, papel);
        assert.equal(assignments[0].dupla, dupla);
        assert.equal(assignments[0].nome_parte, title);
    }
});

test('the Life and Ministry editor requests only its own parts in the past 90 days', async () => {
    let calls = 0;
    const { GET } = loadRoute('../../app/api/admin/get-historico-designacoes/route.js', {
        Pool: class { connect() { return {
            query: async (sql, params) => {
                calls++;
                assert.match(sql, /a\.origem = \$3/);
                assert.match(sql, /a\.data_reuniao <= \$2::date/);
                assert.deepEqual(params, ['2026-09-11', '2026-12-10', 'vida_ministerio']);
                return { rows: [fixtureAssignments[0]] };
            }, release() {}
        }; } },
        getPublisherAssignments, todayInBrazil: () => '2026-12-10', addCalendarDays,
    });
    const base = 'https://example.test/api/admin/get-historico-designacoes';
    const result = await GET({ url: base + '?origem=vida_ministerio' });
    assert.equal(result.status, 200);
    assert.equal(result.body[0].origem, 'vida_ministerio');
    assert.equal((await GET({ url: base + '?origem=limpeza_semanal' })).status, 400);
    assert.equal(calls, 1);
});

test('future summary returns mechanical, speech and cleaning assignments', async () => {
    let options;
    const route = loadRoute('../../app/api/admin/get-designacoes-publicador/route.js', {
        Pool: class { connect() { return { query: async () => ({ rows: [{ nome_completo: 'Publicador Fictício Alfa', nome_chamado: 'Fictício Alfa' }] }), release() {} }; } },
        getPublisherAssignments: async (_client, input) => { options = input; return fixtureAssignments; }
    });
    const result = await route.GET({ url: 'http://example.test/api?id=900001' });
    assert.equal(result.status, 200);
    assert.equal(result.body.assignments.length, 4);
    assert.equal(options.futureOnly, true);
    assert.equal(options.publisherId, '900001');
});

test('publisher timeline combines all assignment types and profile changes in date order', async () => {
    const route = loadRoute('../../app/api/admin/get-historico/[id]/route.js', {
        Pool: class { connect() { return { query: async () => ({ rows: [{ id: 980001, data_evento: '2029-01-01', tipo_evento: 'pessoal', campo_alterado: 'telefone' }] }), release() {} }; } },
        getPublisherAssignments: async () => fixtureAssignments
    });
    const result = await route.GET({}, { params: Promise.resolve({ id: '900001' }) });
    assert.equal(result.body.length, 5);
    assert.equal(result.body[0].id, 'presidente-960001');
    assert.equal(result.body.filter(a => a.tipo_evento === 'designacao').length, 4);
    assert.equal(new Set(result.body.map(a => a.id)).size, 5);
});

test('Life and Ministry history hides comments and songs and includes themes in assignment details', () => {
    const programa = {
        treasures: [{ title: '1. Tema fictício da semana (10 min)' }, { title: '2. Joias espirituais: (10 min)' }],
        ministry: [{ title: '4. Iniciando conversas: (2 min) DE CASA EM CASA.' }],
        living: [{ title: '5. Tema de consideração (15 min) Consideração.' }],
    };
    const data = '2030-01-10';
    const history = buildLifeMinistryHistory([
        { id: 't', data, nome_parte: programa.treasures[0].title, nome: 'Ana', programa },
        { id: 'j', data, nome_parte: programa.treasures[1].title, nome: 'Rui', programa },
        { id: 'm', data, nome_parte: '4. Iniciando conversas: (2 min)', nome: 'Bia', parte_id: 'ministerio_0_1', programa },
        { id: 'v', data, nome_parte: '5. Tema de consideração (15 min): Consideração', nome: 'Leo', programa },
        { id: 'p', data, nome_parte: 'Presidente', nome: 'João', programa },
        { id: 'c', data, nome_parte: 'Comentários iniciais (1 min)', nome: 'João', programa },
        { id: 'f', data, nome_parte: 'Comentários finais (3 min ou menos)', nome: 'João', programa },
        { id: 's', data, nome_parte: 'Cântico 17', nome: 'João', programa },
        { id: 'l', data: '2029-12-20', nome_parte: '1. Legado sem programação (10 min)', nome: 'Ana' },
    ]);
    assert.deepEqual(history.map(entry => entry.parte), [
        'Tesouros da Palavra de Deus', 'Joias espirituais', 'Iniciando conversas', 'Outra parte de Nossa Vida Cristã', 'Presidência', 'Tesouros da Palavra de Deus'
    ]);
    const treasures = lifeMinistryHistoryParts.find(part => part.nome === 'Tesouros da Palavra de Deus');
    assert.deepEqual(history.filter(entry => entry.parte === treasures.id).map(entry => entry.nome), ['Ana', 'Ana']);
    assert.deepEqual(history.filter(entry => entry.parte === 'Presidência').map(entry => entry.nome), ['João']);
    assert.equal(history.find(entry => entry.id === 't').tema, 'Tema fictício da semana');
    assert.equal(history.find(entry => entry.id === 'm').tema, 'Iniciando conversas: DE CASA EM CASA.');
    assert.equal(history.find(entry => entry.id === 'p').tema, undefined);
    assert.ok(lifeMinistryHistoryParts.every(part => !/Comentários|Cântico/.test(part.nome)));
});

test('Life and Ministry history pairs each scheduled participant with the correct assistant or reader', () => {
    const data = '2030-01-10';
    const first = '4. Iniciando conversas: (2 min)';
    const second = '5. Iniciando conversas: (2 min)';
    const study = '6. Estudo bíblico de congregação: Lição fictícia (30 min)';
    const programa = {
        ministry: [{ title: first + ' DE CASA EM CASA.' }, { title: second + ' TESTEMUNHO INFORMAL.' }],
        living: [{ title: study }],
        participantes_externos: [{ parte_id: 'ministerio_0_2', nome_parte: first, nome_completo: 'Bia' }],
    };
    const history = buildLifeMinistryHistory([
        { id: 'vida-9', nome_parte: first, nome: 'Ana' },
        { id: 'vida-10', nome_parte: second, nome: 'Rui' },
        { id: 'vida-11', nome_parte: second, nome: 'Lia' },
        { id: 'vida-12', nome_parte: study, nome: 'Leo' },
        { id: 'vida-13', nome_parte: study, nome: 'Ivo' },
        { id: 'externo-1', nome_parte: first, nome: 'Bia', parte_id: 'ministerio_0_2' },
    ].map(row => ({ ...row, data, programa })));
    const [firstStudent, secondStudent, assistant, conductor, reader, external] = history;
    assert.equal(firstStudent.ajudante, 'Bia');
    assert.equal(secondStudent.ajudante, 'Lia');
    assert.equal(assistant.titular, 'Rui');
    assert.equal(assistant.secundario, true);
    assert.equal(conductor.leitor, 'Ivo');
    assert.equal(reader.funcao, 'Leitor');
    assert.equal(external.titular, 'Ana');
    assert.equal(external.secundario, true);
});

test('Life and Ministry history loads the three-month window by part and past history by publisher', async () => {
    const queries = [];
    const client = { query: async (sql, params) => {
        queries.push({ sql, params });
        if (sql.includes('FROM publicadores\n')) return { rows: [{ id: 900001, nome: 'Ana' }] };
        return { rows: [
            { id: 'vida-1', data: '2030-01-01', publicador_id: 900001, nome: 'Ana', nome_parte: 'Presidente' },
            { id: 'vida-2', data: '2030-01-01', publicador_id: 900002, nome: 'Rui', nome_parte: 'Ajudante' },
        ] };
    }, release() {} };
    const { GET } = loadRoute('../../app/api/admin/get-historico-designacoes/vida-ministerio/route.js', {
        Pool: class { async connect() { return client; } },
        buildLifeMinistryHistory, getLifeMinistryHistory, lifeMinistryHistoryParts,
    });
    const url = 'https://example.test/api/admin/get-historico-designacoes/vida-ministerio';
    assert.equal((await GET({ url: url + '?publicador=abc' })).status, 400);
    assert.equal(queries.length, 0);
    const recent = await GET({ url });
    assert.equal(recent.body.publicadores[0].nome, 'Ana');
    assert.match(queries[0].sql, /INTERVAL '3 months'/);
    assert.match(queries[0].sql, /participantes_externos/);
    assert.match(queries[0].sql, /m\.cancelada = TRUE/);
    const publisher = await GET({ url: url + '?publicador=900001' });
    assert.deepEqual(queries.at(-1).params, ['900001']);
    assert.match(queries.at(-1).sql, /d\.publicador_id = \$1 AND d\.data_reuniao <=/);
    assert.match(queries.at(-1).sql, /ORDER BY h\.data DESC, h\.ordem/);
    assert.doesNotMatch(queries.at(-1).sql, /INTERVAL '3 months'/);
    assert.equal(publisher.body.designacoes.length, 1);
    assert.equal(publisher.body.designacoes[0].ajudante, 'Rui');
});
