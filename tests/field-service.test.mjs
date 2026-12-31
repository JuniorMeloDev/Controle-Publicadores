import assert from 'node:assert/strict';
import test from 'node:test';
import { loadModule, loadRoute } from './helpers/load-source.mjs';

const { fieldId, fieldDate, fieldServiceYear, weeklyDates, validateFieldRecord, fieldOutingResults, isFieldOutingCompleted, usesGroupTerritories, isTerritoryAllowedForOuting } = await loadModule('../../app/lib/field-service.js');
const { mutateFieldService, readFieldService } = await loadModule('../../app/lib/field-service-server.js');
const { canAccessRoute } = await loadModule('../../app/lib/route-access.js');
const { prepareFieldMap, saveFieldMap } = await loadModule('../../app/lib/field-map.js');
const outing = overrides => ({ dirigente_publicador_id: 2, data: '2026-10-17', horario: '08:30', modalidade: 'territorio', grupos: [1], territorios: [3], ...overrides });

test('weekend shared leader defaults on and allows assigning distinct territories per group later', () => {
  const pending = validateFieldRecord('saidas', outing({ grupos: [1, 2], territorios: [] }));
  assert.equal(pending.dirigente_unico, true);
  assert.deepEqual(pending.territorios_por_grupo, {});
  const record = validateFieldRecord('saidas', { ...pending, territorios_por_grupo: { 1: [3], 2: [4, 5] } });
  assert.deepEqual(record.territorios, [3, 4, 5]);
  assert.deepEqual(record.territorios_por_grupo, { 1: [3], 2: [4, 5] });
  for (const mapping of [{ 1: [3], 2: [3] }, { 9: [3] }, [], 'invalid', { 1: '3' }]) {
    assert.throws(() => validateFieldRecord('saidas', { ...pending, territorios_por_grupo: mapping }));
  }
  assert.throws(() => validateFieldRecord('saidas', { ...pending, dirigente_unico: 'true' }));
  const separate = validateFieldRecord('saidas', { ...record, dirigente_unico: false });
  assert.equal(separate.dirigente_unico, false);
  assert.deepEqual(separate.territorios_por_grupo, {});
  assert.deepEqual(separate.territorios, [3, 4, 5]);
  const weekday = validateFieldRecord('saidas', { ...record, data: '2026-10-19' });
  assert.deepEqual(weekday.territorios_por_grupo, {});
});

test('a territory already owned on the map cannot be assigned to another participating group', async () => {
  const fixture = serviceFixture();
  await assert.rejects(mutateFieldService(fixture.client, { entity: 'saidas', action: 'save', record: outing({
    grupos: [1, 2], territorios_por_grupo: { 2: [3] },
  }) }), /pertence a outro grupo/);
  assert.ok(!fixture.calls.some(call => call.sql.startsWith('INSERT')));
});

test('shared outings with a group still awaiting territories remain on the agenda', () => {
  const row = outing({ id: 1, dirigente_unico: true, grupos: [1, 2], territorios_por_grupo: { 1: [3] } });
  const results = [{ saida_id: 1, territorio_id: 3, resultado: 'concluido' }];
  assert.equal(isFieldOutingCompleted(row, [], results), false);
  assert.equal(isFieldOutingCompleted({ ...row, grupos: [1] }, [], results), true);
});

