import { normalizePartTitle } from './life-ministry-parts.js';

const normalizeTheme = title => normalizePartTitle(title).replace(/[.!?]+$/, '').trim();

export function publicSpeechThemeKey(value, themes) {
    const title = normalizeTheme(value);
    if (!title) return '';
    // Older records can carry the catalog number as part of the title.
    const numbered = /^(?:n\s*[º°o.]?\s*|#\s*)?(\d+)(?:\s*[-–—.:)]\s*|$)/.exec(title);
    const catalog = numbered ? null : themes.find(theme => normalizeTheme(theme.tema) === title);
    const number = numbered?.[1] ?? catalog?.numero;
    return number == null ? `tema:${title}` : `numero:${Number(number)}`;
}

export function buildPublicSpeechHistory(talks, themes, today) {
    const byTheme = new Map();
    const byPresident = new Map();
    const past = talks.filter(talk => talk.id && !talk.cancelado && talk.data && talk.data < today)
        .sort((a, b) => b.data.localeCompare(a.data) || b.id - a.id);
    for (const talk of past) {
        const key = publicSpeechThemeKey(talk.tema, themes);
        if (key) {
            if (!byTheme.has(key)) {
                const catalog = themes.find(theme => key === `numero:${theme.numero}`);
                byTheme.set(key, { label: catalog ? `${catalog.numero}. ${catalog.tema}` : talk.tema.trim(), entries: [] });
            }
            byTheme.get(key).entries.push(talk);
        }
        if (talk.presidente_id) {
            const id = String(talk.presidente_id);
            if (!byPresident.has(id)) {
                const label = talk.nome_chamado?.trim() || talk.nome_completo?.trim() || 'Presidente sem nome';
                byPresident.set(id, { label, detail: talk.nome_completo?.trim() || '', entries: [] });
            }
            byPresident.get(id).entries.push(talk);
        }
    }
    return { byTheme, byPresident };
}
