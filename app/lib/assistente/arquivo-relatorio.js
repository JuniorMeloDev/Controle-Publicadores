import { parsearMarkdown, textoParaCopiar } from './markdownParser.js';
import { isCalendarDate } from '../meeting-calendar.js';
import { marca } from '../marca-congregacao.js';
import { graficoAssistencia, coresAssistencia } from './grafico-assistencia.js';

const limpar = s => textoParaCopiar(s, globalThis.location?.origin).replace(/\s+/g, ' ').trim();
export function dadosRelatorio(conteudo) {
  const blocos = parsearMarkdown(conteudo);
  const titulo = blocos[0]?.type === 'heading' ? limpar(blocos.shift().text) : 'Relatório do assistente';
  const nome = titulo.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 84);
  const partes = blocos.flatMap(b => {
    if (b.type === 'table') return [{ colunas: b.headers.map(limpar), linhas: b.rows.map(r => r.map(limpar)) }];
    if (b.type === 'list') return b.items.map(s => ({ texto: limpar(s), lista: true }));
    return [{ texto: limpar(b.text), destaque: b.type === 'heading' }];
  });
  return { titulo, nome, partes };
}

function celula(s, coluna) {
  // Nomes e texto livre permanecem strings, inclusive quando começam por "=".
  if (/^(?:grupo|nome|responsável)/i.test(coluna)) return { t: 's', v: s };
  if (/^\d{2}\/\d{2}\/\d{4}$/.test(s)) {
    const iso = s.split('/').reverse().join('-');
    if (isCalendarDate(iso)) return { t: 'n', v: Date.parse(iso) / 86400000 + 25569, z: 'dd/mm/yyyy' };
  }
  if (/^[+-]?\d+(?:,\d+)?%$/.test(s)) return { t: 'n', v: Number(s.slice(0, -1).replace(',', '.')) / 100, z: s.includes(',') ? '0.0#%' : '0%' };
  if (/^-?\d+(?:,\d+)?$/.test(s)) return { t: 'n', v: Number(s.replace(',', '.')) };
  return { t: 's', v: s };
}

const congregacao = 'Congregação ' + marca.nome;
const corExcel = hex => ({ argb: 'FF' + hex.slice(1).toUpperCase() });
const fundoExcel = hex => ({ type: 'pattern', pattern: 'solid', fgColor: corExcel(hex) });

