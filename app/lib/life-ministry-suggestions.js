import { normalizePartTitle } from './life-ministry-parts.js';

export function suggestLifeMinistryAssignments({ schedule, publishers, history = [], existing = {}, random = Math.random }) {
  const assignments = { ...existing };
  const used = new Set(Object.values(existing).filter(Boolean));
  const lastAssigned = new Map();
  for (const { nome_completo: nome, data_reuniao: data } of history) {
    const time = new Date(data).getTime();
    if (nome && Number.isFinite(time) && time > (lastAssigned.get(nome) || 0)) lastAssigned.set(nome, time);
  }

  const eligible = publishers.filter(p => !['inativos', 'removidos'].includes(normalizePartTitle(p.nome_grupo)));
  const elder = p => p.privilegios?.includes('anciao');
  const servant = p => p.privilegios?.includes('servo_ministerial');
  const elders = eligible.filter(elder);
  const eldersAndServants = eligible.filter(p => elder(p) || servant(p));
  const males = eligible.filter(p => p.sexo === 'Masculino');
  const females = eligible.filter(p => p.sexo === 'Feminino');
  const malesNotElder = males.filter(p => !elder(p));
  const readers = malesNotElder.filter(p => !servant(p));
  const threshold = Date.now() - 14 * 24 * 60 * 60 * 1000;

  function fill(slot, candidates) {
    if (assignments[slot]) return;
    const available = candidates.filter(p => !used.has(p.nome_completo));
    available.sort((a, b) => (lastAssigned.get(a.nome_completo) || 0) - (lastAssigned.get(b.nome_completo) || 0));
    // The editor varies the choice among the three least recently assigned candidates.
    const lessRecent = available.filter(p => (lastAssigned.get(p.nome_completo) || 0) < threshold);
    const pool = lessRecent.length ? lessRecent : available;
    const chosen = pool[Math.floor(random() * Math.min(3, pool.length))]?.nome_completo || '';
    assignments[slot] = chosen;
    if (chosen) used.add(chosen);
  }

  fill('presidente', elders);
  if (assignments.presidente) {
    for (const slot of ['comentarios_iniciais', 'comentarios_finais', 'cantico_meio']) {
      assignments[slot] ||= assignments.presidente;
    }
  } else delete assignments.presidente;
  fill('oracao_inicial', males);
  fill('oracao_final', males);

  schedule.treasures?.forEach((part, index) => {
    fill(`tesouro_${index}`, normalizePartTitle(part.title).includes('leitura') ? readers : eldersAndServants);
  });
  schedule.ministry?.forEach((part, index) => {
    if (normalizePartTitle(part.title).includes('discurso')) {
      fill(`ministerio_${index}`, malesNotElder);
    } else {
      fill(`ministerio_${index}_1`, females);
      fill(`ministerio_${index}_2`, females);
    }
  });
  schedule.living?.forEach((part, index) => {
    if (normalizePartTitle(part.title).includes('estudo biblico')) {
      fill(`vida_${index}_1`, elders);
      fill(`vida_${index}_2`, malesNotElder);
    } else {
      fill(`vida_${index}`, elders);
    }
  });
  return assignments;
}
