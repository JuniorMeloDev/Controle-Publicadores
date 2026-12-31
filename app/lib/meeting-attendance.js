// Only IDs, modes and visitor counts belong in the local draft.
export function attendanceSnapshot(rows, meeting) {
  return JSON.stringify({
    people: rows.map(p => [p.publicador_id, p.modalidade]).sort(([a], [b]) => a - b),
    presencial: Number(meeting.visitantes_presencial ?? meeting.visitantes ?? 0),
    zoom: Number(meeting.visitantes_zoom ?? 0),
  });
}

export function restoreAttendance(rows, baseline, draft) {
  if (draft?.baseline !== baseline) return null;
  const { people, presencial, zoom } = JSON.parse(draft.current);
  if (!Array.isArray(people) || people.length !== rows.length ||
      ![presencial, zoom].every(n => Number.isSafeInteger(n) && n >= 0)) return null;
  const modes = new Map(people);
  if (!rows.every(p => [null, 'Presencial', 'Zoom'].includes(modes.get(p.publicador_id)))) return null;
  return { rows: rows.map(p => ({ ...p, modalidade: modes.get(p.publicador_id) })), presencial, zoom };
}

export function attendanceTotals(rows, presencial, zoom) {
  const inPerson = rows.filter(p => p.modalidade === 'Presencial').length;
  const online = rows.filter(p => p.modalidade === 'Zoom').length;
  return {
    presencial: inPerson, zoom: online, unmarked: rows.length - inPerson - online,
    total: inPerson + online + Number(presencial) + Number(zoom),
  };
}
