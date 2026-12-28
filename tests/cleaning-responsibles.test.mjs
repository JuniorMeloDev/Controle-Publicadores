import test from 'node:test';
import assert from 'node:assert/strict';
import { loadModule, loadRoute } from './helpers/load-source.mjs';

const { getCleaningResponsibles, changeCleaningGroup } = await loadModule('../../app/lib/cleaning-responsibles.js');
const { eligibleCleaningGroup, validateCleaningGroups } = await loadModule('../../app/lib/cleaning-groups.js');

test('responsáveis padrão incluem SG e ajudante, um por linha, sem nomes vazios ou repetidos', () => {
  assert.equal(getCleaningResponsibles({ superintendente_nome: ' Fictício Exemplo ', ajudante_nome: 'Ajudante Teste' }), 'Fictício Exemplo\nAjudante Teste');
  assert.equal(getCleaningResponsibles({ superintendente_nome: 'Fictício Exemplo' }), 'Fictício Exemplo');
  assert.equal(getCleaningResponsibles({ superintendente_nome: 'Fictício Exemplo', ajudante_nome: 'Fictício Exemplo' }), 'Fictício Exemplo');
  assert.equal(getCleaningResponsibles(), '');
});

test('trocar grupo atualiza sugestões e preserva responsáveis manuais', () => {
  assert.equal(changeCleaningGroup('SG anterior\nAjudante anterior', 'SG anterior\nAjudante anterior', 'Novo SG'), 'Novo SG');
  assert.equal(changeCleaningGroup('', '', 'Novo SG'), 'Novo SG');
  assert.equal(changeCleaningGroup('Outro responsável', 'SG anterior', 'Novo SG'), 'Outro responsável');
});

test('consulta dos responsáveis exige autorização antes de acessar o banco', async () => {
  const denied = { status: 403 };
  const route = loadRoute('../../app/api/admin/limpeza/grupos/route.js', {
    authorizeRequest: async () => denied,
    Pool: class { connect() { throw new Error('Não deveria acessar o banco'); } },
  });
  assert.equal(await route.GET({ url: 'http://localhost/api/admin/limpeza/grupos' }), denied);
});

test('consulta dos responsáveis retorna nomes com acesso privado e libera conexão', async () => {
  let released = false;
  const rows = [{ id: 1, nome_grupo: 'Opala', superintendente_nome: 'Fictício Exemplo', ajudante_nome: 'Ajudante Teste' }];
  const client = { query: async sql => { assert.ok(sql.includes(eligibleCleaningGroup)); return { rows }; }, release() { released = true; } };
  const route = loadRoute('../../app/api/admin/limpeza/grupos/route.js', {
    Pool: class { async connect() { return client; } },
    ensureGroupLeadership: async () => {}, eligibleCleaningGroup,
  });
  const response = await route.GET({ url: 'http://localhost/api/admin/limpeza/grupos' });
  assert.equal(response.status, 200);
  assert.equal(response.body, rows);
  assert.equal(released, true);
});

test('Limpeza Geral salva e edita uma designação com vários grupos ativos', async () => {
  const calls = [];
  const client = { async query(sql, params) {
    calls.push({ sql, params });
    if (sql.includes('FROM grupos g')) return { rows: params[0].filter(id => id < 4).map(id => ({ id })) };
    if (sql.includes('SELECT * FROM limpeza_semanal')) return { rows: [{ id: 5, reuniao_id: 30, grupos_ids: [1, 2] }] };
    if (sql.includes('RETURNING *')) return { rows: [{ id: 5 }] };
    return { rows: [] };
  }, release() {} };
  const route = loadRoute('../../app/api/admin/limpeza/route.js', {
    Pool: class { connect() { return client; } },
    getUserIdFromRequest: () => 1, getUserPermissions: async () => ({}), isAllowed: () => true,
    registerAuditLog: async () => {}, validateCleaningGroups,
    lockAssignmentMeeting: async () => ({ data: '2030-01-09' }),
  });
  const submit = (method, grupos_ids) => route[method]({ json: async () => ({ id: 5, reuniao_id: 30, tarefas: 'Varrer', grupos_ids }) });
  assert.equal((await submit('POST', [1, 2, 1])).status, 200);
  assert.deepEqual(Array.from(calls.find(call => call.sql.includes('INSERT INTO')).params.slice(4)), [30, [1, 2]]);
  assert.equal(calls.some(call => call.sql.includes('SELECT id FROM limpeza_semanal')), false);
  assert.equal((await submit('PUT', [2, 3])).status, 200);
  assert.deepEqual(calls.find(call => call.sql.includes('UPDATE limpeza_semanal')).params.at(-1), [2, 3]);
  assert.equal((await submit('POST', [1, 4])).status, 400);
  assert.equal(calls.at(-1).sql, 'ROLLBACK');
});
