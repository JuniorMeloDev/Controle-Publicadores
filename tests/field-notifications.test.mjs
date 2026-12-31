import assert from 'node:assert/strict';
import test from 'node:test';
import { readOutingAlerts, fieldNotificationContent, readFieldNotifications, sendFieldNotifications } from '../app/lib/field-notifications.js';

const outing = {
  data: '2026-11-21', horario: '08:30', modalidade: 'territorio', dirigente_unico: true,
  grupos: [1, 2], territorios: [6, 12, 26],
  territorios_por_grupo: { 1: [6, 12], 2: [26] }
};
const territories = new Map([
  [6, { id: 6, numero: 6, mapa_share_token: 'publico-6', mapa_disponivel: true }],
  [12, { id: 12, numero: 12, mapa_url: 'https://maps.example/12' }],
  [26, { id: 26, numero: 26, mapa_share_token: 'publico-26', mapa_disponivel: true }],
]);

test('each group receives only its territories and map links', () => {
  const sardio = fieldNotificationContent(outing, { id: 1, nome: 'Sárdio' }, territories);
  const rubi = fieldNotificationContent(outing, { id: 2, nome: 'Rubi' }, territories);
  assert.equal(sardio.title, 'Serviço de Campo · Sárdio');
  assert.equal(sardio.detail, 'Territórios 6, 12 · 08:30');
  assert.deepEqual(sardio.links.map(link => link.href), ['/mapa-territorio/publico-6', 'https://maps.example/12']);
  assert.equal(rubi.detail, 'Território 26 · 08:30');
  assert.deepEqual(rubi.links.map(link => link.href), ['/mapa-territorio/publico-26']);
  const common = fieldNotificationContent({ ...outing, grupos: [] }, null, territories);
  assert.equal(common.detail, 'Territórios 6, 12, 26 · 08:30');
});

test('the bell only queries field notices dated today or later', async () => {
  const client = { query: async (sql, params) => {
    assert.match(sql, /WHERE publicador_id = \$1 AND data >= \$2::date/);
    assert.deepEqual(params, [10, '2026-11-22']);
    return { rows: [{ id: 1, date: '2026-11-22', conteudo: { title: 'Serviço de Campo' } }] };
  } };
  assert.deepEqual(await readFieldNotifications(client, 10, '2026-11-22'), [
    { id: 'campo-saida:1', date: '2026-11-22', title: 'Serviço de Campo', category: 'campo' },
  ]);
});

test('an incomplete group distribution cannot broadcast the common list by accident', async () => {
  let writes = 0;
  const client = { query: async (sql, params) => {
    if (sql.includes('FROM campo_saidas')) return { rows: [{ ...outing, territorios_por_grupo: { 1: [6, 12] } }] };
    if (sql.includes('FROM publicadores p LEFT JOIN grupos')) {
      assert.deepEqual(params, [[1, 2]]);
      return { rows: [{ id: 10, grupo_id: 1 }, { id: 20, grupo_id: 2 }] };
    }
    if (sql.includes('FROM campo_territorios')) return { rows: [...territories.values()] };
    writes++;
    return { rows: [] };
  } };
  await assert.rejects(sendFieldNotifications(client, 60), /todos os grupos/);
  assert.equal(writes, 0);
});

test('avisos automáticos separam a distribuição completa do dirigente dos mapas do grupo', async () => {
  const row = { ...outing, id: 88, local: 'Salão', grupo_id: 2, grupo: 'Rubi', mapas: [...territories.values()],
    grupos_info: [{ id: 1, nome: 'Sárdio' }, { id: 2, nome: 'Rubi' }] };
  const db = { query: async (_, [id]) => ({ rows: [{ ...row, lider: id === 1 }] }) };
  const settings = { fieldLeaderEnabled: true, fieldSaturdayEnabled: true, fieldSaturdayDays: 1 };
  const ler = async id => (await readOutingAlerts(db, id, '2026-11-20', settings))[0];
  const leader = await ler(1);
  assert.match(leader.detail, /08:30.*Salão.*Sárdio: 6, 12.*Rubi: 26/);
  assert.equal(leader.links.length, 3);
  assert.equal(leader.id, (await ler(1)).id);
  row.horario = '09:00';
  assert.notEqual(leader.id, (await ler(1)).id);
  const group = await ler(2);
  assert.equal(group.links.length, 1);
  assert.match(group.detail, /Território 26/);
  assert.doesNotMatch(group.detail, /6, 12/);
  row.territorios_por_grupo = { 1: [6, 12] };
  assert.equal(await ler(2), undefined);
  assert.deepEqual(await readOutingAlerts({}, 1, '2026-11-20', { fieldLeaderEnabled: false, fieldSaturdayEnabled: false }), []);
});
