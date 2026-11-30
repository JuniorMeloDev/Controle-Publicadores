import { buildEmailHtml, brandEmailText, escapeEmailHtml } from './email-layout.js';

export function absenceReport(meeting, absent) {
    const dateKey = String(meeting.data).slice(0, 10);
    const date = dateKey.split('-').reverse().join('/');
    const groups = new Map();
    for (const person of absent) {
        const group = person.nome_grupo?.trim() || 'Sem grupo';
        if (!groups.has(group)) groups.set(group, []);
        groups.get(group).push(person.nome_completo);
    }
    const count = absent.length;
    const summary = count === 0 ? 'Todos os publicadores tiveram presença registrada.'
        : count === 1 ? '1 publicador sem presença registrada.'
        : `${count} publicadores sem presença registrada.`;
    return { dateKey, intro: `${meeting.tipo} — ${date}`, summary, groups,
        subject: `Ausentes na reunião de ${date}`,
        note: 'Lista baseada na assistência registrada. Presença presencial e por Zoom são consideradas. Confira possíveis pendências no registro antes de entrar em contato.' };
}

export function absenceMessage({ subject, intro, summary, groups, note }) {
    const textGroups = Array.from(groups, ([group, names]) => [group, ...names.map(name => `- ${name}`)].join('\n'));
    const htmlGroups = Array.from(groups, ([group, names]) =>
        `<h2 style="margin:20px 0 0;padding:9px 12px;background-color:#f3eafa;color:#302043;font-size:16px;">${escapeEmailHtml(group)}</h2><ul style="margin:8px 0 0;padding-left:28px;line-height:1.6;">${names.map(name => `<li>${escapeEmailHtml(name)}</li>`).join('')}</ul>`).join('');
    return { subject,
        text: brandEmailText([intro, summary, ...textGroups, 'A lista também está disponível no PDF anexo.', note].join('\n\n')),
        html: buildEmailHtml({ subject, preheader: `${intro}: ${summary}`, label: 'ASSISTÊNCIA À REUNIÃO', title: 'Publicadores ausentes',
            content: `<p>${escapeEmailHtml(intro)}</p><p>${escapeEmailHtml(summary)}</p>${htmlGroups}<p style="margin-top:22px;">A lista também está disponível no PDF anexo.</p><p style="font-size:13px;color:#71717a">${escapeEmailHtml(note)}</p>` }),
    };
}
