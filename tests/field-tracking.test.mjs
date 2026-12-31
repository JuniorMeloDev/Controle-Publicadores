import test from 'node:test';
import assert from 'node:assert/strict';
import { fieldDashboard, marker } from '../app/lib/field-status.js';
import { fieldReminders } from '../app/lib/field-reminders.js';
import { canAccessRoute } from '../app/lib/route-access.js';
import { personalAction } from '../app/lib/personal-territories.js';

const today = '2026-12-31';
const outing = { id: 207, data: '2026-12-29', territorios: [14], dirigente_publicador_id: 9 };
const delivery = { id: 2, territorio_id: 14, publicador_id: 9, observacoes: marker(207), data_designacao: outing.data };
const data = {
  territorios: [{ id: 14, ativo: true, ultima_conclusao: '2026-12-15' }],
  saidas: [{ ...outing, id: 199, data: '2026-12-15' }, outing],
  designacoes: [{ ...delivery, id: 1, observacoes: marker(199), data_designacao: '2026-12-15', data_conclusao: '2026-12-15' }],
};
test('14 mantém a conclusão anterior e a saída sem entrega exige revisão', () => {
  const dashboard = fieldDashboard(data, today);
  assert.equal(dashboard.history[1].status, 'concluido');
  assert.equal(dashboard.pending.length, 0);
  assert.equal(dashboard.review[0].outing.id, 207);
  assert.equal(dashboard.current[0].status, 'atrasado');
  assert.equal(dashboard.review.length, 1);
  assert.equal(fieldDashboard({ ...data, saidas: data.saidas.slice(0,1) }, today).current[0].status, 'disponivel');
});
test('programado, designado, atrasado e parcial compartilham a mesma entrega', () => {
  const snapshot = { ...data, designacoes: [...data.designacoes, delivery] };
  for (const [day,status] of [['2026-12-28','programado'],[outing.data,'designado'],[today,'atrasado']]) {
    assert.equal(fieldDashboard(snapshot, day).current[0].status, status);
  }
  snapshot.resultados = [{ saida_id: 207, territorio_id: 14, designacao_id: 2, resultado: 'parcial' }];
  assert.equal(fieldDashboard(snapshot,today).current[0].status,'parcial');
  const closed = { ...snapshot, designacoes: [data.designacoes[0], { ...delivery, data_conclusao: today }] };
  assert.equal(fieldDashboard(closed,today).pending.length,0);
  assert.equal(fieldDashboard(closed,today).current[0].status,'disponivel');
});
test('avisos respeitam horários, papéis, ciclos, resumos e a exclusão de saídas antigas', () => {
  const row = { id: 8, automatic: true, data: '2026-12-28', horario: '08:30', personal: true, numero: 14, nome: 'A' };
  const notices = (day, hour, patch) => fieldReminders([{ ...row, ...patch }], day, hour);
  assert.equal(notices(row.data,18).length,0);
  assert.equal(notices(row.data,19,{ horario: '19:30' }).length,0);
  assert.equal(notices(row.data,19,{ horario: 'Pós reunião' }).length,0);
  assert.equal(notices(row.data,19)[0].id, notices('2026-12-29',7)[0].id);
  assert.notEqual(notices(row.data,19)[0].id, notices('2026-12-29',8)[0].id);
  const primeiroDia = notices('2026-12-29',8)[0].id;
  assert.equal(primeiroDia, notices('2026-12-30',7)[0].id);
  assert.notEqual(primeiroDia, notices('2026-12-30',8)[0].id);
  assert.equal(primeiroDia, fieldReminders([row], '2026-12-30', 8, { fieldResultsInterval: 3 })[0].id);
  assert.equal(notices(today,8,{ automatic: false }).length,0);
  assert.equal(notices(today,8,{ automatic: false, reminder: today }).length,1);
  for (const papel of [{ super_admin: true }, { manager: true }]) {
    const gestor = { ...papel, personal: false };
    assert.equal(notices('2026-12-29',7,gestor).length,0);
    const primeiro = notices('2026-12-29',8,gestor)[0];
    assert.equal(primeiro.id, notices('2026-12-30',7,gestor)[0].id);
    assert.notEqual(primeiro.id, notices('2026-12-30',8,gestor)[0].id);
    assert.match(notices(today,8,{ ...gestor, partial: true })[0].detail,/parcial/);
    assert.notEqual(notices(today,8,papel)[0].id, notices('2026-12-30',8,papel)[0].id);
  }
  assert.equal(notices(today,8,{ partial: true }).length,0);
  assert.equal(notices(today,8,{ personal: false, super_admin: true }).length,1);
  assert.equal(notices('2026-12-30',8,{ personal: false, manager: true }).length,1);
  assert.notEqual(notices(today,8)[0].id, notices('2027-01-01',8)[0].id);
  const admin = { ...row, personal: false, manager: true };
  const summary = fieldReminders([admin,{ ...admin, id: 20, numero: 7 }],today,8);
  assert.equal(summary.length,1);
  assert.match(summary[0].detail,/14.*7/);
});
test('permissão pessoal não autoriza administrar, transferir ou registrar por outro usuário', async () => {
  const user = { permissions: {} };
  assert.equal(canAccessRoute(user, '/admin/meus-territorios'), true);
  assert.equal(canAccessRoute(user, '/api/admin/meus-territorios', 'POST'), true);
  assert.equal(canAccessRoute(user, '/api/admin/servico-campo', 'POST'), false);
  const client = { query: async () => ({ rows: [{ id: 2, territorio_id: 14, data: outing.data }] }) };
  const input = { action: 'result', delivery: 2, data: today, expected: 'open', resultados: [{ territorio_id: 14, resultado: 'concluido' }] };
  for (const change of [{ delivery: 8 }, { action: 'transfer' }, { resultados: [{ territorio_id: 7 }] }, { resultados: [{ territorio_id: 14, transferir_de: 1 }] }]) {
    await assert.rejects(personalAction(client, 9, { ...input, ...change }, today), { status: 403 });
  }
});

test('as regras de campo permitem separar destinatários e preservar o lembrete manual', () => {
  const row = { id: 7, data: '2026-12-28', automatic: true, numero: 14 };
  const avisos = (papel, settings, day = today) => fieldReminders([{ ...row, ...papel }], day, 8, settings);
  assert.equal(avisos({ manager: true }, { fieldManagerEnabled: false }).length, 0);
  assert.equal(avisos({ manager: true, super_admin: true }, { fieldAdminEnabled: false }).length, 0);
  assert.equal(avisos({ personal: true }, { fieldResultsEnabled: false }).length, 0);
  assert.equal(avisos({ personal: true, reminder: today }, { fieldResultsEnabled: false }).length, 1);
  const settings = { fieldManagementInterval: 3 };
  assert.equal(avisos({ manager: true }, settings)[0].id, avisos({ manager: true }, settings, '2026-12-29')[0].id);
});
