import { jsPDF } from 'jspdf';

const collator = new Intl.Collator('pt-BR', { sensitivity: 'base' });
const referenceOrder = ['Rubi', 'Safira', 'Opala', 'Sárdio', 'Turquesa'];
const margin = 10;
const fontSize = 8.5;
const lineHeight = 3.4;
const headerLineHeight = 4.5;

function groupPosition(group) {
    if (group.id == null) return referenceOrder.length + 1;
    const position = referenceOrder.findIndex(name => collator.compare(name, group.name) === 0
        || (name === 'Turquesa' && collator.compare('Turqueza', group.name) === 0));
    return position === -1 ? referenceOrder.length : position;
}

export function organizePublisherGroups(rows) {
    const groups = new Map();
    for (const row of rows) {
        if (!groups.has(row.grupo_id)) {
            const color = /^#[0-9a-f]{6}$/i.test(row.cor_mapa) ? row.cor_mapa : '#dce2e9';
            groups.set(row.grupo_id, {
                id: row.grupo_id, name: row.nome_grupo, color, superintendent: '', assistant: '', publishers: [],
            });
        }
        if (row.publicador_id == null) continue;
        const group = groups.get(row.grupo_id);
        const name = row.nome_chamado?.trim() || row.nome_completo;
        const isSuperintendent = row.publicador_id === row.superintendente_id;
        if (isSuperintendent) group.superintendent = name;
        if (row.publicador_id === row.ajudante_id) group.assistant = name;
        group.publishers.push({ id: row.publicador_id, name, isSuperintendent });
    }
    const list = [...groups.values()];
    for (const group of list) {
        group.publishers.sort((a, b) => Number(b.isSuperintendent) - Number(a.isSuperintendent)
            || collator.compare(a.name, b.name) || a.id - b.id);
    }
    return list.sort((a, b) => groupPosition(a) - groupPosition(b) || collator.compare(a.name, b.name));
}

function headerInk(color) {
    const rgb = [1, 3, 5].map(index => parseInt(color.slice(index, index + 2), 16) / 255);
    const linear = rgb.map(value => value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4);
    const luminance = linear[0] * 0.2126 + linear[1] * 0.7152 + linear[2] * 0.0722;
    return luminance > 0.179 ? '#000000' : '#ffffff';
}

function drawSingleGroup(doc, group) {
    const width = 150;
    const x = (doc.internal.pageSize.getWidth() - width) / 2;
    const top = 22;
    const bottom = doc.internal.pageSize.getHeight() - top;
    const inset = 8;
    const textWidth = width - inset * 2;
    const count = group.publishers.length;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(28);
    const title = doc.splitTextToSize(group.name, textWidth);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(11);
    const leadership = group.id == null ? [] : [
        ...doc.splitTextToSize(`SG: ${group.superintendent || '—'}`, textWidth),
        ...doc.splitTextToSize(`Ajudante: ${group.assistant || '—'}`, textWidth),
    ];
    const height = 30 + (title.length - 1) * 11 + leadership.length * 6;

    function drawHeader() {
        doc.setFillColor('#f0f3f6');
        doc.rect(x, top, width, height, 'F');
        doc.setFillColor(group.color);
        doc.rect(x, top, width, 2.2, 'F');
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(28);
        doc.setTextColor('#17212f');
        doc.text(title, x + inset, top + 15, { lineHeightFactor: 11 * 72 / (25.4 * 28) });
        const infoY = top + 15 + (title.length - 1) * 11;
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(11);
        doc.setTextColor('#465367');
        doc.text(`${count} ${count === 1 ? 'publicador' : 'publicadores'}`, x + inset, infoY + 8);
        doc.setTextColor('#17212f');
        for (const [index, detail] of leadership.entries()) doc.text(detail, x + inset, infoY + 15 + index * 6);
        return top + height + 7;
    }

    let y = drawHeader();
    const rowLineHeight = 5;
    for (const [index, publisher] of group.publishers.entries()) {
        const style = publisher.isSuperintendent ? 'bold' : 'normal';
        doc.setFont('helvetica', style);
        doc.setFontSize(11.5);
        const name = doc.splitTextToSize(publisher.name, textWidth);
        const rowHeight = 4.2 + name.length * rowLineHeight;
        if (y + rowHeight > bottom) {
            doc.addPage();
            y = drawHeader();
            doc.setFont('helvetica', style);
            doc.setFontSize(11.5);
        }
        if (index % 2 === 0) {
            doc.setFillColor('#f7f9fb');
            doc.rect(x, y, width, rowHeight, 'F');
        }
        doc.setTextColor('#17212f');
        doc.text(name, x + inset, y + 6.2, { lineHeightFactor: rowLineHeight * 72 / (25.4 * 11.5) });
        y += rowHeight;
        doc.setDrawColor('#dce3eb');
        doc.setLineWidth(0.2);
        doc.line(x, y, x + width, y);
    }
}