test('agenda hides only outings whose own territories have all been completed', () => {
  const row = outing({ id: 10, territorios: [3, 4] });
  const results = [
    { saida_id: 10, territorio_id: 3, resultado: 'concluido' },
    { saida_id: 10, territorio_id: 4, resultado: 'parcial', designacao_id: 40 },
  ];
  assert.equal(isFieldOutingCompleted(row, [], results), false);
  assert.equal(isFieldOutingCompleted(row, [], [...results.slice(0, 1), { ...results[1], resultado: 'nao_trabalhado' }]), false);
  assert.equal(isFieldOutingCompleted(row, [], results.map(result => ({ ...result, resultado: 'concluido' }))), true);
  const assignment = { id: 40, territorio_id: 4, data_conclusao: '2026-10-18' };
  assert.equal(isFieldOutingCompleted(row, [assignment], results), true);
  assert.deepEqual(fieldOutingResults(row, [assignment], results), [
    results[0], { territorio_id: 4, resultado: 'concluido', data: '2026-10-18' },
  ]);
  const transferred = { ...assignment, data_conclusao: null, data_transferencia: '2026-10-19' };
  assert.equal(isFieldOutingCompleted(row, [transferred], results), true);
  assert.deepEqual(fieldOutingResults(row, [transferred], results), [
    results[0], { territorio_id: 4, resultado: 'transferido', data: '2026-10-19' },
  ]);
  assert.equal(isFieldOutingCompleted(row, [{ ...assignment, id: 99 }], results), false);
  assert.equal(isFieldOutingCompleted(row, [{ ...assignment, data_conclusao: null }], results), false);
  const deliveries = [3, 4].map(territorio_id => ({ territorio_id, data_conclusao: '2026-10-18', observacoes: 'Entrega registrada pela saída 10.' }));
  assert.equal(isFieldOutingCompleted(row, deliveries), true);
  assert.equal(isFieldOutingCompleted(row, deliveries.map(item => ({ ...item, observacoes: 'Entrega registrada pela saída 9.' }))), false);
  assert.equal(isFieldOutingCompleted({ ...row, id: 11 }, deliveries, results), false);
  assert.equal(isFieldOutingCompleted(outing({ id: 10, territorios: [] })), false);
  assert.equal(isFieldOutingCompleted(outing({ id: 10, modalidade: 'cartas' }), deliveries, results), false);
});

test('a completion from history is shown while other territories of the same outing remain pending', () => {
  const row = outing({ id: 60, territorios: [3, 4, 5] });
  const assignments = [
    { id: 1, territorio_id: 3, data_conclusao: '2026-10-18', observacoes: 'Entrega registrada pela saída 60.' },
    { id: 2, territorio_id: 4, data_conclusao: null, observacoes: 'Entrega registrada pela saída 60.' },
    { id: 3, territorio_id: 5, data_conclusao: '2026-10-18', observacoes: 'Entrega registrada pela saída 59.' },
  ];
  assert.deepEqual(fieldOutingResults(row, assignments), [
    { territorio_id: 3, resultado: 'concluido', data: '2026-10-18' },
  ]);
  assert.equal(isFieldOutingCompleted(row, assignments), false);
});

test('field records reject invalid IDs, dates, map protocols and malformed lists', () => {
  for (const value of [true, -1, 0, '1.5', '2x', 2147483648]) assert.throws(() => fieldId(value));
  for (const date of ['2026-02-29', '2026-13-01', '2026-01-32', '17/10/2026', '1800-01-01']) assert.throws(() => fieldDate(date));
  assert.equal(fieldDate('2028-02-29'), '2028-02-29');
  for (const mapa_url of ['javascript:alert(1)', 'data:text/html,test', 'https://user:secret@example.com', 'not a URL']) assert.throws(() => validateFieldRecord('locais', { nome: 'Local', mapa_url }));
  assert.equal(validateFieldRecord('locais', { nome: ' Local ', mapa_url: 'https://maps.google.com' }).nome, 'Local');
  assert.throws(() => validateFieldRecord('saidas', outing({ grupos: '1' })));
  assert.throws(() => validateFieldRecord('saidas', outing({ horario: '25:70' })));
  assert.throws(() => validateFieldRecord('saidas', outing({ modalidade: '__proto__' })));
  assert.deepEqual(validateFieldRecord('saidas', outing({ grupos: ['1', 1] })).grupos, [1]);
  assert.deepEqual(validateFieldRecord('saidas', outing({ modalidade: 'cartas' })).territorios, []);
});

test('weekly recurrence crosses calendar boundaries and service years change in September', () => {
  assert.deepEqual(weeklyDates('2026-12-26', 3), ['2026-12-26', '2027-01-02', '2027-01-09']);
  for (const count of [0, 13, 1.5, NaN]) assert.throws(() => weeklyDates('2026-10-17', count));
  assert.equal(fieldServiceYear('2026-08-31'), 2026);
  assert.equal(fieldServiceYear('2026-09-01'), 2027);
  assert.throws(() => validateFieldRecord('designacoes', { territorio_id: 1, publicador_id: 2, data_designacao: '2026-10-17', data_conclusao: '2026-10-16' }));
});

