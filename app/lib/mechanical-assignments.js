import { grupoMecanico } from './assistente/regras-mecanicas.js';

export async function listarPublicadoresMecanicos(client) {
    const { rows } = await client.query(`SELECT p.id, p.nome_completo, p.nome_chamado, p.sexo, p.data_batismo, p.privilegios
      FROM publicadores p LEFT JOIN grupos g ON p.grupo_id = g.id
      WHERE p.sexo = 'Masculino' AND (g.id IS NULL OR g.ativo = TRUE)`);
    return rows.filter(pessoa => pessoa.sexo === 'Masculino');
}

export function getWeekStart(value) {
    const date = new Date(`${new Date(value).toISOString().slice(0, 10)}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() - (date.getUTCDay() + 6) % 7);
    return date.toISOString().slice(0, 10);
}

export function addDateDays(value, days) {
    const date = new Date(`${new Date(value).toISOString().slice(0, 10)}T00:00:00Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
}

const normalize = value => String(value || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();

export function isMechanicalTypeApplicable(type, meeting, regras) {
    // The Watchtower reader is only assigned at the weekend meeting.
    const name = normalize(type.nome);
    if (name.includes('leitor') && name.includes('sentinela') && meeting.tipo !== 'Fim de Semana') return false;
    return !regras?.listas[grupoMecanico(type.nome)]?.domingo || new Date(meeting.data).getUTCDay() === 0;
}

export function isEligibleForMechanicalType(publisher, type, regras, { exigirDataBatismo = true } = {}) {
    if (publisher.sexo !== 'Masculino') return false;
    if (regras) {
        const id = String(publisher.id);
        const grupo = grupoMecanico(type.nome);
        const bloqueios = regras.bloqueios[id];
        const exclusivos = regras.exclusivos[id];
        const lista = regras.listas[grupo];
        const acumulaVolante = grupo === 'externo' && /\bvolante\b/u.test(normalize(type.nome));
        if (bloqueios?.includes('*') || bloqueios?.includes(grupo) || (acumulaVolante && bloqueios?.includes('volante'))) return false;
        if (exclusivos && !exclusivos.includes(grupo)) return false;
        if (lista && !lista.ids.includes(id)) return false;
    }
    if (normalize(type.nome).includes('anciao')) return publisher.privilegios?.includes('anciao') || false;
    return !exigirDataBatismo || Boolean(publisher.data_batismo);
}

export function weeklyAssignmentState(meetings, history, assignments) {
    const meetingIds = new Set(meetings.map(m => String(m.id)));
    const week = getWeekStart(meetings[0].data);
    const nextWeek = addDateDays(week, 7);
    const used = new Set(assignments.filter(a => a.publicador_id && meetingIds.has(String(a.reuniao_id))).map(a => String(a.publicador_id)));
    const lastAssigned = new Map();

    for (const entry of history) {
        if (entry.origem !== 'privilegios_mecanicos' || meetingIds.has(String(entry.reuniao_id))) continue;
        const date = new Date(entry.data_reuniao).toISOString().slice(0, 10);
        const id = String(entry.publicador_id);
        if (date >= week && date < nextWeek) used.add(id);
        if (date < week && date > (lastAssigned.get(id) || '')) lastAssigned.set(id, date);
    }
    return { used, lastAssigned };
}

function rankAvailable(candidates, used, lastAssigned, ordem = []) {
    return candidates.filter(p => !used.has(String(p.id))).sort((a, b) =>
        ordem.indexOf(String(a.id)) - ordem.indexOf(String(b.id)) ||
        (lastAssigned.get(String(a.id)) || '').localeCompare(lastAssigned.get(String(b.id)) || '') ||
        a.nome_completo.localeCompare(b.nome_completo, 'pt-BR') || Number(a.id) - Number(b.id));
}

export function mechanicalPublishersByWeek(history) {
    const porSemana = {};
    for (const entry of history) {
        if (entry.origem !== 'privilegios_mecanicos') continue;
        const semana = getWeekStart(entry.data_reuniao);
        (porSemana[semana] ??= new Set()).add(String(entry.publicador_id));
    }
    return Object.fromEntries(Object.entries(porSemana).map(([semana, ids]) => [semana, [...ids]]));
}

function ocuparSemanasVizinhas(used, data, historicoPorSemana) {
    const semana = getWeekStart(data);
    for (const dias of [-7, 7]) {
        for (const id of historicoPorSemana[addDateDays(semana, dias)] || []) used.add(id);
    }
}

function ordemDoRodizio(regras, type, data, history) {
    const grupo = grupoMecanico(type.nome);
    const lista = regras?.listas[grupo];
    if (!lista?.sequencial) return [];
    const dia = addDateDays(data, 0);
    let ultimo;
    let ultimaData = '';
    for (const registro of history) {
        if (registro.origem !== 'privilegios_mecanicos' || grupoMecanico(registro.nome_parte || '') !== grupo) continue;
        const anterior = addDateDays(registro.data_reuniao, 0);
        const id = String(registro.publicador_id);
        if (anterior < dia && anterior >= ultimaData && lista.ids.includes(id)) {
            ultimo = id;
            ultimaData = anterior;
        }
    }
    const proximo = lista.ids.indexOf(ultimo) + 1;
    return [...lista.ids.slice(proximo), ...lista.ids.slice(0, proximo)];
}

export function rankMechanicalCandidates({ meeting, type, publishers, history, assignments, regras }) {
    if (type.ativo === false || !isMechanicalTypeApplicable(type, meeting, regras)) return [];
    const { used, lastAssigned } = weeklyAssignmentState([meeting], history, assignments);
    if (regras?.intervalo) ocuparSemanasVizinhas(used, meeting.data, mechanicalPublishersByWeek(history));
    const candidates = publishers.filter(p => isEligibleForMechanicalType(p, type, regras));
    return rankAvailable(candidates, used, lastAssigned, ordemDoRodizio(regras, type, meeting.data, history)).map(p => ({
        id: p.id, nome: p.nome_chamado?.trim() || p.nome_completo, nome_completo: p.nome_completo,
        ultima_designacao: lastAssigned.get(String(p.id)),
    }));
}

export function suggestMechanicalAssignments({ meetings, types, publishers, history, assignments = [], regras }) {
    const meetingIds = new Set(meetings.map(m => String(m.id)));
    const result = assignments.filter(a => meetingIds.has(String(a.reuniao_id))).map(a => ({ ...a }));
    const { used, lastAssigned } = weeklyAssignmentState(meetings, history, result);
    if (regras?.intervalo) ocuparSemanasVizinhas(used, meetings[0].data, mechanicalPublishersByWeek(history));
    const historicoRodizio = [...history];

    const slots = meetings.flatMap(meeting => types
        .filter(type => type.ativo !== false && isMechanicalTypeApplicable(type, meeting, regras))
        .filter(type => !result.some(a => String(a.reuniao_id) === String(meeting.id) && String(a.tipo_id) === String(type.id) && a.publicador_id))
        .map(type => ({ meeting, type, candidates: publishers.filter(p => isEligibleForMechanicalType(p, type, regras)) })));
    // Allocate constrained roles first, so general roles cannot consume every elder.
    slots.sort((a, b) => a.candidates.length - b.candidates.length || new Date(a.meeting.data) - new Date(b.meeting.data) || a.type.ordem - b.type.ordem);

    const unfilled = [];
    for (const { meeting, type, candidates } of slots) {
        const ordem = ordemDoRodizio(regras, type, meeting.data, historicoRodizio);
        const available = rankAvailable(candidates, used, lastAssigned, ordem);
        if (!available.length) {
            unfilled.push({ reuniao_id: meeting.id, tipo_id: type.id, nome: type.nome });
            continue;
        }
        const selected = available[0];
        const slot = result.find(a => String(a.reuniao_id) === String(meeting.id) && String(a.tipo_id) === String(type.id));
        if (slot) slot.publicador_id = selected.id;
        else result.push({ reuniao_id: meeting.id, tipo_id: type.id, publicador_id: selected.id });
        used.add(String(selected.id));
        if (ordem.length) historicoRodizio.push({ origem: 'privilegios_mecanicos', nome_parte: type.nome,
            data_reuniao: meeting.data, publicador_id: selected.id });
    }
    return { assignments: result, unfilled };
}

export function suggestMechanicalAssignmentsByWeek({ meetings, types, publishers, history, assignments, regras }) {
    const weeks = new Map();
    const meetingDates = new Map();
    for (const meeting of meetings) {
        const week = getWeekStart(meeting.data);
        if (!weeks.has(week)) weeks.set(week, []);
        weeks.get(week).push(meeting);
        meetingDates.set(String(meeting.id), meeting.data);
    }
    const saved = new Set(assignments.filter(item => item.publicador_id).map(item => `${item.reuniao_id}:${item.tipo_id}`));
    const typeNames = new Map(types.map(type => [String(type.id), type.nome]));
    const simulatedHistory = [...history];
    const result = [];
    for (const week of [...weeks.keys()].sort()) {
        const weekly = suggestMechanicalAssignments({ meetings: weeks.get(week), types, publishers, history: simulatedHistory, assignments, regras });
        result.push(...weekly.assignments);
        for (const item of weekly.assignments) {
            if (item.publicador_id && !saved.has(`${item.reuniao_id}:${item.tipo_id}`)) {
                simulatedHistory.push({ ...item, origem: 'privilegios_mecanicos', nome_parte: typeNames.get(String(item.tipo_id)),
                    data_reuniao: meetingDates.get(String(item.reuniao_id)) });
            }
        }
    }
    return result;
}
