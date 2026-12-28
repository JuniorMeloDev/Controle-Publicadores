import test from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import { PDFDocument } from 'pdf-lib';
import * as XLSX from 'xlsx';
import ExcelJS from 'exceljs';
import { getEmailLogoAttachment } from '../app/lib/email-brand.js';
import { dadosRelatorio, pdfDoRelatorio, planilhaDoRelatorio } from '../app/lib/assistente/arquivo-relatorio.js';
import { pedidoDeCampo, executarPedidoDeCampo } from '../app/lib/assistente/campo.js';
import { codificarResposta } from '../app/lib/assistente/politica.js';
import { buildAllPermissions } from '../app/lib/access-control.js';
import { pedidoDeAssistencia, relatorioDeAssistencia } from '../app/lib/assistente/assistencia.js';
import { graficoAssistencia } from '../app/lib/assistente/grafico-assistencia.js';

const hoje = '2026-12-26';

test('assistência produz barras proporcionais às médias, PDF com gráfico e Excel numérico', async () => {
  const plano = pedidoDeAssistencia('Gráfico de assistência dos últimos 2 meses', hoje);
  const rows = ['11-04', '11-11', '12-02'].map(dia => ({
    data: '2026-' + dia, tipo: 'Meio de Semana', presencial: 10, zoom: 3, visitantes: 2,
  }));
  const dados = dadosRelatorio(await relatorioDeAssistencia({ query: async () => ({ rows }) }, plano, hoje));
  const tabela = dados.partes.find(p => p.colunas);
  const grafico = graficoAssistencia(tabela.colunas, tabela.linhas);
  assert.equal(grafico.maximo, 15);
  assert.deepEqual(grafico.dados.map(d => d.valores), [[10, 3, 2], [10, 3, 2]]);
  const { content } = await getEmailLogoAttachment();
  const doc = pdfDoRelatorio(jsPDF, dados, content);
  assert.match(doc.internal.pages.slice(1).flat().join(' '), /pessoas por reuni/);
  const pdf = await PDFDocument.load(doc.output('arraybuffer'));
  assert.equal(pdf.getTitle(), 'Assistência das reuniões');
  const livro = planilhaDoRelatorio(ExcelJS, dados, content);
  assert.equal(livro.getWorksheet('Dados').getCell('G5').value, 15);
  assert.equal(livro.getWorksheet('Dados').getCell('F5').value, 30);
});
const pergunta = 'Gere um relatório em PDF e Excel dos territórios do grupo Opala em outubro de 2026';
const conteudo = '### Territórios do grupo Opala\n\n01/10/2026 a 31/10/2026 · **75%** de cobertura\n\n' +
  '| Território | Última conclusão | Cobertura | Situação atual |\n| --- | --- | --- | --- |\n' +
  Array.from({ length: 80 }, (_, i) => '| ' + (i + 1) + ' | 10/10/2026 | 75% | Atenção |').join('\n') +
  '\n\n| Grupo | Cobertura |\n| --- | --- |\n| =2+3 | 83,3% |';

test('pedido direto e continuação em Excel preservam grupo e período e exportam todas as páginas', async () => {
  const pedido = pedidoDeCampo(pergunta, hoje);
  assert.deepEqual(pedido.formatos, ['pdf', 'xlsx']);
  assert.deepEqual(pedido.grupos, ['opala']);
  assert.equal(pedido.inicio, '2026-10-01');
  const content = codificarResposta('Tabela', pedido.acao, null, null, pedido);
  const repetir = pedidoDeCampo('E em Excel?', hoje, [{ role: 'assistant', content }]);
  assert.deepEqual(repetir.formatos, ['xlsx']);
  assert.deepEqual(repetir.grupos, ['opala']);
  assert.equal(repetir.fim, '2026-10-31');
  const db = { query: async (sql, args) => {
    if (sql.startsWith('SELECT id, nome_grupo')) return { rows: [{ id: 7, nome_grupo: 'Opala' }] };
    if (sql.includes('to_regclass')) return { rows: [] };
    assert.equal(args[4], 7);
    return { rows: Array.from({ length: 37 }, (_, i) => ({ numero: i + 1, total: 1, ultima: '2026-10-10' })) };
  } };
  const resposta = await executarPedidoDeCampo(db, buildAllPermissions(), repetir, 1, hoje);
  assert.equal(dadosRelatorio(resposta.texto).partes.find(p => p.colunas).linhas.length, 37);
  assert.doesNotMatch(resposta.texto, /Ver mais/);
  assert.match((await executarPedidoDeCampo({}, {}, repetir, 1, hoje)).texto, /permissão/);
  assert.equal(pedidoDeCampo('Gere PDF da agenda de campo deste mês', hoje).acao, 'agenda-campo');
  assert.equal(pedidoDeCampo('Gere um relatório de campo em PDF', hoje).modo, 'cobertura');
});

test('PDF preserva o título e pagina tabelas longas', async () => {
  const dados = dadosRelatorio(conteudo);
  assert.equal(dados.nome, 'territorios-do-grupo-opala');
  const { content } = await getEmailLogoAttachment();
  const doc = pdfDoRelatorio(jsPDF, dados, content);
  const pdf = await PDFDocument.load(doc.output('arraybuffer'));
  assert.equal(pdf.getAuthor(), 'Congregação Praia dos Corais');
  for (const pagina of doc.internal.pages.slice(1)) {
    assert.match(pagina.join(' '), /\/I0 Do/);
    assert.match(pagina.join(' '), /PRAIA DOS CORAIS/);
  }
  assert.ok(pdf.getPageCount() >= 3);
  assert.equal(pdf.getTitle(), 'Territórios do grupo Opala');
});

test('XLSX inclui a marca em cada aba e preserva números, datas, percentuais, filtros e texto sem fórmulas', async () => {
  const { content } = await getEmailLogoAttachment();
  const livro = planilhaDoRelatorio(ExcelJS, dadosRelatorio(conteudo), content);
  const bytes = await livro.xlsx.writeBuffer();
  const reaberto = await new ExcelJS.Workbook().xlsx.load(bytes);
  for (const aba of reaberto.worksheets) {
    assert.equal(aba.getCell('A1').value, 'CONGREGAÇÃO PRAIA DOS CORAIS');
    assert.equal(aba.getCell('A2').value, 'Controle de Publicadores');
    assert.equal(aba.getCell('A3').value, 'Territórios do grupo Opala');
    assert.deepEqual(reaberto.getImage(aba.getImages()[0].imageId).buffer, content);
  }
  const { Sheets } = XLSX.read(bytes, { type: 'buffer', cellDates: true });
  assert.equal(Sheets.Dados['!autofilter'].ref, 'A4:D84');
  assert.equal(Sheets.Dados.A84.v, 80);
  assert.equal(Sheets.Dados.B5.t, 'd');
  assert.equal(Sheets.Dados.B5.w, '10/10/2026');
  assert.equal(Sheets.Dados.C5.v, 0.75);
  assert.equal(Sheets.Dados.D5.v, 'Atenção');
  assert.equal(Sheets['Dados 2'].A5.v, '=2+3');
  assert.equal(Sheets['Dados 2'].A5.f, undefined);
});