test('field-service authorization separates read access from explicit edit grants', () => {
  const access = { permissions: { pages: { designacoes: true }, actions: {} } };
  assert.equal(canAccessRoute(access, '/api/admin/servico-campo'), true);
  assert.equal(canAccessRoute(access, '/api/admin/servico-campo', 'POST'), false);
  access.permissions.actions.servico_campo_editar = true;
  assert.equal(canAccessRoute(access, '/api/admin/servico-campo', 'POST'), true);
  assert.equal(canAccessRoute({ permissions: {} }, '/api/admin/servico-campo'), false);
});

function serviceFixture({ conflict = false, inactive = false, existing = {}, overlap = false } = {}) {
  const calls = [];
  const client = { query: async (sql, params = []) => {
    calls.push({ sql, params });
    if (sql.includes('FOR SHARE')) return { rows: params[0].map(id => ({ id, ativo: !inactive, mapa_grupo_id: 1 })) };
    if (sql.includes('FOR UPDATE')) return { rows: Object.keys(existing).length ? [existing] : [] };
    if (sql.startsWith('SELECT id FROM campo_saidas')) return { rows: conflict ? [{ id: 99 }] : [] };
    if (sql.startsWith('SELECT id FROM campo_designacoes')) return { rows: overlap ? [{ id: 99 }] : [] };
    if (sql.startsWith('INSERT') || sql.startsWith('UPDATE') || sql.startsWith('DELETE')) return { rows: [{ id: calls.length }] };
    return { rows: [] };
  } };
  return { client, calls };
}

test('outing handover is automatic, requires leader and creates open deliveries only once for recurring outings', async () => {
  const fixture = serviceFixture();
  const result = await mutateFieldService(fixture.client, { entity: 'saidas', action: 'save', registrar_entrega: false,
    record: outing({ dirigente_publicador_id: 2, territorios: [3, 4], semanas: 3 }) });
  assert.equal(result.entregas, 2);
  const deliveries = fixture.calls.filter(call => call.sql.startsWith('INSERT INTO campo_designacoes'));
  assert.equal(deliveries.length, 2);
  for (const delivery of deliveries) {
    assert.equal(delivery.params[1], 2);
    assert.equal(delivery.params[2], '2026-10-17');
    assert.equal(delivery.params[3], null);
  }
  for (const record of [outing({ dirigente_publicador_id: null }), outing({ dirigente_publicador_id: 2, territorios: [] }), outing({ dirigente_publicador_id: 2, modalidade: 'cartas' })]) {
    await assert.rejects(mutateFieldService(serviceFixture().client, { entity: 'saidas', action: 'save', registrar_entrega: true, record }), /dirigente/);
  }
});

test('an outing cannot hand over territories already assigned in the period', async () => {
  await assert.rejects(mutateFieldService(serviceFixture({ overlap: true }).client, {
    entity: 'saidas', action: 'save', registrar_entrega: true, record: outing({ dirigente_publicador_id: 2 })
  }), error => error.status === 409);
});

test('editing an outing synchronizes its pending deliveries without touching completed or unrelated records', async () => {
  const fixture = serviceFixture({ existing: { id: 11, grupos: [1], territorios: [7, 8] } });
  const original = fixture.client.query;
  fixture.client.query = async (sql, params) => {
    if (sql.includes('WHERE observacoes = $1 FOR UPDATE')) {
      assert.equal(params[0], 'Entrega registrada pela saída 11.');
      return { rows: [
        { id: 70, territorio_id: 7, publicador_id: 2, data_designacao: '2026-10-17', data_conclusao: null },
        { id: 80, territorio_id: 8, publicador_id: 2, data_designacao: '2026-10-17', data_conclusao: null },
      ] };
    }
    return original(sql, params);
  };
  const result = await mutateFieldService(fixture.client, { entity: 'saidas', action: 'save',
    record: outing({ id: 11, dirigente_publicador_id: 2, territorios: [8] }) });
  assert.equal(result.entregas_sincronizadas, true);
  assert.deepEqual(fixture.calls.filter(call => call.sql.startsWith('DELETE FROM campo_designacoes')).map(call => call.params[0]), [70]);
  assert.equal(fixture.calls.filter(call => call.sql.startsWith('INSERT INTO campo_designacoes')).length, 0);
  assert.equal(result.entregas_anteriores_removidas[0].territorio_id, 7);
});

