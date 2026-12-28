'use client';

import { useMemo } from 'react';
import { CalendarDays, ExternalLink } from 'lucide-react';
import { linkDeDesignacoes, parsearMarkdown } from '@/app/lib/assistente/markdownParser';
import { graficoAssistencia, coresAssistencia } from '@/app/lib/assistente/grafico-assistencia';

/**
 * Renderiza trechos inline com negrito (**...**), código (`...`), e destaque de valores monetários.
 */
function renderizarTextoInline(texto) {
  if (!texto) return null;

  // 1. Quebra por links markdown [Texto](url)
  const partesLink = texto.split(/(\[[^\]]+\]\([^)]+\))/g);

  return partesLink.map((segmento, sIdx) => {
    const matchLink = segmento.match(/^\[([^\]]+)\]\(([^)]+)\)$/);
    if (matchLink) {
      const rotulo = matchLink[1];
      const href = matchLink[2];
      const interno = linkDeDesignacoes(href);
      if (!interno && !/^https?:\/\//i.test(href)) return <span key={`link-${sIdx}`}>{rotulo}</span>;
      return (
        <a
          key={`link-${sIdx}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className={interno
            ? 'inline-flex items-center gap-2 rounded-lg border border-purple-200 bg-purple-50 px-3 py-2 text-sm font-semibold text-purple-800 hover:underline'
            : 'inline-flex items-center gap-1 font-semibold text-blue-700 underline underline-offset-2'}
        >
          {interno && <CalendarDays aria-hidden="true" className="size-4" />}
          {rotulo}
          <ExternalLink aria-hidden="true" className="size-3.5" />
          <span className="sr-only"> (abre em nova aba)</span>
        </a>
      );
    }

    // 2. Quebra por blocos de negrito **...**
    const partesNegrito = segmento.split(/(\*\*[^*]+\*\*)/g);

    return partesNegrito.map((parte, index) => {
      if (parte.startsWith('**') && parte.endsWith('**')) {
        const conteudo = parte.slice(2, -2);
        return (
          <strong key={`${sIdx}-${index}`} className="font-semibold text-slate-900">
            {conteudo}
          </strong>
        );
      }

      // 3. Quebra código inline `...`
      const partesCodigo = parte.split(/(`[^`]+`)/g);
      return partesCodigo.map((sub, subIdx) => {
        if (sub.startsWith('`') && sub.endsWith('`')) {
          return (
            <code key={`${sIdx}-${index}-${subIdx}`} className="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-xs text-sky-800">
              {sub.slice(1, -1)}
            </code>
          );
        }
        return <span key={`${sIdx}-${index}-${subIdx}`}>{sub}</span>;
      });
    });
  });
}

function GraficoAssistencia({ headers, rows }) {
  const grafico = graficoAssistencia(headers, rows);
  if (!grafico) return null;
  const { dados, maximo, series } = grafico;
  return (
    <figure className="my-3 rounded-xl border border-slate-200 p-3 text-xs">
      <figcaption className="mb-3 font-semibold">Média de pessoas por reunião · {headers[0]}</figcaption>
      <div className="mb-3 flex flex-wrap gap-3">
        {series.map((s, i) => <span key={s} className="flex items-center gap-1"><span className="size-2.5 rounded-sm" style={{ backgroundColor: coresAssistencia[i] }} />{s}</span>)}
      </div>
      <div className="max-h-80 space-y-2 overflow-y-auto pr-1 tabular-nums">
        {dados.map(({ nome, media, valores }, i) => (
          <div key={i} className="grid grid-cols-[6rem_1fr_3rem] items-center gap-2">
            <span>{nome}</span>
            <div className="flex h-3 overflow-hidden rounded bg-slate-400/15">
              {valores.map((valor, j) => <span key={j} style={{ backgroundColor: coresAssistencia[j], width: (100 * valor / maximo) + '%' }}
                title={series[j] + ': ' + valor.toLocaleString('pt-BR', { maximumFractionDigits: 1 })} />)}
            </div>
            <span className="text-right font-semibold">{media}</span>
          </div>
        ))}
      </div>
    </figure>
  );
}

export default function MensagemFormatada({ conteudo, className = '' }) {
  const blocos = useMemo(() => parsearMarkdown(conteudo), [conteudo]);

  if (!blocos.length) {
    return <p className="whitespace-pre-wrap">{conteudo}</p>;
  }

  return (
    <div className={`space-y-3 leading-relaxed ${className}`}>
      {blocos.map((bloco, idx) => {
        switch (bloco.type) {
          case 'heading': {
            const nivel = bloco.level;
            if (nivel <= 2) {
              return (
                <h3 key={idx} className="mt-2 text-base font-bold text-slate-900 tracking-tight">
                  {renderizarTextoInline(bloco.text)}
                </h3>
              );
            }
            return (
              <h4 key={idx} className="mt-1.5 text-sm font-bold text-slate-800">
                {renderizarTextoInline(bloco.text)}
              </h4>
            );
          }

          case 'table':
            return (
              <div key={idx}>
              <GraficoAssistencia headers={bloco.headers} rows={bloco.rows} />
              <div className="my-2.5 overflow-x-auto rounded-xl border border-slate-200 bg-white shadow-xs">
                <table className="min-w-full text-left text-xs">
                  <thead className="border-b border-gray-200 bg-purple-50 font-semibold text-purple-900">
                    <tr>
                      {bloco.headers.map((cabecalho, cIdx) => (
                        <th key={cIdx} className="px-3.5 py-2.5">
                          {renderizarTextoInline(cabecalho)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 text-slate-700">
                    {bloco.rows.map((linha, rIdx) => (
                      <tr key={rIdx} className={rIdx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                        {linha.map((celula, cIdx) => (
                          <td key={cIdx} className="px-3.5 py-2 whitespace-nowrap">
                            {renderizarTextoInline(celula)}
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              </div>
            );

          case 'list': {
            const TagLista = bloco.ordered ? 'ol' : 'ul';
            return (
              <TagLista
                key={idx}
                className={`space-y-1.5 pl-5 ${bloco.ordered ? 'list-decimal' : 'list-disc text-sky-600'}`}
              >
                {bloco.items.map((item, iIdx) => (
                  <li key={iIdx} className="text-slate-800 pl-1">
                    <span className="text-slate-800">{renderizarTextoInline(item)}</span>
                  </li>
                ))}
              </TagLista>
            );
          }

          case 'blockquote':
            return (
              <blockquote
                key={idx}
                className="my-2 rounded-r-xl border-l-4 border-sky-500 bg-sky-50/60 px-3.5 py-2 text-xs italic text-sky-900"
              >
                {renderizarTextoInline(bloco.text)}
              </blockquote>
            );

          case 'paragraph':
          default:
            return (
              <p key={idx} className="text-slate-800">
                {renderizarTextoInline(bloco.text)}
              </p>
            );
        }
      })}
    </div>
  );
}
