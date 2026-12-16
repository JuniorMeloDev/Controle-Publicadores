import { isCalendarDate } from '../meeting-calendar.js';
import { agruparLinhas, lerPosicoesPdf } from './textoPdf.js';

export const normalizarEscala = texto => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

const tipos = new Map(Object.entries({
  leitor: 'Leitor de A Sentinela',
  'leitor de a sentinela': 'Leitor de A Sentinela',
  'ind interno': 'Indicador Interno',
  'indicador interno': 'Indicador Interno',
  'ind externo volante': 'Ind. Externo / Volante',
  'indicador externo volante': 'Ind. Externo / Volante',
  'ind externo': 'Indicador Externo',
  'indicador externo': 'Indicador Externo',
  volante: 'Volante',
  'anciao de apoio': 'Ancião de Apoio',
}));

const meio = trecho => trecho.x + trecho.largura / 2;
const juntar = trechos => [...trechos].sort((a, b) => a.y - b.y || a.x - b.x).map(t => t.texto).join(' ').replace(/\s+/g, ' ').trim();

function dataDoCabecalho(texto) {
  const data = /^(\d{1,2})\/(\d{1,2})\/(\d{2}|\d{4})$/.exec(texto);
  if (!data) return null;
  const [, dia, mes, ano] = data;
  const valor = `${ano.length === 2 ? '20' + ano : ano}-${mes.padStart(2, '0')}-${dia.padStart(2, '0')}`;
  return isCalendarDate(valor) ? valor : null;
}

export async function extrairEscalaPdf(arquivo, signal) {
  const paginas = await lerPosicoesPdf(Buffer.from(arquivo.data, 'base64'), signal);
  const erro = 'O PDF precisa ter a tabela de Privilégios Mecânicos com os privilégios à esquerda e as datas nas colunas.';
  if (!paginas?.length) return { erro };
  const vagas = [];
  const datas = new Set();
  let vazias = 0;
  for (const trechos of paginas) {
    const linhas = agruparLinhas(trechos);
    const cabecalhos = linhas.filter(linha => linha.trechos.some(t => normalizarEscala(t.texto) === 'privilegio'));
    if (!cabecalhos.length) return { erro };
    for (const [indice, cabecalho] of cabecalhos.entries()) {
      const colunas = cabecalho.trechos.map(t => ({ x: meio(t), data: dataDoCabecalho(t.texto) }))
        .filter(t => t.data).sort((a, b) => a.x - b.x);
      if (!colunas.length || colunas.some(({ data }, i) => i && data <= colunas[i - 1].data)) return { erro };
      colunas.forEach(({ data }) => datas.add(data));
      const espaco = colunas.length > 1 ? colunas[1].x - colunas[0].x : 70;
      const esquerda = colunas[0].x - espaco / 2;
      const fim = cabecalhos[indice + 1]?.y ?? Infinity;
      const rotulos = linhas.filter(linha => linha.y > cabecalho.y && linha.y < fim).map(linha => ({
        y: linha.y, privilegio: tipos.get(normalizarEscala(juntar(linha.trechos.filter(t => meio(t) < esquerda)))),
      })).filter(linha => linha.privilegio);
      if (!rotulos.length || new Set(rotulos.map(linha => linha.privilegio)).size !== rotulos.length) return { erro };
      for (const [r, linha] of rotulos.entries()) {
        const anterior = rotulos[r - 1]?.y ?? (linha.y - (rotulos[r + 1]?.y - linha.y || 20));
        const proxima = rotulos[r + 1]?.y ?? (linha.y + (linha.y - anterior));
        const celulas = colunas.map(() => []);
        for (const trecho of trechos) {
          if (trecho.y < (linha.y + anterior) / 2 || trecho.y >= (linha.y + proxima) / 2 || meio(trecho) < esquerda) continue;
          const coluna = colunas.findIndex(({ x }, i) => meio(trecho) < (x + (colunas[i + 1]?.x ?? x + espaco)) / 2);
          if (coluna !== -1) celulas[coluna].push(trecho);
        }
        for (const [c, celula] of celulas.entries()) {
          const nome = juntar(celula);
          if (!normalizarEscala(nome)) vazias++;
          else vagas.push({ data: colunas[c].data, privilegio: linha.privilegio, nome });
        }
      }
    }
  }
  if (!vagas.length || vagas.length > 240) return { erro: 'A importação aceita PDFs com até 240 designações preenchidas. Verifique ou divida a escala.' };
  const dias = [...datas].sort();
  return { vagas, vazias, inicio: dias[0], fim: dias.at(-1), totalDatas: dias.length };
}