export function planilhaDoRelatorio(ExcelJS, relatorio, logo) {
  const livro = new ExcelJS.Workbook();
  livro.creator = congregacao;
  livro.title = relatorio.titulo;
  const imagem = livro.addImage({ buffer: logo, extension: 'png' });
  function criarAba(nome, larguras) {
    const aba = livro.addWorksheet(nome, {
      views: [{ state: 'frozen', ySplit: nome === 'Resumo' ? 3 : 4, showGridLines: false }],
      pageSetup: { fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9,
        orientation: larguras.length > 4 ? 'landscape' : 'portrait' },
    });
    const n = larguras.length;
    const extra = Math.max(0, 80 - larguras.reduce((a, b) => a + b, 0)) / n;
    larguras.forEach((w, i) => { aba.getColumn(i + 1).width = w + extra; });
    const cabecalho = [congregacao.toUpperCase(), marca.sistema, relatorio.titulo];
    cabecalho.forEach((texto, i) => {
      if (n > 1) aba.mergeCells(i + 1, 1, i + 1, n);
      const linha = aba.getRow(i + 1);
      linha.height = [29, 35, 36][i];
      const c = linha.getCell(1);
      c.value = texto;
      c.font = { name: 'Calibri', bold: true, size: [11, 17, 14][i],
        color: corExcel([marca.destaque, '#ffffff', marca.fundo][i]) };
      c.fill = fundoExcel(i === 2 ? '#F0EBF7' : marca.fundo);
      c.alignment = { horizontal: 'left', indent: [10, 7, 1][i], vertical: i === 0 ? 'bottom' : 'middle', wrapText: true };
    });
    aba.addImage(imagem, { tl: { col: 0, row: 0 }, ext: { width: 82, height: 82 }, editAs: 'oneCell' });
    return aba;
  }
  const notas = [];
  let numero = 0;
  for (const parte of relatorio.partes) {
    if (!parte.colunas) {
      notas.push(parte.texto);
      continue;
    }
    const { colunas, linhas } = parte;
    const nome = ++numero === 1 ? 'Dados' : 'Dados ' + numero;
    const aba = criarAba(nome, colunas.map((c, i) =>
      Math.min(65, linhas.reduce((n, l) => Math.max(n, (l[i] || '').length + 3), Math.max(15, c.length + 6)))));
    const titulos = aba.addRow(colunas);
    titulos.height = 24;
    titulos.font = { bold: true, color: corExcel('#ffffff') };
    titulos.fill = fundoExcel('#582392');
    titulos.alignment = { vertical: 'middle', indent: 1, horizontal: 'left' };
    for (const valores of linhas) {
      const linha = aba.addRow([]);
      colunas.forEach((c, i) => {
        const { v, z } = celula(valores[i] ?? '', c);
        const destino = linha.getCell(i + 1);
        destino.value = v;
        if (z) destino.numFmt = z;
        destino.alignment = { vertical: 'middle', wrapText: true };
        if (linha.number % 2) destino.fill = fundoExcel('#F7F4FB');
      });
    }
    aba.autoFilter = { from: 'A4', to: { row: aba.rowCount, column: colunas.length } };
    notas.push('Aba ' + nome + ' · ' + linhas.length + (linhas.length === 1 ? ' registro' : ' registros'));
  }
  const resumo = criarAba('Resumo', [112]);
  for (const texto of notas) {
    const linha = resumo.addRow([texto]);
    linha.alignment = { wrapText: true, vertical: 'middle' };
    linha.height = 9 + 16 * Math.ceil(texto.length / 90);
  }
  return livro;
}