test('changing the leader after results preserves existing work and reassigns only unused linked deliveries', async () => {
  const old = validateFieldRecord('saidas', outing({ id: 11, dirigente_publicador_id: 2, grupos: [1, 2],
    territorios_por_grupo: { 1: [3, 4, 5], 2: [6, 7, 8, 9] } }));
  const fixture = serviceFixture({ existing: old });
  const original = fixture.client.query;
  const delivery = (territory, extra) => ({ id: territory * 10, territorio_id: territory, publicador_id: 2,
    data_designacao: old.data, ...extra });
  fixture.client.query = async (sql, params) => {
    if (sql.startsWith('SELECT territorio_id FROM campo_saida_resultados')) {
      return { rows: [{ territorio_id: 3 }, { territorio_id: 4 }, { territorio_id: 5 }] };
    }
    if (sql.includes('FOR SHARE OF g, p')) {
      assert.deepEqual(params, [2, 12]);
      return { rows: [{ publicador_id: 12 }] };
    }
    if (sql.includes('WHERE observacoes = $1 FOR UPDATE')) {
      return { rows: [
        delivery(3, { data_conclusao: old.data }),
        delivery(4),
        delivery(6),
        delivery(7, { designacao_anterior_id: 100 }),
        delivery(8, { quadras_concluidas: ['quadra-a'] }),
      ] };
    }
    return original(sql, params);
  };
  const result = await mutateFieldService(fixture.client, {
    entity: 'saidas', action: 'save', record: { ...old, dirigente_publicador_id: 12 },
  });
  const update = fixture.calls.find(call => call.sql.startsWith('UPDATE campo_saidas'));
  assert.match(update.sql, /dirigente_publicador_id/);
  assert.equal(update.params[2], 12);
  assert.deepEqual(fixture.calls.filter(call => call.sql.startsWith('DELETE FROM campo_designacoes')).map(call => call.params), [[60]]);
  assert.deepEqual(fixture.calls.filter(call => call.sql.startsWith('INSERT INTO campo_designacoes'))
    .map(call => call.params.slice(0, 3)), [[6, 12, old.data], [9, 12, old.data]]);
  assert.deepEqual(result.entregas_anteriores_removidas.map(row => row.id), [60]);
  assert.ok(!fixture.calls.some(call => /^(UPDATE|DELETE FROM) campo_saida_resultados/.test(call.sql)));
});

test('an outing with results still rejects date and territory changes', async () => {
  const old = validateFieldRecord('saidas', outing({ id: 11, dirigente_publicador_id: 2, territorios: [3, 4] }));
  for (const update of [{ data: '2026-10-18' }, { territorios: [3] }, { territorios_por_grupo: { 1: [3] } }]) {
    const fixture = serviceFixture({ existing: old });
    const original = fixture.client.query;
    fixture.client.query = async (sql, params) => sql.startsWith('SELECT territorio_id FROM campo_saida_resultados')
      ? { rows: [{ territorio_id: 3 }] } : original(sql, params);
    await assert.rejects(mutateFieldService(fixture.client, {
      entity: 'saidas', action: 'save', record: { ...old, dirigente_publicador_id: 12, ...update },
    }), error => error.status === 409 && /já tem resultados/.test(error.message));
    assert.ok(!fixture.calls.some(call => call.sql.startsWith('UPDATE')));
  }
});

