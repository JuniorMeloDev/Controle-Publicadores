import { fieldDate, fieldId, validateFieldRecord, isTerritoryAllowedForOuting } from './field-service.js';
import { formatDateBR } from './date-format.js';
import { calendarWeekStart } from './meeting-calendar.js';

export const TERRITORY_PERIODS = { semana: 'Durante a semana', fim_semana: 'Fim de semana', ambos: 'Ambos' };
export const FIELD_RESULTS = { concluido: 'Concluído', parcial: 'Parcial', nao_trabalhado: 'Não trabalhado' };

export function territoryPeriod(territory) {
  return territory.periodo || (territory.fim_semana ? 'fim_semana' : 'ambos');
}

export function conflictsWithFieldUse(date, other, interval) {
  return Math.abs(Date.parse(other) - Date.parse(date)) / 86400000 < interval;
}

function fieldScheduleDates(start, end, rules, distribuirNoMes) {
  const dates = [], weekPositions = new Map();
  for (const cursor = new Date(`${start}T12:00:00Z`); cursor.toISOString().slice(0, 10) <= end; cursor.setUTCDate(cursor.getUTCDate() + 1)) {
    const date = cursor.toISOString().slice(0, 10), day = cursor.getUTCDay();
    const dailyRules = rules.filter(rule => rule.dia === day);
    if (!dailyRules.length) continue;
    const month = date.slice(0, 7), week = `${month}:${calendarWeekStart(date)}`;
    const position = weekPositions.get(week) || 0;
    if (dailyRules.some(rule => rule.modalidade === 'territorio')) weekPositions.set(week, position + 1);
    dates.push({ date, month, position, dailyRules, weekend: [0, 6].includes(day) });
  }
  if (distribuirNoMes) dates.sort((a, b) => a.month.localeCompare(b.month) || a.position - b.position || a.date.localeCompare(b.date));
  return dates;
}

