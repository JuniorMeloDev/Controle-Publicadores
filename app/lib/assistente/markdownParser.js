export function linkDeDesignacoes(href) {
  return /^\/admin\/designacoes(?:\?(?:highlight=\d+|aba=privilegios-mecanicos))?$/.test(href);
}

export function textoParaCopiar(conteudo, origem) {
  return conteudo.replace(/\[([^\]]+)\]\(([^)]+)\)/g, (_, rotulo, href) => {
    if (linkDeDesignacoes(href)) {
      return rotulo + ' — ' + new URL(href, origem).href;
    }
    return /^https?:\/\//i.test(href) ? rotulo + ' — ' + href : rotulo;
  }).replace(/^#{1,6}\s+/gm, '').replace(/\*\*([^*]+)\*\*/g, '$1');
}

export function parsearMarkdown(texto) {
  if (!texto || typeof texto !== 'string') return [];

  const linhas = texto.replace(/\r\n/g, '\n').split('\n');
  const blocos = [];
  let i = 0;

  while (i < linhas.length) {
    const linha = linhas[i];
    const linhaTrim = linha.trim();

    // 1. Linha vazia
    if (!linhaTrim) {
      i++;
      continue;
    }

    // 2. Título (## ou ###)
    const matchHeading = linhaTrim.match(/^(#{1,4})\s+(.+)$/);
    if (matchHeading) {
      blocos.push({
        type: 'heading',
        level: matchHeading[1].length,
        text: matchHeading[2].trim(),
      });
      i++;
      continue;
    }

    // 3. Citação (> ...)
    if (linhaTrim.startsWith('>')) {
      const conteudoCitacao = [];
      while (i < linhas.length && (linhas[i].trim().startsWith('>') || (linhas[i].trim() && conteudoCitacao.length > 0 && !linhas[i].trim().startsWith('#')))) {
        conteudoCitacao.push(linhas[i].replace(/^>\s?/, ''));
        i++;
      }
      blocos.push({
        type: 'blockquote',
        text: conteudoCitacao.join('\n').trim(),
      });
      continue;
    }

    // 4. Tabela Markdown (| Col 1 | Col 2 | ...)
    if (linhaTrim.startsWith('|') && linhaTrim.endsWith('|') && i + 1 < linhas.length) {
      const proximaLinha = linhas[i + 1].trim();
      if (proximaLinha.startsWith('|') && proximaLinha.includes('---')) {
        const parseLinhaTabela = (l) =>
          l
            .replace(/^\|/, '')
            .replace(/\|$/, '')
            .split('|')
            .map((celula) => celula.trim());

        const headers = parseLinhaTabela(linhaTrim);
        i += 2; // pula o cabeçalho e a linha separadora

        const rows = [];
        while (i < linhas.length && linhas[i].trim().startsWith('|') && linhas[i].trim().endsWith('|')) {
          rows.push(parseLinhaTabela(linhas[i].trim()));
          i++;
        }

        blocos.push({
          type: 'table',
          headers,
          rows,
        });
        continue;
      }
    }

    // 5. Lista com marcadores (- ou *) ou numerada (1.)
    const ehItemNaoOrdenado = /^[-*]\s+(.+)$/.test(linhaTrim);
    const ehItemOrdenado = /^\d+\.\s+(.+)$/.test(linhaTrim);
    if (ehItemNaoOrdenado || ehItemOrdenado) {
      const items = [];
      const ordered = ehItemOrdenado;

      while (i < linhas.length) {
        const lTrim = linhas[i].trim();
        const matchItem = ordered ? lTrim.match(/^\d+\.\s+(.+)$/) : lTrim.match(/^[-*]\s+(.+)$/);
        if (matchItem) {
          items.push(matchItem[1].trim());
          i++;
        } else if (lTrim && !lTrim.startsWith('#') && !lTrim.startsWith('|') && items.length > 0) {
          // Continuação do item anterior
          items[items.length - 1] += ' ' + lTrim;
          i++;
        } else {
          break;
        }
      }

      blocos.push({
        type: 'list',
        ordered,
        items,
      });
      continue;
    }

    // 6. Parágrafo comum
    const paragrafoLinhas = [linhaTrim];
    i++;
    while (i < linhas.length) {
      const prox = linhas[i].trim();
      if (!prox || prox.startsWith('#') || prox.startsWith('>') || (prox.startsWith('|') && prox.endsWith('|')) || /^[-*]\s+/.test(prox) || /^\d+\.\s+/.test(prox)) {
        break;
      }
      paragrafoLinhas.push(prox);
      i++;
    }

    blocos.push({
      type: 'paragraph',
      text: paragrafoLinhas.join(' '),
    });
  }

  return blocos;
}
