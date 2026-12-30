import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import vm from 'node:vm';
import { loadModule, loadRoute } from './helpers/load-source.mjs';

const { getPartTitles, isStudentAssignmentSlot } = await loadModule('../../app/lib/life-ministry-parts.js');
const { limparNomeDeEstudante } = await loadModule('../../app/lib/estudantes-vida-ministerio.js');
const { canAccessRoute } = await loadModule('../../app/lib/route-access.js');

// Names, dates and IDs below are fictitious. These tests never connect to a database.
const guest = 'Estudante Fictício Ômega';
const publisher = 'Publicador Fictício Alfa';
const schedule = {
    weekDate: 'Semana fictícia de 2030',
    treasures: [{ title: 'Leitura da Bíblia (4 min)' }],
    ministry: [{ title: 'Iniciando conversas (3 min)' }], living: []
};

test('a student can be registered with two names and listed by assignment viewers', async () => {
    const rota = '/api/admin/estudantes';
    const acesso = { permissions: { pages: { designacoes: true }, actions: {} } };
    assert.equal(canAccessRoute(acesso, rota, 'GET'), true);
    assert.equal(canAccessRoute(acesso, rota, 'POST'), false);
    assert.equal(canAccessRoute({ permissions: { pages: { publicadores: true }, actions: { publicadores_editar: true } } }, rota, 'POST'), true);

    const calls = [];
    const client = { async query(sql, params) {
        calls.push(sql);
        if (sql.includes('INSERT INTO estudantes_vida_ministerio')) {
            assert.deepEqual(Array.from(params), [guest, 'Ômega']);
            return { rows: [{ id: 34, nome_completo: guest, nome_chamado: 'Ômega' }] };
        }
        return { rows: [] };
    }, release() {} };
    const route = loadRoute('../../app/api/admin/estudantes/route.js', {
        Pool: class { connect() { return client; } }, limparNomeDeEstudante,
        prepararCadastroDeEstudantes: async () => {}, registerAuditLog: async () => {}, getUserIdFromRequest: () => 7,
    });
    const result = await route.POST({ json: async () => ({ nome_completo: ` ${guest} `, nome_chamado: ' Ômega ' }) });
    assert.equal(result.status, 201);
    assert.equal(result.body.nome_chamado, 'Ômega');
    assert.equal(calls.at(-1), 'COMMIT');
    assert.equal(calls.some(sql => sql.includes('INSERT INTO publicadores')), false);
});

function savingRoute(specialParticipants = [], estudantes = []) {
    const calls = [];
    const client = { query: async (sql, params) => {
        calls.push({ sql, params });
        if (sql.includes('SELECT id, nome_completo')) return { rows: [{ id: 900001, nome_completo: publisher }] };
        if (sql.includes('INSERT INTO designacoes_reuniao')) return { rows: [{ id: 940001 }] };
        return { rows: [] };
    }, release() {} };
    const route = loadRoute('../../app/api/admin/salvar-designacoes/route.js', {
        Pool: class { connect() { return client; } },
        getUserIdFromRequest: () => 990001, getUserPermissions: async () => ({}),
        isAllowed: () => true, registerAuditLog: async () => {}, getPartTitles, isStudentAssignmentSlot,
        limparNomeDeEstudante, localizarEstudantesPorNome: async (_client, nomes) => estudantes.filter(pessoa => nomes.includes(pessoa.nome_completo.toLowerCase())),
        getSpecialParticipants: async () => specialParticipants
    });
    return { ...route, calls };
}

test('a student without a publisher record is saved in the program without creating a publisher', async () => {
    const route = savingRoute();
    const result = await route.POST({ json: async () => ({
        scheduleData: schedule, meetingDate: '2030-01-09', assignments: { tesouro_0: guest, presidente: publisher }
    }) });
    assert.equal(result.status, 201);
    const program = JSON.parse(route.calls.find(c => c.sql.includes('INSERT INTO reunioes_dados')).params[1]);
    assert.equal(program.participantes_externos[0].nome_completo, guest);
    assert.equal(program.participantes_externos[0].parte_id, 'tesouro_0');
    assert.equal(route.calls.filter(c => c.sql.includes('INSERT INTO designacoes_reuniao')).length, 1);
    assert.equal(route.calls.some(c => c.sql.includes('INSERT INTO publicadores')), false);
});

test('registered students can be selected as student or assistant without a publisher assignment record', async () => {
    const estudante = { id: 34, nome_completo: guest, nome_chamado: 'Ômega' };
    const parts = getPartTitles(schedule);
    assert.equal(isStudentAssignmentSlot('tesouro_0', parts.tesouro_0), true);
    assert.equal(isStudentAssignmentSlot('tesouro_1', 'Joias espirituais (10 min)'), false);
    assert.equal(isStudentAssignmentSlot('tesouro_2', 'Leitura da Bíblia (4 min)'), true);
    assert.equal(isStudentAssignmentSlot('ministerio_0_1', parts.ministerio_0_1), true);
    assert.equal(isStudentAssignmentSlot('ministerio_0_2', parts.ministerio_0_2), true);
    assert.equal(isStudentAssignmentSlot('ministerio_0_2', 'Consideração (5 min)'), false);
    const route = savingRoute([], [estudante]);
    const save = async slot => route.POST({ json: async () => ({
        scheduleData: schedule, meetingDate: '2030-01-09', assignments: { [slot]: guest }
    }) });
    assert.equal((await save('oracao_final')).status, 400);
    for (const slot of ['ministerio_0_1', 'ministerio_0_2']) {
        assert.equal((await save(slot)).status, 201);
        const saved = JSON.parse(route.calls.findLast(call => call.sql.includes('INSERT INTO reunioes_dados')).params[1]);
        assert.deepEqual(saved.participantes_externos[0], {
            parte_id: slot, nome_parte: parts[slot], nome_completo: guest, estudante_id: 34, nome_chamado: 'Ômega',
        });
    }
    assert.equal(route.calls.some(call => call.sql.includes('INSERT INTO designacoes_reuniao')), false);
});

