import { eligibleCleaningGroup } from './cleaning-groups.js';
import { dateKey, meaningfulAssignments } from './alerts.js';
import { reconstructLifeMinistryAssignments, matchLifeMinistrySlots } from './life-ministry-parts.js';

// Read each assignment from its owning table so edits and removals are reflected immediately.
const normalizeName = expression => `lower(translate(regexp_replace(trim(${expression}), '\\s+', ' ', 'g'),
    'áàâãäéèêëíìîïóòôõöúùûüç', 'aaaaaeeeeiiiiooooouuuuc'))`;

export async function getPublisherAssignments(client, { publisherId, futureOnly = false, includeMeetingStatus = false, includePartners = false, since, until, origem } = {}) {
    const params = [];
    const filters = [];
    if (publisherId) {
        params.push(publisherId);
        filters.push(`a.publicador_id = $${params.length}`);
    }
    if (futureOnly) {
        filters.push("a.data_reuniao >= (CURRENT_TIMESTAMP AT TIME ZONE 'America/Sao_Paulo')::date");
        filters.push('NOT EXISTS (SELECT 1 FROM reunioes_registro cancelled WHERE cancelled.id = a.reuniao_id AND cancelled.cancelada = TRUE)');
    }
    if (since) {
        params.push(since);
        filters.push(`a.data_reuniao >= $${params.length}::date`);
    }
    if (until) {
        params.push(until);
        filters.push(`a.data_reuniao <= $${params.length}::date`);
    }
    if (origem) {
        params.push(origem);
        filters.push(`a.origem = $${params.length}`);
    }

    const result = await client.query(`
        WITH assignments AS (
            SELECT 'vida-' || d.id AS id, d.publicador_id, d.data_reuniao,
                d.nome_parte, d.descricao_semana, 'Vida e Ministério'::text AS categoria,
                'vida_ministerio'::text AS origem, d.reuniao_id
            FROM designacoes_reuniao d

            UNION ALL
            SELECT 'mecanico-' || rp.id, rp.publicador_id, r.data,
                pt.nome, r.tipo, 'Privilégios Mecânicos', 'privilegios_mecanicos', r.id
            FROM reunioes_privilegios rp
            JOIN reunioes_registro r ON r.id = rp.reuniao_id
            JOIN privilegios_tipos pt ON pt.id = rp.privilegio_tipo_id
            WHERE rp.publicador_id IS NOT NULL

            UNION ALL
            SELECT 'presidente-' || d.id, d.presidente_id, d.data,
                'Presidente do discurso público', d.tema, 'Discursos Públicos', 'discursos_publicos', d.reuniao_id
            FROM discursos_publicos d WHERE d.presidente_id IS NOT NULL

            UNION ALL
            SELECT 'orador-' || d.id, p.id, d.data,
                'Orador: ' || COALESCE(NULLIF(d.tema, ''), 'Discurso público'), d.congregacao,
                'Discursos Públicos', 'discursos_publicos', d.reuniao_id
            FROM discursos_publicos d
            JOIN publicadores p ON ${normalizeName('d.orador')} = ${normalizeName('p.nome_completo')}
                OR (${normalizeName('d.orador')} = ${normalizeName('p.nome_chamado')}
                    AND NULLIF(trim(p.nome_chamado), '') IS NOT NULL
                    AND NOT EXISTS (
                        SELECT 1 FROM publicadores outro WHERE outro.id <> p.id
                            AND ${normalizeName('outro.nome_chamado')} = ${normalizeName('p.nome_chamado')}
                    ))

            UNION ALL
            SELECT 'limpeza-' || l.id || '-' || p.id, p.id, l.data,
                CASE WHEN l.grupos_ids IS NULL THEN 'Limpeza semanal' ELSE 'Limpeza Geral' END,
                concat_ws(' — ', CASE WHEN l.grupos_ids IS NULL THEN l.grupo ELSE (
                    SELECT string_agg(g.nome_grupo, ', ' ORDER BY g.nome_grupo) FROM grupos g
                    WHERE g.id = ANY(l.grupos_ids) AND ${eligibleCleaningGroup}
                ) END, l.tarefas),
                'Limpeza Semanal', 'limpeza_semanal', l.reuniao_id
            FROM limpeza_semanal l
            JOIN publicadores p ON CASE WHEN l.grupos_ids IS NOT NULL THEN EXISTS (
                SELECT 1 FROM grupos g WHERE g.id = p.grupo_id
                    AND g.id = ANY(l.grupos_ids) AND ${eligibleCleaningGroup}
            ) ELSE EXISTS (
                SELECT 1 FROM grupos g WHERE g.id = p.grupo_id
                    AND ${normalizeName('g.nome_grupo')} = ${normalizeName('l.grupo')}
            ) OR EXISTS (
                SELECT 1 FROM regexp_split_to_table(COALESCE(l.responsaveis, ''),
                    '[,;\\n]|[[:space:]]+e[[:space:]]+') AS responsavel(nome)
                WHERE ${normalizeName('responsavel.nome')} = ${normalizeName('p.nome_completo')}
                    OR (${normalizeName('responsavel.nome')} = ${normalizeName('p.nome_chamado')}
                        AND NULLIF(trim(p.nome_chamado), '') IS NOT NULL)
            ) END
        )
        SELECT a.*, p.nome_completo, p.nome_chamado${includeMeetingStatus ? `, EXISTS (
            SELECT 1 FROM reunioes_registro r WHERE r.cancelada = TRUE AND (
                r.id = a.reuniao_id OR (a.reuniao_id IS NULL AND a.origem = 'vida_ministerio'
                    AND r.data = a.data_reuniao AND r.tipo = 'Meio de Semana')
            )
        ) AS reuniao_cancelada` : ''}
        FROM assignments a JOIN publicadores p ON p.id = a.publicador_id
        ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''}
        ORDER BY a.data_reuniao ASC, a.categoria, a.nome_parte, a.id
    `, params);
    const assignments = meaningfulAssignments(result.rows);
    if (!includePartners || !publisherId) return assignments;

    const dates = [...new Set(assignments.filter(item => item.origem === 'vida_ministerio').map(item => dateKey(item.data_reuniao)))];
    if (!dates.length) return assignments;

    const { rows } = await client.query(`
        SELECT d.id, d.data_reuniao::text AS data, d.nome_parte, p.nome_completo, p.nome_chamado,
            r.dados_json::jsonb AS programa
        FROM reunioes_dados r
        JOIN designacoes_reuniao d ON d.data_reuniao = r.data_reuniao
        JOIN publicadores p ON p.id = d.publicador_id
        WHERE r.data_reuniao = ANY($1::date[])
        ORDER BY d.data_reuniao, d.id
    `, [dates]);
    const meetings = new Map();
    for (const row of rows) {
        if (!row.programa) continue;
        if (!meetings.has(row.data)) meetings.set(row.data, { program: row.programa, rows: [] });
        meetings.get(row.data).rows.push(row);
    }
    const partners = new Map();
    for (const { program, rows: meetingRows } of meetings.values()) {
        const slots = matchLifeMinistrySlots(program, meetingRows);
        const names = reconstructLifeMinistryAssignments(program, meetingRows, slots);
        for (const [slot, row] of slots) {
            const pair = /^(ministerio_\d+)_([12])$/.exec(slot);
            if (!pair) continue;
            const isAssistant = pair[2] === '2';
            partners.set(`vida-${row.id}`, {
                papel: isAssistant ? 'Ajudante' : 'Estudante',
                dupla: names[`${pair[1]}_${isAssistant ? '1' : '2'}`] || null,
            });
        }
    }
    return assignments.map(item => partners.has(item.id) ? { ...item, ...partners.get(item.id) } : item);
}