// One deterministic pass. Draft reservations count as usage; pending handovers
// remain unavailable until their conclusion is recorded.
export function generateFieldSchedule(snapshot, config) {
  const start = fieldDate(config.inicio), end = fieldDate(config.fim);
  if (end < start || (Date.parse(end) - Date.parse(start)) / 86400000 > 92) throw new Error('Escolha um período de até 93 dias.');
  if (!Array.isArray(config.regras) || !config.regras.length || config.regras.length > 21) throw new Error('Adicione entre 1 e 21 horários de saída.');
  const rules = config.regras.map(rule => {
    const day = Number(rule.dia), count = Number(rule.quantidade);
    if (!Number.isInteger(day) || day < 0 || day > 6 || !Number.isInteger(count) || count < 1 || count > 100) throw new Error('Confira o dia da semana e a quantidade de territórios.');
    return { ...validateFieldRecord('saidas', { ...rule, data: start, modalidade: rule.modalidade || 'territorio' }),
      dia: day, quantidade: count, reservarPorGrupo: rule.reservarPorGrupo === true };
  });
  const interval = Number(config.intervalo ?? 14);
  if (!Number.isInteger(interval) || interval < 1 || interval > 365) throw new Error('O intervalo deve ser de 1 a 365 dias.');
  const periods = config.periodos || {};
  const blocked = new Set(snapshot.designacoes.filter(d => !d.data_conclusao && !d.data_transferencia && !d.data_devolucao).map(d => d.territorio_id));
  const territories = snapshot.territorios.filter(t => t.ativo && !blocked.has(t.id)
    && (config.numeroSolicitado == null || t.numero === config.numeroSolicitado));
  const planned = [...snapshot.saidas];
  const rows = [], warnings = [];
  for (const { date, weekend, dailyRules } of fieldScheduleDates(start, end, rules, config.distribuirNoMes)) {
    for (const rule of dailyRules) {
      if (planned.some(s => s.data === date && s.horario === rule.horario && (!s.grupos.length || !rule.grupos.length
        || rule.grupos.some(g => s.grupos.includes(g))
        || (rule.dirigente_publicador_id && rule.dirigente_publicador_id === s.dirigente_publicador_id)))) {
        warnings.push({ date, message: `${formatDateBR(date)} ${rule.horario}: já existe uma saída para esses grupos.` }); continue;
      }
      const usage = id => planned.filter(s => s.territorios.includes(id)).map(s => s.data);
      const candidates = (rule.modalidade === 'territorio' ? territories : []).filter(t => {
        if (!isTerritoryAllowedForOuting(t, { data: date, modalidade: 'territorio', grupos: rule.grupos })) return false;
        const period = periods[t.id] || territoryPeriod(t);
        if (!Object.hasOwn(TERRITORY_PERIODS, period)) throw new Error('Período de território inválido.');
        if ((period === 'semana' && weekend) || (period === 'fim_semana' && !weekend)) return false;
        return !usage(t.id).some(d => conflictsWithFieldUse(date, d, interval))
          && !(t.ultima_conclusao && conflictsWithFieldUse(date, t.ultima_conclusao, interval));
      });
      // A estratégia recebe apenas territórios que passaram por todas as restrições.
      if (config.ordenarTerritorios) config.ordenarTerritorios(candidates, planned);
      else candidates.sort((a, b) => {
        const last = t => [...(t.ultima_conclusao ? [t.ultima_conclusao] : []), ...usage(t.id).filter(d => d <= date)].sort().at(-1) || '';
        return last(a).localeCompare(last(b)) || a.numero - b.numero;
      });
      const porGrupo = {};
      if (rule.reservarPorGrupo) {
        for (const grupo of rule.grupos) {
          porGrupo[grupo] = candidates.filter(t => t.mapa_grupo_id === grupo).slice(0, rule.quantidade).map(t => t.id);
        }
        if (config.usarTerritoriosSemGrupo) {
          const livres = candidates.filter(t => t.mapa_grupo_id == null).map(t => t.id);
          for (const grupo of rule.grupos) {
            porGrupo[grupo].push(...livres.splice(0, rule.quantidade - porGrupo[grupo].length));
          }
        }
      }
      const record = { data: date, horario: rule.horario, modalidade: rule.modalidade, local_id: rule.local_id,
        grupos: rule.grupos, territorios: rule.reservarPorGrupo ? Object.values(porGrupo).flat() : candidates.slice(0, rule.quantidade).map(t => t.id),
        dirigente_unico: rule.dirigente_unico, territorios_por_grupo: porGrupo, dirigente_publicador_id: rule.dirigente_publicador_id, observacoes: '' };
      const quantidade = rule.quantidade * (rule.reservarPorGrupo ? rule.grupos.length : 1);
      if (rule.modalidade === 'territorio' && record.territorios.length < quantidade) {
        warnings.push({ date, message: `${formatDateBR(date)} ${rule.horario}: ${record.territorios.length} de ${quantidade} territórios disponíveis.` });
      }
      rows.push(record); planned.push(record);
      if (rows.length > 200) throw new Error('Gere no máximo 200 saídas por vez.');
    }
  }
  if (!rows.length && !config.aceitarSemSugestoes) throw new Error('Nenhuma saída disponível nesse período. Confira os dias e os conflitos.');
  if (config.distribuirNoMes) {
    rows.sort((a, b) => a.data.localeCompare(b.data));
    warnings.sort((a, b) => a.date.localeCompare(b.date));
  }
  return { rows, warnings: warnings.map(({ message }) => message) };
}

export function validateImportedHistory(input) {
  const data_designacao = fieldDate(input.data_designacao);
  const data_conclusao = fieldDate(input.data_conclusao);
  if (data_conclusao < data_designacao) throw new Error('A conclusão não pode ser anterior à entrega.');
  const responsavel_nome = typeof input.responsavel_nome === 'string' ? input.responsavel_nome.trim() : '';
  const observacoes = typeof input.observacoes === 'string' ? input.observacoes.trim() : '';
  if (responsavel_nome.length > 200 || observacoes.length > 2000) throw new Error('Texto muito longo.');
  return { territorio_id: fieldId(input.territorio_id), publicador_id: fieldId(input.publicador_id, true), responsavel_nome, data_designacao, data_conclusao, observacoes };
}