test('recurring outings are planned separately from territory handovers and conclusions', async () => {
  const fixture = serviceFixture();
  const result = await mutateFieldService(fixture.client, { entity: 'saidas', action: 'save', record: outing({ semanas: 3, territorios: [] }) });
  assert.equal(result.ids.length, 3);
  assert.ok(fixture.calls[0].sql.includes('pg_advisory_xact_lock'));
  assert.deepEqual(fixture.calls.filter(call => call.sql.startsWith('INSERT')).map(call => call.params[0]), ['2026-10-17', '2026-10-24', '2026-10-31']);
  assert.ok(!fixture.calls.some(call => /(?:INSERT INTO|UPDATE) campo_designacoes/.test(call.sql)));
});

test('manual weekend outings reject territories owned by other groups before writing', async () => {
  for (const date of ['2026-10-17', '2026-10-18']) {
    for (const owner of [2, 3]) {
      const fixture = serviceFixture();
      const originalQuery = fixture.client.query;
      fixture.client.query = async (sql, params) => sql.startsWith('SELECT id, mapa_grupo_id')
        ? { rows: [{ id: 3, mapa_grupo_id: owner }] } : originalQuery(sql, params);
      await assert.rejects(mutateFieldService(fixture.client, { entity: 'saidas', action: 'save', record: outing({ data: date }) }), /vinculados no mapa/);
      assert.ok(!fixture.calls.some(call => call.sql.startsWith('INSERT')));
    }
  }
});

test('unmapped territories remain generic until their group is defined', async () => {
  for (const date of ['2026-11-21', '2026-11-22']) {
    const record = outing({ data: date, grupos: [1], territorios: [3] });
    assert.equal(usesGroupTerritories(record), true);
    assert.equal(isTerritoryAllowedForOuting({ mapa_grupo_id: null }, record), true);
    assert.equal(isTerritoryAllowedForOuting({}, record), true);
    assert.equal(isTerritoryAllowedForOuting({ mapa_grupo_id: 1 }, record), true);
    assert.equal(isTerritoryAllowedForOuting({ mapa_grupo_id: 2 }, record), false);
    const fixture = serviceFixture();
    const original = fixture.client.query;
    fixture.client.query = async (sql, params) => sql.startsWith('SELECT id, mapa_grupo_id')
      ? { rows: [{ id: 3, mapa_grupo_id: null }] } : original(sql, params);
    await mutateFieldService(fixture.client, { entity: 'saidas', action: 'save', record });
    assert.ok(fixture.calls.some(call => call.sql.startsWith('INSERT INTO campo_saidas')));
  }
});

test('monthly routines can repeat without territories and fill each date independently', async () => {
  const fixture = serviceFixture();
  const result = await mutateFieldService(fixture.client, { entity: 'saidas', action: 'save', record: outing({
    dirigente_publicador_id: 2, semanas: 4, territorios: [], local_id: 1,
  }) });
  assert.equal(result.ids.length, 4);
  assert.ok(!fixture.calls.some(call => call.sql.startsWith('INSERT INTO campo_designacoes')));
  const weekday = serviceFixture();
  await mutateFieldService(weekday.client, { entity: 'saidas', action: 'save', record: outing({ data: '2026-10-20', grupos: [2] }) });
  assert.ok(!weekday.calls.some(call => call.sql.startsWith('SELECT id, mapa_grupo_id')));
  const congregation = serviceFixture();
  await mutateFieldService(congregation.client, { entity: 'saidas', action: 'save', record: outing({ grupos: [] }) });
  assert.ok(!congregation.calls.some(call => call.sql.startsWith('SELECT id, mapa_grupo_id')));
});

test('any existing publisher can lead directly without a leader registration', async () => {
  const fixture = serviceFixture();
  await mutateFieldService(fixture.client, { entity: 'saidas', action: 'save', record: outing({ dirigente_publicador_id: 29 }) });
  const reference = fixture.calls.find(call => call.sql.startsWith('SELECT id FROM publicadores'));
  assert.deepEqual(reference.params, [[29]]);
  assert.ok(!fixture.calls.some(call => call.sql.includes('campo_dirigentes')));
  const insert = fixture.calls.find(call => call.sql.startsWith('INSERT'));
  assert.ok(insert.sql.includes('dirigente_publicador_id'));
  assert.equal(validateFieldRecord('saidas', outing({ dirigente_publicador_id: '' })).dirigente_publicador_id, null);
  assert.equal(validateFieldRecord('saidas', outing({ dirigente_id: 10 })).dirigente_id, null);
  await assert.rejects(mutateFieldService(fixture.client, { entity: 'dirigentes', action: 'save', record: { publicador_id: 29 } }), /Cadastro inválido/);
});