export function pdfDoRelatorio(JsPDF, relatorio, logo) {
  const largo = relatorio.partes.some(p => p.colunas?.length >= 5);
  const doc = new JsPDF({ unit: 'mm', format: 'a4', orientation: largo ? 'landscape' : 'portrait' });
  const margem = 15, largura = doc.internal.pageSize.getWidth() - 2 * margem;
  const fim = doc.internal.pageSize.getHeight() - 19;
  const roxo = '#582392', escuro = '#251B36';
  let y;
  function fonte(tamanho, cor, negrito = false) {
    doc.setFont('helvetica', negrito ? 'bold' : 'normal').setFontSize(tamanho).setTextColor(cor);
  }
  function pagina(nova = true) {
    if (nova) doc.addPage();
    doc.setFillColor(marca.fundo).rect(0, 0, largura + 2 * margem, 35, 'F');
    doc.addImage(logo, 'PNG', margem, 5, 25, 25, 'congregacao-logo', 'FAST');
    fonte(10, marca.destaque, true);
    doc.text(congregacao.toUpperCase(), margem + 31, 14);
    fonte(18, '#ffffff', true);
    doc.text(marca.sistema, margem + 31, 24);
    fonte(15, escuro, true);
    const titulo = doc.splitTextToSize(relatorio.titulo, largura);
    doc.text(titulo, margem, 47);
    y = 49 + titulo.length * 6;
  }
  doc.setProperties({ title: relatorio.titulo, author: congregacao });
  pagina(false);
  for (const parte of relatorio.partes) {
    if (!parte.colunas) {
      const estilo = () => fonte(parte.destaque ? 12 : 10, parte.destaque ? roxo : escuro, parte.destaque);
      estilo();
      const linhas = doc.splitTextToSize((parte.lista ? '•  ' : '') + parte.texto, largura);
      for (const linha of linhas) {
        if (y + 6 > fim) { pagina(); estilo(); }
        doc.text(linha, margem, y);
        y += 5.3;
      }
      y += parte.lista ? 1 : 3;
      continue;
    }
    const { colunas, linhas } = parte;
    const grafico = graficoAssistencia(colunas, linhas);
    for (let inicio = 0; grafico && inicio < grafico.dados.length; inicio += 16) {
      const barras = grafico.dados.slice(inicio, inicio + 16);
      if (y + 19 + barras.length * 6 > fim) pagina();
      fonte(10, roxo, true);
      doc.text('Média de pessoas por reunião · ' + colunas[0], margem, y + 3);
      fonte(9, escuro);
      grafico.series.forEach((nome, i) => {
        const x = margem + i * 35;
        doc.setFillColor(coresAssistencia[i]).rect(x, y + 6, 3, 3, 'F');
        doc.text(nome, x + 5, y + 9);
      });
      y += 12;
      for (const { nome, media, valores } of barras) {
        doc.text(nome, margem, y + 3);
        doc.text(media, margem + largura, y + 3, { align: 'right' });
        let x = margem + 34;
        for (const [i, valor] of valores.entries()) {
          const w = (largura - 52) * valor / grafico.maximo;
          doc.setFillColor(coresAssistencia[i]).rect(x, y, w, 3, 'F');
          x += w;
        }
        y += 6;
      }
      y += 4;
    }
    const pesos = colunas.map((c, i) => Math.min(32, linhas.reduce((n, l) => Math.max(n, (l[i] || '').length), Math.max(10, c.length))));
    const total = pesos.reduce((a, b) => a + b, 0);
    const larguras = pesos.map(p => largura * p / total);
    function quebrar(valores, cabecalho) {
      fonte(9, cabecalho ? '#ffffff' : escuro, cabecalho);
      return colunas.map((_, i) => doc.splitTextToSize(valores[i] || '—', larguras[i] - 5));
    }
    const altura = celulas => Math.max(...celulas.map(c => c.length)) * 4.3 + 5;
    function desenhar(celulas, cor, cabecalho = false) {
      const h = altura(celulas);
      doc.setFillColor(cor).rect(margem, y, largura, h, 'F');
      fonte(9, cabecalho ? '#ffffff' : escuro, cabecalho);
      let x = margem;
      celulas.forEach((cel, i) => {
        if (cel.length) doc.text(cel, x + 2.5, y + 5.5);
        x += larguras[i];
      });
      y += h;
    }
    const titulos = quebrar(colunas, true);
    if (y + altura(titulos) + 16 > fim) pagina();
    desenhar(titulos, roxo, true);
    linhas.forEach((linha, i) => {
      const celulas = quebrar(linha, false);
      while (celulas.some(c => c.length)) {
        if (y + altura(celulas) > fim) { pagina(); desenhar(titulos, roxo, true); }
        const cabem = Math.max(1, Math.floor((fim - y - 5) / 4.3));
        desenhar(celulas.map(c => c.splice(0, cabem)), i % 2 ? '#F9F8FB' : '#F0EBF7');
      }
    });
    y += 8;
  }
  const paginas = doc.getNumberOfPages();
  for (let i = 1; i <= paginas; i++) {
    doc.setPage(i);
    fonte(9, '#645B73');
    doc.text('Página ' + i + ' de ' + paginas, margem + largura, fim + 10, { align: 'right' });
  }
  return doc;
}

export async function baixarRelatorio(conteudo, formato) {
  const relatorio = dadosRelatorio(conteudo);
  const resposta = await fetch('/' + marca.logo);
  if (!resposta.ok) throw new Error('Não foi possível carregar o logotipo da congregação.');
  const logo = new Uint8Array(await resposta.arrayBuffer());
  if (formato === 'pdf') {
    const { jsPDF } = await import('jspdf');
    pdfDoRelatorio(jsPDF, relatorio, logo).save(relatorio.nome + '.pdf');
  } else {
    const { default: ExcelJS } = await import('exceljs');
    const bytes = await planilhaDoRelatorio(ExcelJS, relatorio, logo).xlsx.writeBuffer();
    const link = document.createElement('a');
    link.href = URL.createObjectURL(new Blob([bytes], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    link.download = relatorio.nome + '.xlsx';
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 30000);
  }
}
