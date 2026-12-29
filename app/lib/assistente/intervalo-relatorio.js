import { addCalendarDays, calendarWeekStart } from '../meeting-calendar.js';
import { meses } from './planejamento.js';

export const nomeMes = new RegExp('\\b(' + meses.join('|') + ')(?: (?:de )?(20\\d{2}))?\\b', 'g');
export const data = (ano, mes, dia = 1) => new Date(Date.UTC(ano, mes, dia)).toISOString().slice(0, 10);

export function intervaloRelatorio(t, hoje, anterior, mesesPadrao = 6) {
  const ano = Number(hoje.slice(0, 4)), mes = Number(hoje.slice(5, 7)) - 1;
  const datas = [...t.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/g)]
    .map(([, d, m, a]) => a + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0'));
  if (datas.length) return datas.length > 2 ? null : { inicio: datas[0], fim: /\b(?:desde|ate hoje)\b/.test(t) ? hoje : datas.at(-1) };
  if (/\b(?:semana passada|ultima semana|[dn]?es[st]a semana|semana atual)\b/.test(t) && !/(?:meio|fim|final) d[ae] semana passada/.test(t)) {
    const passada = /semana passada|ultima semana/.test(t);
    const inicio = addCalendarDays(calendarWeekStart(hoje), passada ? -7 : 0);
    return { inicio, fim: passada ? addCalendarDays(inicio, 6) : hoje };
  }
  if (/\d\/\d|20\d\d-\d|proximo mes|ano que vem|amanha/.test(t)) return null;
  if (/\b(hoje|ontem)\b/.test(t)) {
    const dia = t.includes('ontem') ? addCalendarDays(hoje, -1) : hoje;
    return { inicio: dia, fim: dia };
  }
  const ultimos = /\bultimos (\d+|dois|tres|quatro|seis|doze) (dias|meses|anos)\b/.exec(t);
  if (ultimos) {
    const n = Number(ultimos[1]) || ({ dois: 2, tres: 3, quatro: 4, seis: 6, doze: 12 })[ultimos[1]];
    if (!n || n > 1096) return null;
    if (ultimos[2] === 'dias') return { inicio: addCalendarDays(hoje, 1 - n), fim: hoje };
    if (ultimos[2] === 'anos') return { inicio: data(ano - n + 1, 0), fim: hoje, anual: true };
    return { inicio: data(ano, mes - n + 1), fim: hoje };
  }
  const nomes = [...t.matchAll(nomeMes)];
  const anos = [...t.matchAll(/\b20\d{2}\b/g)].map(m => Number(m[0]));
  const comparar = /\b(?:compare|comparar|comparativo|comparacao|versus|vs|x)\b/.test(t) && !/meio|fim de semana|zoom|presencial/.test(t);
  const faixa = /\b(?:a|ate)\b/.test(t.slice(nomes[0]?.index ?? t.search(/20\d\d/)));
  if (nomes.length) {
    const primeiro = meses.indexOf(nomes[0][1]), ultimo = meses.indexOf(nomes.at(-1)[1]);
    // Um mês citado sem ano pode estar dentro do relatório anterior.
    if (nomes.length === 1 && !anos.length && anterior?.fim) {
      const candidatos = [];
      for (let a = Number(anterior.inicio.slice(0, 4)); a <= Number(anterior.fim.slice(0, 4)); a++) {
        const inicio = data(a, primeiro), fim = data(a, primeiro + 1, 0);
        if (inicio <= anterior.fim && fim >= anterior.inicio &&
            (!anterior.selecionar || anterior.selecionar.some(prefixo => inicio.startsWith(prefixo)))) {
          candidatos.push({ inicio: inicio < anterior.inicio ? anterior.inicio : inicio, fim: fim > anterior.fim ? anterior.fim : fim });
        }
      }
      if (candidatos.length === 1) return candidatos[0];
      if (candidatos.length > 1) return null;
    }
    const virada = Number(primeiro > ultimo);
    const anoFim = Number(nomes.at(-1)[2]) || (Number(nomes[0][2]) + virada) || ano - Number(ultimo > mes);
    let referencia = anoFim;
    const chaves = nomes.length === 1 && anos.length === 2
      ? anos.map(a => data(a, primeiro))
      : nomes.reverse().map((m, i) => {
        const indice = meses.indexOf(m[1]);
        if (i && indice > meses.indexOf(nomes[i - 1][1])) referencia--;
        referencia = Number(m[2]) || referencia;
        return data(referencia, indice);
      });
    chaves.sort();
    const inicio = chaves[0], final = chaves.at(-1);
    return { inicio, fim: data(Number(final.slice(0, 4)), Number(final.slice(5, 7)), 0),
      ...(!faixa && chaves.length > 1 && { selecionar: chaves.map(d => d.slice(0, 7)) }) };
  }
  if (anos.length || /\bano\b/.test(t)) {
    const passado = /\bano (?:passado|anterior)\b/.test(t);
    const atual = /\b(?:[dn]?es[st]e ano|ano atual)\b/.test(t);
    const inicio = anos.length ? Math.min(...anos) : ano - Number(passado || comparar);
    const final = anos.length ? Math.max(...anos) : ano - Number(passado && !atual && !comparar);
    return { inicio: data(inicio, 0), fim: data(final, 12, 0), anual: final !== inicio && !/mensal|mes a mes|por mes/.test(t),
      ...(!faixa && anos.length > 1 && { selecionar: anos.map(String) }) };
  }
  if (/\b(?:mes (?:passado|anterior|atual)|[dn]?es[st]e mes|ultimo mes|do mes$)\b/.test(t)) {
    const passado = /passado|anterior|ultimo mes/.test(t);
    const atual = /[dn]?es[st]e mes|mes atual/.test(t);
    return { inicio: data(ano, mes - Number(passado || comparar)), fim: passado && !comparar && !atual ? data(ano, mes, 0) : hoje };
  }
  if (/\b(?:ultimos|trimestre|semestre|semana passada)\b/.test(t)) return null;
  if (anterior) return { inicio: anterior.inicio, fim: anterior.fim, anual: anterior.anual, selecionar: anterior.selecionar, limite: anterior.limite };
  return mesesPadrao ? { inicio: data(ano, mes - mesesPadrao + 1), fim: hoje } : null;
}
