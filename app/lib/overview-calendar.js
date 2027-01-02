import { getCalendarContext, withCalendarState } from './meeting-calendar-service.js';
import { addCalendarDays } from './meeting-calendar.js';

export async function overviewCalendar(client, today) {
  const context = await getCalendarContext(client);
  const result = await client.query(`SELECT id, data::text, tipo, cancelada, motivo_cancelamento
    FROM reunioes_registro WHERE data >= $1 AND data <= $2 ORDER BY data, id`, [today, addCalendarDays(today, 90)]);
  const calendar = result.rows.map(row => withCalendarState(row, context));
  const meetings = calendar.filter(row => !row.cancelado).slice(0, 6);
  const cancelled = calendar.filter(row => row.cancelado && row.data <= addCalendarDays(today, 7));
  const dates = meetings.map(row => row.data);
  // Publish programme titles only; no contacts, reports or administrative meeting data.
  const programmes = dates.length ? await client.query(`SELECT data_reuniao::text, dados_json FROM reunioes_dados WHERE data_reuniao = ANY($1::date[])`, [dates]) : { rows: [] };
  const speeches = dates.length ? await client.query(`SELECT data::text, tema FROM discursos_publicos WHERE data = ANY($1::date[]) ORDER BY id`, [dates]) : { rows: [] };
  for (const meeting of meetings) {
    const programme = programmes.rows.find(row => row.data_reuniao === meeting.data)?.dados_json;
    meeting.programacao = meeting.tipo === 'Meio de Semana' && programme ? {
      leitura: typeof programme.bibleReading === 'string' ? programme.bibleReading : '',
      secoes: [['treasures', 'Tesouros da Palavra de Deus'], ['ministry', 'Faça Seu Melhor no Ministério'], ['living', 'Nossa Vida Cristã']].map(([key, titulo]) => ({
        titulo, partes: Array.isArray(programme[key]) ? programme[key].map(part => ({ titulo: String(part.title || ''), duracao: Number(part.duration) || null })) : [],
      })),
    } : null;
    meeting.tema = meeting.tipo === 'Fim de Semana' ? speeches.rows.find(row => row.data === meeting.data)?.tema || '' : '';
  }
  const events = await client.query(`SELECT id, data::text, nome, tipo FROM eventos_especiais WHERE data >= $1 ORDER BY data, id LIMIT 6`, [today]);
  return { calendar, meetings, cancelled, events: events.rows };
}