export function publisherGroupsPdf(groups) {
    const singleGroup = groups.length === 1;
    const doc = new jsPDF({ orientation: singleGroup ? 'portrait' : 'landscape', unit: 'mm', format: 'a4', compress: true });
    doc.setProperties({ title: 'Publicadores por grupo' });
    if (singleGroup) {
        drawSingleGroup(doc, groups[0]);
        return new Uint8Array(doc.output('arraybuffer'));
    }
    const tableWidth = doc.internal.pageSize.getWidth() - margin * 2;
    const bottom = doc.internal.pageSize.getHeight() - margin;
    doc.setDrawColor('#828b95');
    doc.setLineWidth(0.24);

    if (!groups.length) {
        doc.setFontSize(11);
        doc.text('Nenhum grupo de publicadores encontrado.', margin, margin + 5);
    }
    for (let start = 0; start < groups.length; start += 5) {
        if (start > 0) doc.addPage();
        const columns = groups.slice(start, start + 5);
        const width = tableWidth / columns.length;
        doc.setFont('helvetica', 'bold');
        doc.setFontSize(9.5);
        const leadership = columns.map(group => group.id == null ? [] : [
            ...doc.splitTextToSize(`SG: ${group.superintendent || '—'}`, width - 5),
            ...doc.splitTextToSize(`Ajudante: ${group.assistant || '—'}`, width - 5),
        ]);
        const headerHeight = 10 + headerLineHeight * Math.max(...leadership.map(lines => lines.length));
        const drawHeaders = () => {
            for (const [index, group] of columns.entries()) {
                const x = margin + index * width;
                doc.setFillColor(group.color);
                doc.rect(x, margin, width, headerHeight, 'FD');
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(12);
                doc.setTextColor(headerInk(group.color));
                const title = `${group.name.toLocaleUpperCase('pt-BR')} (${group.publishers.length})`;
                doc.setFontSize(12 * Math.min(1, (width - 4) / doc.getTextWidth(title)));
                doc.text(title, x + width / 2, margin + 5.5, { align: 'center' });
                doc.setFontSize(9.5);
                for (const [lineIndex, line] of leadership[index].entries()) {
                    doc.text(line, x + width / 2, margin + 10 + lineIndex * headerLineHeight, { align: 'center' });
                }
            }
        };
        drawHeaders();
        let y = margin + headerHeight;
        const rowCount = Math.max(...columns.map(group => group.publishers.length));
        for (let index = 0; index < rowCount; index++) {
            doc.setFont('helvetica', 'normal');
            doc.setFontSize(fontSize);
            const cells = columns.map(group => group.publishers[index]
                ? doc.splitTextToSize(group.publishers[index].name, width - 3) : []);
            const height = Math.max(6, 2.6 + lineHeight * Math.max(...cells.map(cell => cell.length)));
            if (y + height > bottom) {
                doc.addPage();
                drawHeaders();
                y = margin + headerHeight;
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(fontSize);
            }
            doc.setTextColor('#17212f');
            for (const [column, cell] of cells.entries()) {
                const x = margin + column * width;
                doc.rect(x, y, width, height);
                if (cell.length) doc.text(cell, x + 1.5, y + 4.1, { lineHeightFactor: lineHeight * 72 / (25.4 * fontSize) });
            }
            y += height;
        }
    }
    return new Uint8Array(doc.output('arraybuffer'));
}