test('conflicts, inactive selections and overlapping handovers fail before insertion', async () => {
  for (const settings of [{ conflict: true }, { inactive: true }]) {
    const fixture = serviceFixture(settings);
    await assert.rejects(mutateFieldService(fixture.client, { entity: 'saidas', action: 'save', record: outing() }));
    assert.ok(!fixture.calls.some(call => call.sql.startsWith('INSERT')));
  }
  const fixture = serviceFixture({ overlap: true });
  await assert.rejects(mutateFieldService(fixture.client, { entity: 'designacoes', action: 'save', record: { territorio_id: 3, publicador_id: 2, data_designacao: '2026-10-17' } }), /já está designado/);
  assert.ok(!fixture.calls.some(call => call.sql.startsWith('INSERT')));
});

test('conclusion validates the handover date and refuses repeated completions', async () => {
  for (const [existing, date] of [[{ id: 1, data_designacao: '2026-10-17' }, '2026-10-16'], [{ id: 1, data_designacao: '2026-10-17', data_conclusao: '2026-10-18' }, '2026-10-19']]) {
    const fixture = serviceFixture({ existing });
    await assert.rejects(mutateFieldService(fixture.client, { entity: 'designacoes', action: 'complete', id: 1, data_conclusao: date }));
    assert.ok(!fixture.calls.some(call => call.sql.startsWith('UPDATE')));
  }
  const fixture = serviceFixture({ existing: { id: 1, data_designacao: '2026-10-17' } });
  await mutateFieldService(fixture.client, { entity: 'designacoes', action: 'complete', id: 1, data_conclusao: '2026-10-18' });
  assert.deepEqual(fixture.calls.find(call => call.sql.startsWith('UPDATE')).params, [1, '2026-10-18']);
});

function routeFixture({ allowed = true, auditFails = false, failSecond = false } = {}) {
  const fixture = serviceFixture();
  let inserted = 0;
  const query = fixture.client.query;
  fixture.client.release = () => {};
  fixture.client.query = async (sql, params) => {
    if (sql.startsWith('INSERT') && failSecond && ++inserted === 2) throw Object.assign(new Error('Duplicate'), { code: '23505' });
    return query(sql, params);
  };
  const pending = [], pushes = [];
  const route = loadRoute('../../app/api/admin/servico-campo/route.js', {
    after: task => pending.push(task), todayInBrazil: () => '2026-10-18',
    deliverBellPushes: async (_, args) => pushes.push(args.leaderOutings),
    Pool: class { async connect() { return fixture.client; } }, authorizeRequest: async () => allowed ? null : { status: 403 },
    readFieldService, mutateFieldService, prepareFieldMap, saveFieldMap, getUserIdFromRequest: () => 2,
    registerAuditLog: async (_client, entry) => { fixture.calls.push({ sql: 'AUDIT', entry }); if (auditFails) throw new Error('Audit failed'); }
  });
  return { ...fixture, route, pending, pushes };
}
const request = record => ({ json: async () => ({ action: 'save', entity: 'saidas', record }) });

test('API denies before reading the database and commits only after atomic audit', async () => {
  const denied = routeFixture({ allowed: false });
  assert.equal((await denied.route.POST(request(outing()))).status, 403);
  assert.equal((await denied.route.GET({})).status, 403);
  assert.equal(denied.calls.length, 0);
  const valid = routeFixture();
  assert.equal((await valid.route.POST(request(outing()))).status, 200);
  assert.equal(valid.calls[0].sql, 'BEGIN');
  assert.equal(valid.calls.at(-2).sql, 'AUDIT');
  assert.equal(valid.calls.at(-1).sql, 'COMMIT');
  assert.equal(valid.pushes.length, 0);
  assert.equal(valid.pending.length, 1);
  await valid.pending[0]();
  assert.ok(valid.pushes[0].length);
  const failed = routeFixture({ auditFails: true });
  assert.equal((await failed.route.POST(request(outing()))).status, 500);
  assert.equal(failed.calls.at(-1).sql, 'ROLLBACK');
  assert.equal(failed.pending.length, 0);
});