test('saving only an assistant records the explicit slot for the history', async () => {
    const route = savingRoute();
    const result = await route.POST({ json: async () => ({
        scheduleData: schedule, meetingDate: '2030-01-09', assignments: { ministerio_0_2: publisher },
    }) });
    assert.equal(result.status, 201);
    const record = route.calls.find(call => call.sql.includes("'{designacoes_slots}'"));
    assert.deepEqual(JSON.parse(record.params[1]), { 940001: 'ministerio_0_2' });
});

test('participants without records cannot be silently assigned as chairman', async () => {
    const route = savingRoute();
    const result = await route.POST({ json: async () => ({
        scheduleData: schedule, meetingDate: '2030-01-09', assignments: { presidente: guest }
    }) });
    assert.equal(result.status, 400);
    assert.ok(route.calls.some(c => c.sql === 'ROLLBACK'));
    assert.equal(route.calls.some(c => c.sql.includes('INSERT INTO reunioes_dados')), false);
});

test('configured special participants can take meeting parts without publisher records', async () => {
    const route = savingRoute([{ papel: 'superintendente', nome_completo: guest }]);
    const result = await route.POST({ json: async () => ({
        scheduleData: schedule, meetingDate: '2030-01-09', assignments: { presidente: guest }
    }) });
    assert.equal(result.status, 201);
    const program = JSON.parse(route.calls.find(c => c.sql.includes('INSERT INTO reunioes_dados')).params[1]);
    assert.equal(program.participantes_externos[0].nome_completo, guest);
    assert.equal(program.participantes_externos[0].parte_id, 'presidente');
    assert.equal(route.calls.some(c => /INSERT INTO (publicadores|designacoes_reuniao)/.test(c.sql)), false);
});

test('clearing an external student also clears the stored guest entry', async () => {
    const route = savingRoute();
    const result = await route.POST({ json: async () => ({
        scheduleData: { ...schedule, participantes_externos: [{ parte_id: 'tesouro_0', nome_completo: guest }] },
        meetingDate: '2030-01-09', assignments: { tesouro_0: '' }
    }) });
    assert.equal(result.status, 201);
    const program = JSON.parse(route.calls.find(c => c.sql.includes('INSERT INTO reunioes_dados')).params[1]);
    assert.equal(program.participantes_externos.length, 0);
});

test('restoring an external student keeps student and assistant in the correct slots', () => {
    const source = readFileSync(new URL('../app/components/designacoes/LifeMinistryTab.jsx', import.meta.url), 'utf8');
    const truncate = source.slice(source.indexOf('function truncatePartTitle('), source.indexOf('function getGroupLabel('));
    const mapping = source.slice(source.indexOf('const mapSavedToAssignments ='), source.indexOf('const generateWhatsAppText ='));
    const context = vm.createContext({});
    vm.runInContext(truncate + mapping + '\nglobalThis.map = mapSavedToAssignments;', context);
    const title = 'Iniciando conversas (3 min)';
    const result = context.map([
        { nome_parte: title, nome_completo: publisher },
        { nome_parte: title, nome_completo: guest }
    ], { ...schedule, participantes_externos: [{ parte_id: 'ministerio_0_1', nome_completo: guest, nome_parte: title }] });
    assert.equal(result.ministerio_0_1, guest);
    assert.equal(result.ministerio_0_2, publisher);

    const assistantOnly = context.map([{ id: 940001, nome_parte: title, nome_completo: publisher }],
        { ...schedule, designacoes_slots: { 940001: 'ministerio_0_2' } });
    assert.equal(assistantOnly.ministerio_0_1, '');
    assert.equal(assistantOnly.ministerio_0_2, publisher);
});

test('special participants return to renamed Living parts and prayers after reload', () => {
    const source = readFileSync(new URL('../app/components/designacoes/LifeMinistryTab.jsx', import.meta.url), 'utf8');
    const truncate = source.slice(source.indexOf('function truncatePartTitle('), source.indexOf('function getGroupLabel('));
    const mapping = source.slice(source.indexOf('const mapSavedToAssignments ='), source.indexOf('const generateWhatsAppText ='));
    const context = vm.createContext({});
    vm.runInContext(truncate + mapping + '\nglobalThis.map = mapSavedToAssignments;', context);
    const title = 'Tenha a mais alta consideração por eles em amor';
    const savedSchedule = { ...schedule, living: [{ title }], participantes_externos: [
        { parte_id: 'vida_0', nome_completo: guest, nome_parte: title },
        { parte_id: 'oracao_final', nome_completo: guest, nome_parte: 'Oração Final' }
    ] };
    for (const rows of [[], savedSchedule.participantes_externos]) {
        const result = context.map(rows, savedSchedule);
        assert.equal(result.vida_0, guest);
        assert.equal(result.oracao_final, guest);
    }
});
