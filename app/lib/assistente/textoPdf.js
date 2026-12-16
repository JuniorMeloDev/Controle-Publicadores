import { getResolvedPDFJS } from 'unpdf';

const maximoPaginas = 60;
const maximoCaracteres = 30_000;

function posicionarTrechos(items, viewport) {
  return items.filter(item => item.str?.trim()).map(item => {
    const [x, y] = viewport.convertToViewportPoint(item.transform[4], item.transform[5]);
    return { texto: item.str.trim(), x, y, largura: item.width };
  }).sort((a, b) => a.y - b.y || a.x - b.x);
}

export function agruparLinhas(trechos) {
  const linhas = [];
  for (const trecho of trechos) {
    const ultima = linhas.at(-1);
    if (ultima && trecho.y - ultima.y < 2.5) ultima.trechos.push(trecho);
    else linhas.push({ y: trecho.y, trechos: [trecho] });
  }
  return linhas;
}

function organizarLinhas(trechos) {
  return agruparLinhas(trechos).map(({ trechos: linha }) => {
    linha.sort((a, b) => a.x - b.x);
    return linha.map((trecho, i) => {
      const anterior = linha[i - 1];
      const separador = anterior ? (trecho.x - anterior.x - anterior.largura > 12 ? ' | ' : ' ') : '';
      return separador + trecho.texto;
    }).join('');
  }).join('\n');
}

export async function lerPosicoesPdf(bytes, signal) {
  const { getDocument } = await getResolvedPDFJS();
  const prazo = AbortSignal.timeout(2_500);
  const cancelamento = signal ? AbortSignal.any([prazo, signal]) : prazo;
  cancelamento.throwIfAborted();
  const tarefa = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false, useSystemFonts: false, useWorkerFetch: false, verbosity: 0 });
  let liberacao;
  const liberar = () => liberacao ??= tarefa.destroy().catch(() => {});
  cancelamento.addEventListener('abort', liberar, { once: true });
  try {
    const pdf = await tarefa.promise;
    if (pdf.numPages > maximoPaginas) return null;
    const paginas = [];
    let total = 0;
    for (let numero = 1; numero <= pdf.numPages; numero++) {
      cancelamento.throwIfAborted();
      const pagina = await pdf.getPage(numero);
      const { items } = await pagina.getTextContent();
      const trechos = posicionarTrechos(items, pagina.getViewport({ scale: 1 }));
      total += trechos.reduce((soma, trecho) => soma + trecho.texto.length, 0);
      if (total > maximoCaracteres) return null;
      paginas.push(trechos);
    }
    return paginas;
  } catch {
    signal?.throwIfAborted();
    return null;
  } finally {
    cancelamento.removeEventListener('abort', liberar);
    await liberar();
  }
}

export async function lerTextoPdf(bytes, signal) {
  const paginas = await lerPosicoesPdf(bytes, signal);
  if (!paginas) return null;
  const textos = paginas.map(organizarLinhas);
  // Um rodapé sozinho não representa o conteúdo de uma página digitalizada.
  if (textos.some(texto => texto.length < 30 || texto.includes('\uFFFD'))) return null;
  return textos.map((texto, indice) => `Página ${indice + 1}\n${texto}`).join('\n\n');
}
