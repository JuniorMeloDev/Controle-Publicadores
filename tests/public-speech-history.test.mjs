import assert from 'node:assert/strict';
import test from 'node:test';
import { buildPublicSpeechHistory, publicSpeechThemeKey } from '../app/lib/public-speech-history.js';

const themes = [{ numero: 12, tema: 'Como ter fé?' }, { numero: 13, tema: 'Como ter fé em tempos difíceis?' }];

test('history groups old theme labels by catalog number and keeps distinct themes separate', () => {
    assert.equal(publicSpeechThemeKey('  Como  ter FE  ', themes), 'numero:12');
    assert.equal(publicSpeechThemeKey('Nº 012 — título anterior', themes), 'numero:12');
    assert.equal(publicSpeechThemeKey('12. Como ter fé?', themes), 'numero:12');
    assert.equal(publicSpeechThemeKey('Como ter fé em tempos difíceis?', themes), 'numero:13');
    assert.equal(publicSpeechThemeKey('12 motivos para ter fé', themes), 'tema:12 motivos para ter fe');
});

test('history includes saved past meetings, keeps presidencies by person ID and excludes cancellations', () => {
    const base = { tema: 'Como ter fé?', presidente_id: 10, nome_chamado: '  Ana  ', nome_completo: 'Ana Silva' };
    const talks = [
        { ...base, id: 1, data: '2026-04-06' },
        { ...base, id: 2, data: '2026-11-15', cancelado: true },
        { ...base, id: 3, data: '2026-10-04', tema: '12. Título antigo', presidente_id: 20 },
        { ...base, id: 4, data: '2026-09-06', tema: '' },
        { ...base, id: 5, data: '2026-12-02' },
        { ...base, id: 6, data: '2026-12-06' },
        { ...base, id: null, data: '2026-12-01' },
        { ...base, id: 7, data: '2026-11-29', presidente_id: null },
    ];
    const { byTheme, byPresident } = buildPublicSpeechHistory(talks, themes, '2026-12-02');
    assert.equal(byTheme.get('numero:12').label, '12. Como ter fé?');
    assert.deepEqual(byTheme.get('numero:12').entries.map(talk => talk.id), [7, 3, 1]);
    assert.equal(byPresident.get('10').label, 'Ana');
    assert.deepEqual(byPresident.get('10').entries.map(talk => talk.id), [4, 1]);
    assert.deepEqual(byPresident.get('20').entries.map(talk => talk.id), [3]);
});
