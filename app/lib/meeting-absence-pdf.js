import { jsPDF } from 'jspdf';
import { getEmailLogoAttachment } from './email-brand.js';

export async function absencePdfAttachment({ dateKey, intro, summary, groups, subject, note }) {
    const { content: logo } = await getEmailLogoAttachment();
    const doc = new jsPDF({ format: 'a4', compress: true });
    const width = doc.internal.pageSize.getWidth();
    const height = doc.internal.pageSize.getHeight();
    const margin = 17;
    const contentWidth = width - margin * 2;
    const bottom = height - 38;
    const lineHeight = 5.5;
    const title = 'Publicadores ausentes';
    const font = (size, style = 'normal', color = '#27272a') => {
        doc.setFont('helvetica', style);
        doc.setFontSize(size);
        doc.setTextColor(color);
    };
    doc.setProperties({ title: subject, author: 'Congregação Praia dos Corais' });

    function pageHeader() {
        doc.setFillColor('#302043');
        doc.rect(0, 0, width, 44, 'F');
        doc.addImage(logo, 'PNG', margin, 9, 26, 26, 'congregacao-logo');
        font(9, 'bold', '#e9d5ff');
        doc.text('CONGREGAÇÃO PRAIA DOS CORAIS', margin + 32, 13);
        font(20, 'bold', '#ffffff');
        doc.text(title, margin + 32, 24);
        font(11, 'normal', '#f3e8ff');
        doc.text(intro.replace(' — ', ' | '), margin + 32, 34);
        font(11, 'bold', '#302043');
        doc.text(summary, margin, 56);
        return 63;
    }

    let y = pageHeader();
    for (const [group, names] of groups) {
        function groupHeader(continued = false) {
            font(11, 'bold', '#302043');
            const lines = doc.splitTextToSize(continued ? `${group} (continuação)` : group, contentWidth - 10);
            const headerHeight = 5 + lines.length * lineHeight;
            if (y + headerHeight + 1 + lineHeight > bottom) {
                doc.addPage();
                y = pageHeader();
                font(11, 'bold', '#302043');
            }
            doc.setFillColor('#f3eafa');
            doc.rect(margin, y, contentWidth, headerHeight, 'F');
            lines.forEach((line, index) => doc.text(line, margin + 5, y + 6.5 + index * lineHeight));
            y += headerHeight + 1;
        }
        groupHeader();
        for (const name of names) {
            font(11);
            const lines = doc.splitTextToSize(name, contentWidth - 15);
            lines.forEach((line, index) => {
                if (y + lineHeight > bottom) {
                    doc.addPage();
                    y = pageHeader();
                    groupHeader(true);
                    font(11);
                }
                if (index === 0) doc.text('-', margin + 5, y + 4);
                doc.text(line, margin + 10, y + 4);
                y += lineHeight;
            });
        }
        y += 6;
    }

    font(9, 'normal', '#52525b');
    const noteLines = doc.splitTextToSize(note, contentWidth);
    noteLines.forEach((line, index) => doc.text(line, margin, y + 5 + index * 4));

    const pages = doc.getNumberOfPages();
    for (let page = 1; page <= pages; page++) {
        doc.setPage(page);
        doc.setDrawColor('#e4e4e7');
        doc.line(margin, height - 17, width - margin, height - 17);
        font(9, 'normal', '#52525b');
        doc.text('Controle de Publicadores', margin, height - 11);
        doc.text(`${page} / ${pages}`, width - margin, height - 11, { align: 'right' });
    }

    return {
        filename: `ausentes-reuniao-${dateKey}.pdf`,
        content: Buffer.from(doc.output('arraybuffer')),
        contentType: 'application/pdf',
    };
}
