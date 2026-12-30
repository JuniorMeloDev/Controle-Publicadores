import { truncatePartTitle } from './life-ministry-parts.js';

export function getShortName(fullName) {
  if (!fullName || typeof fullName !== 'string') return '';
  const parts = fullName.split(' ').filter(Boolean);
  if (parts.length === 1) return fullName;
  return `${parts[0]} ${parts[parts.length - 1]}`;
}

export function writeLifeMinistryPdf(doc, { schedule, assignments, weekText, publicadores = [] }) {
  // --- CONFIGURAÇÕES GERAIS ---
  const margin = 5;
  const pageWidth = 210;
  const contentWidth = pageWidth - (margin * 2);
  let currentY = margin;

  // Cores
  const colors = {
    blue: [23, 58, 110],
    orange: [160, 80, 0],   // Amber-700 approx
    red: [150, 0, 0],
    black: [0, 0, 0],
    gray: [100, 100, 100],
    cyan: [0, 150, 150]
  };

  const borderColor = [0, 0, 0];
  const headerBgFn = () => doc.setFillColor(240, 240, 240);
  const timeBgFn = () => doc.setFillColor(230, 230, 230);
  const sectionBgFn = (c) => () => doc.setFillColor(...c); // Header section
  const highlightBgFn = () => doc.setFillColor(230, 230, 230); // Destaque Presidente

  // --- HELPERS DE TEXTO RICO ---

  // 1. Parsing: Transforma string crua em array de pedaços com estilo
  const parseRichText = (text, type) => {
    const parts = [];
    if (!text) return parts;
    const normalized = text.replace(/(\d+)\s*MIN/g, '$1 min').replace(/(\d+)\s*Min/g, '$1 min');

    if (type === 'treasures') {
      const match = normalized.match(/^(.*?)(\(\d+\s*min\))(.*)$/i);
      if (match) {
        // Título (com ou sem numero)
        let title = match[1];
        const numMatch = title.match(/^(\d+\.)\s*(.*)$/);
        if (numMatch) {
          parts.push({ text: numMatch[1] + " ", color: colors.blue, font: "bold" });
          parts.push({ text: numMatch[2], color: colors.blue, font: "bold" });
        } else {
          parts.push({ text: title, color: colors.blue, font: "bold" });
        }
        // Tempo
        parts.push({ text: " " + match[2], color: colors.black, font: "bold" }); // Negrito para tempo
        // Resto
        if (match[3]) parts.push({ text: match[3], color: colors.black, font: "bold" });
      } else {
        parts.push({ text: normalized, color: colors.blue, font: "bold" });
      }

    } else if (type === 'ministry') {
      const match = normalized.match(/^(.*?)(\(\d+\s*min\))(:?)\s*(.*)$/i);
      if (match) {
        parts.push({ text: match[1].toUpperCase(), color: colors.orange, font: "bold" }); // Título
        parts.push({ text: " " + match[2] + match[3], color: colors.black, font: "bold" }); // Tempo

        // Source parsing para parenteses em outra cor
        const source = match[4];
        const sourceParts = source.split(/(\([^)]+\))/g);
        sourceParts.forEach(sp => {
          if (sp.startsWith('(') && sp.endsWith(')')) {
            // Se for (...min) ignora cor diferente, senão cyan
            if (sp.includes('min')) parts.push({ text: " " + sp, color: colors.black, font: "bold" });
            else parts.push({ text: " " + sp, color: colors.cyan, font: "normal" });
          } else if (sp.trim()) {
            parts.push({ text: " " + sp, color: colors.black, font: "bold" });
          }
        });
      } else {
        parts.push({ text: normalized.toUpperCase(), color: colors.orange, font: "bold" });
      }

    } else if (type === 'living') {
      if (normalized.toLowerCase().includes('cântico')) {
        parts.push({ text: normalized, color: colors.blue, font: "bold" });
        return parts;
      }
      const match = normalized.match(/^(.*?)(\(\d+\s*min\))(:?)\s*(.*)$/i);
      if (match) {
        parts.push({ text: match[1], color: colors.red, font: "bold" });
        parts.push({ text: " " + match[2] + match[3], color: colors.black, font: "bold" });
        // Source
        if (match[4]) parts.push({ text: " " + match[4], color: colors.black, font: "bold" });
      } else {
        parts.push({ text: normalized, color: colors.red, font: "bold" });
      }
    } else {
      // Default / Normal
      parts.push({ text: normalized, color: colors.black, font: "normal" });
    }
    return parts;
  };

  // 2. Measure & Render: Calcula quebras de linha e desenha
  const measureAndRender = (richParts, x, y, maxWidth, lineHeight = 5, dryRun = false) => {
    doc.setFontSize(10); // Base size
    let cursorX = 0;
    let cursorY = 0; // Relative Y
    let maxLineWidth = 0;

    // Simulação de linhas
    let lines = [];
    let currentLine = [];
    let currentLineWidth = 0;

    // Flatten words
    const words = [];
    richParts.forEach(part => {
      doc.setFont("helvetica", part.font || "normal");
      const partWords = part.text.split(/(\s+)/); // Keep spaces
      const { text: fullText, ...style } = part; // Separa o texto full do estilo

      partWords.forEach(w => {
        if (!w) return;
        const wWidth = doc.getTextWidth(w);
        words.push({ text: w, width: wWidth, ...style });
      });
    });

    // Word Wrap
    words.forEach(word => {
      if (currentLineWidth + word.width > maxWidth && currentLineWidth > 0 && word.text.trim()) {
        lines.push(currentLine);
        currentLine = [];
        currentLineWidth = 0;
        // Se word for espaço no inicio da linha nova, ignorar (opcional, mas simples aqui)
        if (!word.text.trim()) return;
      }
      currentLine.push(word);
      currentLineWidth += word.width;
    });
    if (currentLine.length > 0) lines.push(currentLine);

    const totalHeight = lines.length * lineHeight;

    // Render
    if (!dryRun) {
      // Centralizar verticalmente: calcular startY baseado na altura total do bloco e na altura da célula
      // mas esta função espera que o chamador passe o Y correto para começar a desenhar as linhas
      // Vamos desenhar linha a linha a partir de y

      lines.forEach((line, i) => {
        let lineX = x; // Align Left always for parts
        const lineY = y + (i * lineHeight) + (lineHeight * 0.7); // Baseline approx

        line.forEach(word => {
          doc.setFont("helvetica", word.font || "normal");
          doc.setTextColor(...(word.color || colors.black));
          doc.text(word.text, lineX, lineY);
          lineX += word.width;
        });
      });
    }

    return totalHeight;
  };

  // --- DRAWING PRIMITIVES ---

  const drawRect = (x, y, w, h, fillFn = null, strokeColor = borderColor) => {
    if (fillFn) { fillFn(); doc.rect(x, y, w, h, 'F'); }
    doc.setDrawColor(...strokeColor); doc.setLineWidth(0.3);
    doc.rect(x, y, w, h, 'S');
  };

  const drawTextCentered = (text, x, y, w, h, fontSize = 11, fontStyle = 'normal', color = colors.black) => {
    doc.setFontSize(fontSize); doc.setFont("helvetica", fontStyle); doc.setTextColor(...color);
    const textW = doc.getTextWidth(text);

    // Wrap se precisar (nomes grandes)
    if (textW > w - 2) {
      const lines = doc.splitTextToSize(text, w - 2);
      const blockH = lines.length * 5;
      const startY = y + (h - blockH) / 2 + 3.5;
      doc.text(lines, x + w / 2, startY, { align: 'center' });
    } else {
      doc.text(text, x + w / 2, y + h / 2 + 1.5, { align: 'center', baseline: 'middle' });
    }
  };

  const getName = (fullName) => {
    if (!fullName) return "";
    const pub = publicadores.find(p => p.nome_completo === fullName);
    return pub ? pub.nome_curto : getShortName(fullName);
  };

  // --- CONSTRUÇÃO ---

  // 1. Title Header
  const headerH = 40; // Mais alto
  const colNameW = 75; // Largura da coluna de nomes
  const infoW = colNameW; // Alinhado com a coluna de nomes
  const infoX = margin + contentWidth - infoW; // Posição X exata do final

  // Fix Overlap: Main Title box takes remaining width
  const titleBoxW = contentWidth - infoW;

  drawRect(margin, currentY, titleBoxW, headerH, headerBgFn);

  doc.setFontSize(15); doc.setTextColor(...colors.blue); doc.setFont("helvetica", "bold");
  doc.text(weekText || "", margin + (titleBoxW / 2), currentY + 14, { align: "center" });

  doc.setFontSize(19); doc.setTextColor(...colors.black);
  doc.text("NOSSA VIDA E MINISTÉRIO CRISTÃO", margin + (titleBoxW / 2), currentY + 28, { align: "center" });

  const infoTitleH = 10;
  const infoRowH = (headerH - infoTitleH) / 2;

  drawRect(infoX, currentY, infoW, infoTitleH, headerBgFn);
  drawTextCentered("Salão Principal", infoX, currentY, infoW, infoTitleH, 11, "bold");

  drawRect(infoX, currentY + infoTitleH, infoW, infoRowH); // Pres
  doc.setFontSize(10); doc.setTextColor(...colors.black); doc.text("Presidente:", infoX + 2, currentY + infoTitleH + infoRowH / 2 + 1.5);
  drawTextCentered(getName(assignments.presidente), infoX + 22, currentY + infoTitleH, infoW - 22, infoRowH, 12, "normal");

  drawRect(infoX, currentY + infoTitleH + infoRowH, infoW, infoRowH); // Ajudante
  doc.setFontSize(10); doc.setTextColor(...colors.black); doc.text("Ajudante:", infoX + 2, currentY + infoTitleH + infoRowH + infoRowH / 2 + 1.5);
  drawTextCentered(getName(assignments.ajudante), infoX + 22, currentY + infoTitleH + infoRowH, infoW - 22, infoRowH, 12, "normal");

  currentY += headerH;

  // --- TABELA ---
  const colTimeW = 16;
  // colNameW já definido acima como 75
  const colPartW = contentWidth - colTimeW - colNameW;

  // Contagem de linhas para cálculo dinâmico de altura (preencher toda a folha A4)
  let totalRowsCount = 2; // Cântico inicial + Comentários iniciais
  totalRowsCount += (schedule.treasures?.length || 0);
  if (assignments.leitura_biblia && !schedule.treasures?.some(t => t.title?.toLowerCase().includes('leitura'))) {
    totalRowsCount += 1;
  }
  totalRowsCount += (schedule.ministry?.length || 0);
  totalRowsCount += 1; // Cântico do meio
  totalRowsCount += (schedule.living?.length || 0);
  totalRowsCount += 2; // Comentários finais + Cântico final

  const pageHeight = 297;
  const topMargin = 6;
  const bottomMargin = 6;
  const usableHeight = pageHeight - topMargin - bottomMargin; // 285mm
  const sectionHeadersTotalH = 3 * 9; // 3 seções * 9mm = 27mm
  const availableForRows = usableHeight - headerH - sectionHeadersTotalH; // ~218mm
  const dynamicMinH = Math.max(12, Math.min(18.5, Math.floor((availableForRows / Math.max(1, totalRowsCount)) * 10) / 10));

  const drawRow = (time, richParts, nameVal, type, secondaryLabel = null) => {
    // Handle "Oração --->" right alignment special case
    let oracaoLabel = "";
    let finalRichParts = richParts;
    if (Array.isArray(richParts)) {
      finalRichParts = JSON.parse(JSON.stringify(richParts));
      const oraIdx = finalRichParts.findIndex(p => p.text.includes("Oração --->"));
      if (oraIdx !== -1) {
        oracaoLabel = "Oração --->";
        finalRichParts[oraIdx].text = finalRichParts[oraIdx].text.replace("Oração --->", "").trim();
      }
    }

    // Calculate Height
    let textH = 0;
    if (type !== 'header') {
      textH = measureAndRender(finalRichParts, 0, 0, colPartW - 4, 6, true); // lineHeight 6
    }

    let h = Math.max(dynamicMinH, textH + 6);

    // Header Row
    if (type === 'header') {
      drawRect(margin, currentY, contentWidth, 9, sectionBgFn(richParts.color), richParts.color);
      doc.setTextColor(255, 255, 255); doc.setFontSize(12); doc.setFont("helvetica", "bold");
      doc.text(richParts.text, margin + contentWidth / 2, currentY + 6, { align: "center" });
      currentY += 9;
      return;
    }

    // Normal Row
    // Column 1: Time
    drawRect(margin, currentY, colTimeW, h, timeBgFn);
    doc.setFontSize(10); doc.setTextColor(...colors.black); doc.setFont("helvetica", "bold");
    if (time) doc.text(time, margin + colTimeW / 2, currentY + h / 2 + 1, { align: "center", baseline: "middle" });

    // Column 2: Part (Rich Text)
    drawRect(margin + colTimeW, currentY, colPartW, h);
    const textYStart = currentY + (h - textH) / 2 - 2;
    measureAndRender(finalRichParts, margin + colTimeW + 2, textYStart, colPartW - 4, 6, false);

    // Draw Oração label
    if (oracaoLabel) {
      doc.setFontSize(10); doc.setFont("helvetica", "bold"); doc.setTextColor(...colors.black);
      doc.text(oracaoLabel, margin + colTimeW + colPartW - 2, currentY + h / 2 + 1, { align: "right", baseline: "middle" });
    }

    // Column 3: Name
    const colNameX = margin + colTimeW + colPartW;

    if (Array.isArray(nameVal)) { // Split Cell
      const halfH = h / 2;
      const isPres0 = (assignments.presidente && nameVal[0] === assignments.presidente);
      const isPres1 = (assignments.presidente && nameVal[1] === assignments.presidente);

      // Custom Fills
      if (isPres0) { highlightBgFn(); doc.rect(colNameX, currentY, colNameW, halfH, 'F'); }
      if (isPres1) { highlightBgFn(); doc.rect(colNameX, currentY + halfH, colNameW, halfH, 'F'); }

      // Draw Outer Outline
      drawRect(colNameX, currentY, colNameW, h);

      // Top Name (Standard)
      drawTextCentered(getName(nameVal[0]) || "---", colNameX, currentY, colNameW, halfH, 12);

      // Bottom Name (Styled)
      const bottomName = getName(nameVal[1]) || "---";
      const centerY = currentY + halfH + (halfH / 2); // Vertically centered in bottom half

      if (secondaryLabel) {

        // 1. Configs (New)
        const finalLabel = secondaryLabel.toLowerCase() === 'ajudante' ? 'Ajud.' : secondaryLabel;
        const labelStr = finalLabel;
        const nameStr = bottomName;

        // 2. Measure
        doc.setFontSize(9); doc.setFont("helvetica", "normal");
        const labelW = doc.getTextWidth(labelStr);

        doc.setFontSize(12); doc.setFont("helvetica", "normal");
        const nameW = doc.getTextWidth(nameStr);

        // Spacing
        const arrowW = 5.5; // Wider for new icon
        const gapArrowLabel = 3;
        const gapLabelName = 2;
        const totalW = arrowW + gapArrowLabel + labelW + gapLabelName + nameW;

        // 3. Start X (Centered Group)
        let currentX = colNameX + (colNameW - totalW) / 2;

        // 4. Draw Arrow (Down-Right "Enter" style ↳)
        const iconLeft = currentX + 0.5;

        doc.setDrawColor(100, 100, 100); // Gray
        doc.setFillColor(100, 100, 100); // Gray Fill
        doc.setLineWidth(0.6); // Medium thick

        // Coords
        const kneeX = iconLeft + 1;
        const kneeY = centerY + 1.2;
        const topY = centerY - 2;
        const shaftEndX = kneeX + 2.5;

        // L-Shape Shaft (Continuous line for clean corner)
        doc.lines([[0, kneeY - topY], [shaftEndX - kneeX, 0]], kneeX, topY);

        // Solid Arrowhead (Filled Triangle)
        const tipX = shaftEndX + 1.2;
        const headW = 0.9;
        doc.triangle(
          shaftEndX, kneeY - headW, // Top Base
          shaftEndX, kneeY + headW, // Bottom Base
          tipX, kneeY,             // Tip
          'F'                      // Fill
        );

        currentX += arrowW + gapArrowLabel;

        // 5. Draw Label
        doc.setTextColor(115, 115, 115); // Distinct Gray
        doc.setFontSize(9); doc.setFont("helvetica", "normal");
        doc.text(labelStr, currentX, centerY, { baseline: 'middle' });
        currentX += labelW + gapLabelName;

        // 6. Draw Name
        doc.setTextColor(0, 0, 0);
        doc.setFontSize(12); doc.setFont("helvetica", "normal");
        doc.text(nameStr, currentX, centerY, { baseline: 'middle' });

      } else {
        drawTextCentered(bottomName, colNameX, currentY + halfH, colNameW, halfH, 12);
      }

    } else {
      const isPres = (assignments.presidente && nameVal === assignments.presidente);
      drawRect(colNameX, currentY, colNameW, h, isPres ? highlightBgFn : null);
      drawTextCentered(getName(nameVal) || "", colNameX, currentY, colNameW, h, 12);
    }

    currentY += h;
  };

  // --- TIME CALCULATION HELPERS ---
  let currentMinutes = 19 * 60 + 30; // Início 19:30

  const formatTime = (minutes) => {
    const h = Math.floor(minutes / 60);
    const m = minutes % 60;
    return `${h}:${m.toString().padStart(2, '0')}`;
  };

  const getDuration = (text) => {
    if (!text) return 0;
    const match = text.match(/\((\d+)\s*min\)/i);
    if (match) return parseInt(match[1], 10);
    return 0;
  };

  // 1. Initial
  const initParts = parseRichText(`${schedule.initialSong || schedule.openingSong || "Cântico"}    Oração --->`, 'normal');
  if (initParts[0]) initParts[0] = { ...initParts[0], color: colors.blue, font: "bold" };
  drawRow(formatTime(currentMinutes), initParts, assignments.oracao_inicial);
  currentMinutes += 5; // Cântico + Oração (5 min)

  // Comentários Iniciais
  const commentsText = schedule.openingComments || 'Comentários Iniciais (1 min)';
  const commentsDuration = getDuration(commentsText) || 1;
  drawRow(formatTime(currentMinutes), parseRichText(commentsText, 'normal'), assignments.comentarios_iniciais);
  currentMinutes += commentsDuration;

  // 2. Treasures
  drawRow('', { text: 'TESOUROS DA PALAVRA DE DEUS', color: colors.blue }, '', 'header');
  schedule.treasures?.forEach((part, idx) => {
    drawRow(formatTime(currentMinutes), parseRichText(truncatePartTitle(part.title), 'treasures'), assignments[`tesouro_${idx}`]);
    currentMinutes += getDuration(part.title) + 1; // +1 min transition
  });

  if (assignments.leitura_biblia) {
    const bibleText = 'Leitura da Bíblia (4 min)';
    drawRow(formatTime(currentMinutes), parseRichText(bibleText, 'treasures'), assignments.leitura_biblia);
    currentMinutes += getDuration(bibleText) + 1; // +1 min transition
  }

  // 3. Ministry
  drawRow('', { text: 'FAÇA SEU MELHOR NO MINISTÉRIO', color: colors.orange }, '', 'header');
  schedule.ministry?.forEach((part, idx) => {
    const parts = parseRichText(truncatePartTitle(part.title), 'ministry');
    const isDiscurso = part.title.toLowerCase().includes('discurso');

    let assignVal;
    let label = null;
    if (isDiscurso) {
      assignVal = assignments[`ministerio_${idx}`] || assignments[`ministerio_${idx}_1`];
    } else {
      const s = assignments[`ministerio_${idx}_1`] || assignments[`ministerio_${idx}`];
      const a = assignments[`ministerio_${idx}_2`];
      assignVal = [s, a];
      label = "Ajudante";
    }

    drawRow(formatTime(currentMinutes), parts, assignVal, null, label);
    currentMinutes += getDuration(part.title) + 1; // +1 min transition
  });

  // 4. Living
  drawRow('', { text: 'NOSSA VIDA CRISTÃ', color: colors.red }, '', 'header');

  // Middle Song (Now 3 min)
  drawRow(formatTime(currentMinutes), parseRichText(schedule.middleSong || "Cântico do Meio", 'living'), assignments.cantico_meio);
  currentMinutes += 3;

  schedule.living?.forEach((part, idx) => {
    const parts = parseRichText(truncatePartTitle(part.title), 'living');
    const isBibleStudy = part.title.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').includes('estudo biblico');

    let assignVal;
    let label = null;
    if (isBibleStudy) {
      const s = assignments[`vida_${idx}_1`] || assignments[`vida_${idx}`];
      const a = assignments[`vida_${idx}_2`];
      assignVal = [s, a];
      label = "Leitor";
    } else {
      assignVal = assignments[`vida_${idx}`] || assignments[`vida_${idx}_1`];
    }

    drawRow(formatTime(currentMinutes), parts, assignVal, null, label);
    currentMinutes += getDuration(part.title);
  });

  // Finish
  const finalCommentsText = schedule.finalComments || 'Comentários Finais (3 min)';
  const finalCommentsDuration = getDuration(finalCommentsText) || 3;
  drawRow(formatTime(currentMinutes), parseRichText(finalCommentsText, 'normal'), assignments.comentarios_finais);
  currentMinutes += finalCommentsDuration;

  const finalParts = parseRichText(`${schedule.finalSong || "Cântico"}    Oração --->`, 'normal');
  if (finalParts[0]) finalParts[0] = { ...finalParts[0], color: colors.blue, font: "bold" };
  drawRow(formatTime(currentMinutes), finalParts, assignments.oracao_final);
  return doc;
}
