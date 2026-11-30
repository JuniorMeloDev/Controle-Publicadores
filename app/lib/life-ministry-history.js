import { getPartTitles, matchLifeMinistrySlots, normalizePartTitle } from './life-ministry-parts.js';

const recurringParts = [
    ['Presidência', null, /^(?:presidente|presidencia)$/], ['Ajudante'], ['Oração inicial'], ['Oração final'],
    ['Tesouros da Palavra de Deus', 'tesouro', /^(?:discurso de tesouros|tesouros da palavra de deus)\b/],
    ['Joias espirituais', 'tesouro'], ['Leitura da Bíblia', 'tesouro'],
    ['Iniciando conversas', 'ministerio'], ['Cultivando o interesse', 'ministerio'],
    ['Fazendo discípulos', 'ministerio'], ['Explicando suas crenças', 'ministerio'],
    ['Discurso', 'ministerio', /^discurso\b/], ['Necessidades locais', 'vida'],
    ['Estudo bíblico de congregação', 'vida', /^estudo biblico (?:de|da) congregacao\b/],
];

const otherParts = {
    tesouro: 'Tesouros da Palavra de Deus',
    ministerio: 'Outra parte do Ministério',
    vida: 'Outra parte de Nossa Vida Cristã',
};
const omittedSlots = new Set(['comentarios_iniciais', 'comentarios_finais', 'cantico_meio']);

function cleanTitle(title) {
    return title.trim().replace(/^\d+\s*[.)]\s*/, '')
        .replace(/\s*\(\d+\s*min(?:\s+ou\s+menos)?\)/gi, '')
        .replace(/\s*:\s*Consideração\s*$/i, '').replace(/:\s*$/, '').trim();
}

function participantsForSlot(slot, slots) {
    if (slot === 'presidente') return { ajudante: slots.get('ajudante')?.nome };
    if (slot === 'ajudante') return { titular: slots.get('presidente')?.nome };

    const paired = /^(ministerio|vida)_\d+_([12])$/.exec(slot || '');
    if (!paired) return {};
    const base = slot.slice(0, -1);
    const principal = slots.get(base + '1')?.nome;
    const assistant = slots.get(base + '2')?.nome;
    const reader = paired[1] === 'vida';
    const supporting = paired[2] === '2';
    return {
        titular: supporting ? principal : undefined,
        [reader ? 'leitor' : 'ajudante']: assistant,
        funcao: supporting ? reader ? 'Leitor' : 'Ajudante' : undefined,
        secundario: supporting && Boolean(principal),
    };
}

export function buildLifeMinistryHistory(rows) {
    const meetings = new Map();
    for (const row of rows) {
        if (!meetings.has(row.data)) meetings.set(row.data, []);
        meetings.get(row.data).push(row);
    }

    return Array.from(meetings.values()).flatMap(meeting => {
        const programme = meeting.find(row => row.programa)?.programa || {};
        const titles = getPartTitles(programme, false);
        const slots = matchLifeMinistrySlots(programme, meeting.filter(row => !row.parte_id));
        for (const row of meeting) {
            if (row.parte_id) slots.set(row.parte_id, row);
        }
        const slotByRow = new Map(Array.from(slots, ([slot, row]) => [row, slot]));
        return meeting.flatMap(row => {
            const title = cleanTitle(row.nome_parte) || row.nome_parte;
            const normalized = normalizePartTitle(title);
            const slot = slotByRow.get(row);
            if (omittedSlots.has(slot) || /^(?:comentarios (?:iniciais|finais)|cantico|cantemos)\b/.test(normalized)) return [];

            const section = slot?.split('_')[0];
            const recurring = recurringParts.find(([name, expectedSection, pattern]) => {
                if (expectedSection && Object.hasOwn(otherParts, section) && expectedSection !== section) return false;
                if (pattern) return pattern.test(normalized);
                const label = normalizePartTitle(name);
                return normalized === label || normalized.startsWith(`${label}:`) || normalized.startsWith(`${label} `);
            });
            const legacySection = /^\s*1[.)]\s/.test(row.nome_parte) ? 'tesouro' : null;
            const parte = recurring?.[0] || otherParts[section || legacySection] || 'Outra parte';
            const tema = cleanTitle(titles[slot] || row.nome_parte);
            const hasTheme = !['Presidência', 'Ajudante', 'Oração inicial', 'Oração final'].includes(parte)
                && normalizePartTitle(tema) !== normalizePartTitle(parte);
            return [{
                id: row.id, data: row.data, parte, nome: row.nome, publicador_id: row.publicador_id,
                tema: hasTheme ? tema : undefined, ...participantsForSlot(slot, slots),
            }];
        });
    });
}

export const lifeMinistryHistoryParts = [...new Set([...recurringParts.map(([name]) => name), ...Object.values(otherParts), 'Outra parte'])]
    .map(nome => ({ id: nome, nome }));

export async function getLifeMinistryHistory(client, publisherId) {
    const today = "(CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date";
    const inScope = date => publisherId ? `${date} IN (SELECT data_reuniao FROM datas)`
        : `${date} BETWEEN (${today} - INTERVAL '3 months')::date AND ${today}`;
    const result = await client.query(`
        ${publisherId ? `WITH datas AS (
            SELECT DISTINCT d.data_reuniao FROM designacoes_reuniao d
            WHERE d.publicador_id = $1 AND d.data_reuniao <= ${today}
        )` : ''}
        SELECT h.id, h.data::date::text, h.nome_parte, h.nome, h.nome_completo, h.publicador_id, h.parte_id, h.programa
        FROM (
            SELECT 'vida-' || d.id AS id, d.data_reuniao AS data, d.nome_parte,
                COALESCE(NULLIF(trim(p.nome_chamado), ''), p.nome_completo) AS nome, p.nome_completo, d.publicador_id,
                r.dados_json::jsonb #>> ARRAY['designacoes_slots', d.id::text] AS parte_id, r.dados_json::jsonb AS programa,
                COALESCE(d.reuniao_id, r.reuniao_id) AS reuniao_id, d.id::bigint AS ordem
            FROM designacoes_reuniao d
            JOIN publicadores p ON p.id = d.publicador_id
            LEFT JOIN reunioes_dados r ON r.data_reuniao = d.data_reuniao
            WHERE ${inScope('d.data_reuniao')}
            UNION ALL
            SELECT 'externo-' || r.data_reuniao || '-' || e.ordem, r.data_reuniao,
                e.dados->>'nome_parte', e.dados->>'nome_completo', e.dados->>'nome_completo', NULL,
                e.dados->>'parte_id', r.dados_json::jsonb, r.reuniao_id, 2147483648::bigint + e.ordem
            FROM reunioes_dados r
            CROSS JOIN LATERAL jsonb_array_elements(
                COALESCE(r.dados_json::jsonb->'participantes_externos', '[]'::jsonb)
            ) WITH ORDINALITY AS e(dados, ordem)
            WHERE ${inScope('r.data_reuniao')}
        ) h
        WHERE NULLIF(trim(h.nome_parte), '') IS NOT NULL AND NULLIF(trim(h.nome), '') IS NOT NULL
          AND NOT EXISTS (
              SELECT 1 FROM reunioes_registro m WHERE m.cancelada = TRUE AND
                  (m.id = h.reuniao_id OR (h.reuniao_id IS NULL AND m.data = h.data AND m.tipo = 'Meio de Semana'))
          )
        ORDER BY h.data DESC, h.ordem
    `, publisherId ? [publisherId] : []);
    return result.rows;
}