test('a failed recurring batch rolls back all outings; invalid payloads do not commit', async () => {
  const failed = routeFixture({ failSecond: true });
  assert.equal((await failed.route.POST(request(outing({ semanas: 3 })))).status, 409);
  assert.equal(failed.calls.at(-1).sql, 'ROLLBACK');
  const invalid = routeFixture();
  assert.equal((await invalid.route.POST(request(outing({ data: '2026-02-29' })))).status, 400);
  assert.equal(invalid.calls.at(-1).sql, 'ROLLBACK');
  assert.ok(!invalid.calls.some(call => call.sql.startsWith('INSERT')));
});

test('deleting an outing removes only its unused pending deliveries and returns them for audit', async () => {
  const fixture = serviceFixture();
  const result = await mutateFieldService(fixture.client, { action: 'delete', entity: 'saidas', id: 1 });
  const cleanup = fixture.calls.find(call => call.sql.startsWith('DELETE FROM campo_designacoes'));
  assert.deepEqual(cleanup.params, ['Entrega registrada pela saída 1.']);
  assert.match(cleanup.sql, /data_conclusao IS NULL/);
  assert.match(cleanup.sql, /NOT EXISTS .*campo_saida_resultados r WHERE r.designacao_id = d.id/);
  assert.equal(result.entregas_anteriores_removidas.length, 1);
  assert.ok(fixture.calls.indexOf(cleanup) > fixture.calls.findIndex(call => call.sql.startsWith('DELETE FROM campo_saidas')));
  await assert.rejects(mutateFieldService(fixture.client, { action: 'delete', entity: 'territorios', id: 1 }), /Desative/);
});

test('deleting a missing outing does not remove any deliveries', async () => {
  const calls = [];
  const client = { query: async sql => { calls.push(sql); return { rows: [] }; } };
  await assert.rejects(mutateFieldService(client, { action: 'delete', entity: 'saidas', id: 99 }), error => error.status === 404);
  assert.ok(!calls.some(sql => sql.startsWith('DELETE FROM campo_designacoes')));
});

test('deletion cleanup is audited and rolls back with the outing if the audit fails', async () => {
  for (const auditFails of [false, true]) {
    const fixture = routeFixture({ auditFails });
    const response = await fixture.route.POST({ json: async () => ({ action: 'delete', entity: 'saidas', id: 1 }) });
    assert.equal(response.status, auditFails ? 500 : 200);
    assert.ok(fixture.calls.some(call => call.sql.startsWith('DELETE FROM campo_designacoes')));
    assert.equal(fixture.calls.at(-2).sql, 'AUDIT');
    assert.equal(fixture.calls.at(-2).entry.details.entregas_anteriores_removidas.length, 1);
    assert.equal(fixture.calls.at(-1).sql, auditFails ? 'ROLLBACK' : 'COMMIT');
  }
});

test('territory and uploaded PDF save together and an audit failure rolls back both', async () => {
  const bytes = Buffer.from('%PDF-1.4\n%%EOF');
  const request = { headers: { get: () => 'multipart/form-data' }, formData: async () => new Map([
    ['dados', JSON.stringify({ action: 'save', entity: 'territorios', record: { numero: 7 } })],
    ['arquivo', { name: 'mapa.pdf', size: bytes.length, arrayBuffer: async () => bytes }]
  ]) };
  for (const auditFails of [false, true]) {
    const fixture = routeFixture({ auditFails });
    assert.equal((await fixture.route.POST(request)).status, auditFails ? 500 : 200);
    assert.ok(fixture.calls.some(call => call.sql.startsWith('INSERT INTO campo_territorios')));
    assert.ok(fixture.calls.some(call => call.sql.startsWith('INSERT INTO campo_mapas')));
    assert.equal(fixture.calls.at(-1).sql, auditFails ? 'ROLLBACK' : 'COMMIT');
  }
});
