import { FIELD_MODES, fieldOutingTerritorySummary } from './field-service.js';
import { calendarWeekStart } from './meeting-calendar.js';

const WEEKDAYS_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

function formatDateWithWeekday(isoDate) {
  const [, month, day] = isoDate.split('-');
  const weekday = WEEKDAYS_SHORT[new Date(`${isoDate}T12:00:00Z`).getUTCDay()];
  return `${day}/${month} (${weekday})`;
}

function formatGroupList(names) {
  if (!names.length) return '';
  if (names.length === 1) return names[0];
  return `${names.slice(0, -1).join(', ')} e ${names.at(-1)}`;
}

export function fieldLeadersReport(data, year, month) {
  const y = Number(year), m = Number(month);
  if (!Number.isInteger(y) || y < 1900 || y > 2200 || !Number.isInteger(m) || m < 1 || m > 12) throw new Error('Escolha um mês e ano válidos.');
  const prefix = `${y}-${String(m).padStart(2, '0')}`;
  const findName = (entity, id, fallback = 'A definir') => data[entity].find(item => item.id === id)?.nome || fallback;
  const rows = data.saidas.filter(row => row.data.startsWith(`${prefix}-`)).sort((a, b) => a.data.localeCompare(b.data) || a.horario.localeCompare(b.horario) || a.id - b.id).map(row => ({
    date: row.data, weekday: new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'UTC' }).format(new Date(`${row.data}T12:00:00Z`)),
    time: row.horario, leader: findName('publicadores', row.dirigente_publicador_id), leaderId: row.dirigente_publicador_id,
    place: findName('locais', row.local_id), groups: row.grupos.length ? row.grupos.map(id => findName('grupos', id, 'Grupo removido')).join(', ') : 'Congregação',
    territories: row.modalidade !== 'territorio' ? FIELD_MODES[row.modalidade] || 'A definir' : fieldOutingTerritorySummary(row, data) || 'A definir'
  }));
  const label = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${prefix}-01T12:00:00Z`));
  return { year: y, month: m, prefix, label: label[0].toUpperCase() + label.slice(1), rows,
    leaders: new Set(rows.map(row => row.leaderId).filter(Boolean)).size, pending: rows.filter(row => !row.leaderId).length };
}

export function writeFieldLeadersPdf(doc, data, year, month) {
  const firstPage = doc.getNumberOfPages();
  const report = fieldLeadersReport(data, year, month);
  const width = doc.internal.pageSize.getWidth(), height = doc.internal.pageSize.getHeight();
  const margin = 16, contentWidth = width - margin * 2;
  const widths = [0.17, 0.24, 0.19, 0.40].map(ratio => ratio * contentWidth);
  const headers = ['DATA / DIA', 'DIRIGENTE', 'LOCAL', 'TERRITÓRIOS'];
  const blue = [59, 98, 157], weekBg = [238, 244, 251], ink = [30, 41, 59], muted = [100, 116, 139];
  const zebra = [248, 250, 252], border = [226, 232, 240], weekBorder = [203, 213, 225];
  const font = (size, bold = false, color = ink) => { doc.setFont('helvetica', bold ? 'bold' : 'normal'); doc.setFontSize(size); doc.setTextColor(...color); };
  const times = [...new Set(report.rows.map(row => row.time).filter(Boolean))];
  const groupNames = (data.grupos || []).filter(group => group.ativo !== false).map(group => group.nome).filter(Boolean);
  const monthUpper = report.label.split(' de ')[0].toUpperCase();

  if (firstPage === 1) doc.setProperties({ title: `Dirigentes do Serviço de Campo - ${report.label}` });

  const weeks = [];
  for (const row of report.rows) {
    const weekStart = calendarWeekStart(row.date);
    if (!weeks.length || weeks.at(-1).weekStart !== weekStart) {
      weeks.push({ weekStart, rows: [row] });
    } else {
      weeks.at(-1).rows.push(row);
    }
  }

  let y;
  function pageHeader() {
    font(15, true, blue);
    doc.text('CONGREGAÇÃO PRAIA DOS CORAIS', margin, 17);
    font(9.5, false, muted);
    doc.text(`Dirigentes do Serviço de Campo · ${report.label}`, margin, 23.5);
    if (times.length) {
      font(8.5, true, ink);
      doc.text(`Horário: ${times.join(', ')}`, width - margin, 16.5, { align: 'right' });
    }
    if (groupNames.length) {
      font(8.5, false, blue);
      doc.text(`Grupos: ${formatGroupList(groupNames)}`, width - margin, 22.5, { align: 'right', maxWidth: contentWidth * 0.48 });
    }
    y = 30;
    doc.setFillColor(...blue);
    doc.rect(margin, y, contentWidth, 8.5, 'F');
    font(8, true, [255, 255, 255]);
    let x = margin;
    headers.forEach((header, i) => { doc.text(header, x + 3, y + 5.6); x += widths[i]; });
    y += 8.5;
  }

  function drawWeekBanner(weekIndex, group) {
    if (y + 17 > height - 22) { doc.addPage(); pageHeader(); }
    const firstDay = group.rows[0].date.slice(8, 10);
    const lastDay = group.rows.at(-1).date.slice(8, 10);
    const title = `${weekIndex + 1}ª SEMANA — ${firstDay} A ${lastDay} DE ${monthUpper}`;
    doc.setFillColor(...weekBg);
    doc.rect(margin, y, contentWidth, 7, 'F');
    font(8, true, blue);
    doc.text(title, margin + 3, y + 4.8);
    doc.setDrawColor(...weekBorder);
    doc.setLineWidth(0.2);
    doc.line(margin, y + 7, width - margin, y + 7);
    y += 7;
  }

  pageHeader();
  weeks.forEach((group, weekIndex) => {
    drawWeekBanner(weekIndex, group);
    group.rows.forEach((row, index) => {
      const territories = row.territories.replace(/\n+/g, ' · ');
      const values = [formatDateWithWeekday(row.date), row.leader, row.place, territories];
      font(8.5);
      const lines = values.map((value, i) => doc.splitTextToSize(value, widths[i] - 6));
      const lineCount = Math.max(1, ...lines.map(value => value.length));
      for (let offset = 0; offset < lineCount;) {
        if (y + 10 > height - 22) { doc.addPage(); pageHeader(); }
        const capacity = Math.max(1, Math.floor((height - 22 - y - 5) / 4));
        const count = Math.min(capacity, lineCount - offset);
        const rowHeight = Math.max(10, count * 4 + 5);
        doc.setFillColor(...(index % 2 ? zebra : [255, 255, 255]));
        doc.rect(margin, y, contentWidth, rowHeight, 'F');
        let x = margin;
        lines.forEach((value, i) => {
          const bold = i === 0 || i === 1;
          const color = i === 1 && !row.leaderId ? [157, 104, 24] : ink;
          font(8.5, bold, color);
          const part = value.slice(offset, offset + count);
          if (part.length) doc.text(part, x + 3, y + 5.6, { lineHeightFactor: 4 / (8.5 * 0.3528) });
          x += widths[i];
        });
        doc.setDrawColor(...border);
        doc.setLineWidth(0.2);
        doc.line(margin, y + rowHeight, width - margin, y + rowHeight);
        y += rowHeight;
        offset += count;
      }
    });
  });

  if (!report.rows.length) {
    font(10, false, muted);
    doc.text('Nenhuma saída cadastrada para este mês.', margin + 3, y + 12);
  }
  const pages = doc.getNumberOfPages();
  for (let page = firstPage; page <= pages; page++) {
    doc.setPage(page);
    doc.setDrawColor(...border);
    doc.line(margin, height - 17, width - margin, height - 17);
    font(8, false, muted);
    doc.text(`Controle de Publicadores | Serviço de Campo | ${report.label}`, margin, height - 11);
    doc.text(`Página ${page - firstPage + 1} de ${pages - firstPage + 1}`, width - margin, height - 11, { align: 'right' });
  }
  return doc;
}
