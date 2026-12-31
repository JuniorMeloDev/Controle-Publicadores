import test from 'node:test';
import assert from 'node:assert/strict';
import { attendanceSnapshot, attendanceTotals, restoreAttendance } from '../app/lib/meeting-attendance.js';
import { validateMeetingVisitors } from '../app/lib/meeting-visitors.js';
import { loadRoute } from './helpers/load-source.mjs';

const rows = [null, 'Presencial', 'Zoom'].map((modalidade, i) => ({
  publicador_id: i + 1, modalidade, nome_completo: 'Perfil ' + i,
}));
const visitors = { visitantes_presencial: 3, visitantes_zoom: 2 };
const baseline = attendanceSnapshot(rows, {});

test('quem não foi marcado fica fora dos presentes, visitantes não alteram as faltas', () => {
  assert.deepEqual(attendanceTotals(rows, 3, 2), { presencial: 1, zoom: 1, total: 7, unmarked: 1 });
});

test('rascunho não contém nomes e só volta sobre a mesma lista original', () => {
  const current = attendanceSnapshot(rows.map(p => ({ ...p, modalidade: 'Zoom' })), visitors);
  assert.ok(!current.includes('Perfil'));
  const draft = { baseline, current };
  const restored = restoreAttendance(rows, attendanceSnapshot([...rows].reverse(), {}), draft);
  assert.equal(restored.zoom, 2);
  assert.equal(restored.rows[0].modalidade, 'Zoom');
  assert.equal(restoreAttendance(rows, attendanceSnapshot(rows, visitors), draft), null);
  assert.equal(restoreAttendance(rows, current, draft), null);
});

test('finalização salva os visitantes e apenas os presentes juntos e bloqueia sobrescrita', async () => {
  const calls = [];
  const route = loadRoute('../../app/api/admin/reunioes/[id]/assistencia/route.js', {
    Pool: class { connect() { return { release() {}, query: async (sql, values) => {
      calls.push({ sql, values });
      return { rows: sql.includes('FROM publicadores') ? rows : [{}] };
    } }; } },
    ensureAbsenceTables: async () => {}, validateMeetingVisitors, attendanceSnapshot,
  });
  const save = base => route.POST({ json: async () => ({ assistanceData: rows, visitors, baseline: base }) }, { params: { id: '9' } });
  assert.equal((await save(baseline)).status, 200);
  assert.equal(calls.find(c => c.sql.includes('UPDATE reunioes_registro')).values[1], 5);
  assert.deepEqual(calls.filter(c => c.sql.includes('INSERT INTO assistencia_detalhe')).map(c => c.values[1]), [2, 3]);
  assert.equal(calls.at(-1).sql, 'COMMIT');
  calls.length = 0;
  assert.equal((await save('desatualizada')).status, 409);
  assert.equal(calls.at(-1).sql, 'ROLLBACK');
  assert.ok(!calls.some(c => c.sql.includes('DELETE')));
});
