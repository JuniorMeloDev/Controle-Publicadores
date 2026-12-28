import { addCalendarDays, calendarWeekStart, isCalendarDate } from '../meeting-calendar.js';
import { meetingVisitors } from '../meeting-visitors.js';
import { ABSENCE_ELIGIBLE_GROUP_SQL } from '../attendance-report.js';
import { formatDateBR } from '../date-format.js';
import { meses } from './planejamento.js';
import { ultimaConsulta } from './politica.js';
import { formatosRelatorio } from './formato-relatorio.js';
import { colunasAssistencia } from './grafico-assistencia.js';
import { campoDoTipoDeCadastro, nomeDoTipoDeCadastro, tiposParaConsultaDeCadastro } from './regras-vida-ministerio.js';

const meio = 'Meio de Semana';
const fim = 'Fim de Semana';
const nomeMes = new RegExp('\\b(' + meses.join('|') + ')(?: (?:de )?(20\\d{2}))?\\b', 'g');
const data = (ano, mes, dia = 1) => new Date(Date.UTC(ano, mes, dia)).toISOString().slice(0, 10);
const numero = n => n.toLocaleString('pt-BR', { maximumFractionDigits: 1, useGrouping: false });
const erro = { acao: 'assistencia', erro: true };

function intervalo(t, hoje, anterior) {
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
  return { inicio: data(ano, mes - 5), fim: hoje };
}

const fimDoNome = new RegExp('\\s+(?:(?:em|no|na|nos|nas|durante|entre|desde|ate|para|por|de|do|da) )?(?:' +
  'reuni(?:ao|oes)|meio|fim|final|zoom|presencial|pdf|excel|nesse|neste|nessa|nesta|esse|este|mes|ano|semana|periodo|ultim[oa]s?|hoje|ontem|(?=\\d)|' +
  meses.join('|') + ')\\b');

function pessoaNaPergunta(t, anterior) {
  const frase = t.replace(/^.*?,\s*(?=(?:em )?quant|qual |o |a )/, '')
    .replace(/^(?:n[ea]ss[ea]|nest[ea]|no mesmo) (?:periodo|intervalo|mes|ano)[, ]+/, '');
  const sujeito = /^(.+?) (?:nao )?(?:esteve presente|estava presente|se fez presente|compareceu|participou|faltou|foi (?:a|as|na|nas)|teve|tem|registrou)\b/;
  const direto = frase.replace(/^.*?\bquantas (?:vezes|reunioes|presencas|faltas) /, '')
    .replace(/^(?:e )?(?:quando|(?:em )?(?:qua(?:l|is)|que) (?:dias?|datas?|reuni(?:ao|oes)))(?: em que| que)? /, '');
  const deQuem = /\b(?:assistencias?|assitencias?|presencas?|frequencia|faltas?|participacao)(?: individual)?(?: (?:nas|das) reunioes)? (?:de|do|da|para) (.+)$/;
  const citado = deQuem.exec(frase)?.[1] || sujeito.exec(direto)?.[1] ||
    /\b(?:publicador[a]?|irmao|irma) (.+)$/.exec(frase)?.[1] ||
    (anterior && /^(?:e |so |apenas )(?:do |da |de )?(.+)$/.exec(frase)?.[1]) ||
    (anterior?.pedirNome && frase);
  if (!citado) return null;
  const nome = citado.replace(/^(?:[oa] |publicadora? |irmao |irma )+/, '').split(/[,?!]/)[0].trim();
  if (/^(?:publicadora?|irmao|irma|individual|relatorios?|dados|cadastro|horario|datas?|dias?|telefone|endereco|quais|quando|que|nao)\b/.test(nome)) return null;
  if (/\b(?:limpeza|rodizio|partes|horas|escalas?|regras?|substitutos?|agenda|distribuicao)\b/.test(nome)) return null;
  if (/^(?:reuni(?:ao|oes)|congregacao|todos|todas|grupo|visitantes|publicadores|pessoas|meio|fim|final|campo|privilegios|designacoes|territorios|vida e ministerio|compare|mostre|gere|qual|quem|quant[oa]s?|em|no|na|nos|nas|por|para|com|as|os|geral|grafico|relatorio|presencas?|assistencia|faltas?)\b/.test(nome)) return null;
  const pessoa = (' ' + nome).split(fimDoNome)[0].trim();
  if (/^(?:ele|ela|dele|dela)$/.test(pessoa)) return anterior?.pessoa || null;
  return /^[\p{L}][\p{L} '-]{0,119}$/u.test(pessoa) ? pessoa : null;
}

function comparacaoDePublicadores(t, anterior) {
  if (/\bfalta(?:m)? (?:responder|confirmar|entregar|enviar|fazer|concluir)\b/.test(t)) return null;
  const todos = /\b(?:todos (?:os )?publicadores|cada publicador|por publicador|publicador por publicador|todos da congregacao)\b/.test(t);
  const classificacao = /\b(?:quem|quais publicadores|qual publicador|ranking|classificacao|mais assiduos|menos assiduos)\b/.test(t);
  const frequencia = /\b(?:assistencias?|presencas?|presentes?|frequencia|faltas?|faltou|faltaram|ausencias?|assiduos?|compareceu|compareceram)\b/.test(t);
  const reuniao = /\breuni(?:ao|oes)\b/.test(t);
  const respostaTodos = anterior && /^(?:(?:eu|quero|mostre|gere|o|relatorio|de|para|dos|com|agora|e) )*todos(?: (?:os )?publicadores)?$/.test(t);
  if (!respostaTodos && !(todos && (frequencia || reuniao || anterior)) &&
      !(classificacao && frequencia && (reuniao || anterior || /\b(?:presencas?|faltas?|frequencia|assistencia|assiduos?|mais presente|mais faltou|faltou mais)\b/.test(t)))) return null;
  if (/\b(?:designacoes|territorios|limpeza|partes|privilegios|horas|servico de campo)\b/.test(t)) return null;
  if (respostaTodos && anterior.comparacao) return anterior.comparacao;
  return /\b(?:mais faltas|mais ausencias|falt(?:ou|aram) mais|mais falt(?:ou|aram)|menos presencas|menos assiduos)\b/.test(t)
    ? 'faltas' : 'presencas';
}

export function pedidoDeAssistencia(pergunta, hoje, mensagens = []) {
  const t = pergunta.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ').replace(/[.!?]+$/, '');
  const ultimo = ultimaConsulta(mensagens.at(-1));
  const anterior = ['assistencia', 'assistencia-grupos'].includes(ultimo?.acao) && (!ultimo.erro || ultimo.semPeriodo) ? ultimo : null;
  const grupo = t.replace(/^.*?\b(?:assistencias?|presencas?|frequencia|faltas?|ausencias?|ranking)(?: (?:das|nas) reunioes)? /, '')
    .replace(/^(?:e |agora |so |apenas |somente )+/, '').replace(/^(?:dos|das|de|para) /, '')
    .split(/\s+(?:em|no|na|nos|nas|nesse|neste|desse|deste|durante|entre|do ano|de 20\d\d)\b/)[0];
  const tipos = anterior || /\b(?:assistencias?|presencas?|frequencia|faltas?|ausencias?|reunioes)\b/.test(t)
    ? tiposParaConsultaDeCadastro(grupo) : [];
  const comparacao = comparacaoDePublicadores(t, anterior) || (tipos.length ? 'presencas' : null);
  const pedeDatas = /\b(?:quando|(?:qual|quais|que) (?:a |as )?reuni(?:ao|oes)|liste|mostre|so|apenas)\b/.test(t) ||
    /\b(?:dias?|datas?)\b/.test(t.replace(/\d+ dias\b/g, '')) || /^(?:e )?(?:as )?faltas\b/.test(t);
  const ausencia = /\b(?:faltou|faltas?|ausencias?|ausente|nao (?:foi|compareceu|participou|esteve presente)|sem presenca)\b/.test(t);
  const presenca = /\b(?:presencas?|compareceu|participou|esteve presente)\b/.test(t);
  const datas = pedeDatas && (ausencia || presenca) ? (ausencia ? 'faltas' : 'presencas') : null;
  const pronome = /\b(?:ele|ela|dele|dela)\b/.test(t);
  const pessoa = comparacao ? null : datas && pronome ? anterior?.pessoa : pessoaNaPergunta(t, anterior);
  const assunto = comparacao || (datas && (anterior?.pessoa || pessoa || pronome || /\breuni(?:ao|oes)\b/.test(t))) ||
    /\b(?:assistencias?|assitencias?|asistencias?|assinstencias?)\b/.test(t) ||
    (/\breuni(?:ao|oes)\b/.test(t) && /\b(?:presencas?|presentes?|frequencia|visitantes?|compareceram|participaram|quantos foram|quantas pessoas|compareceu|participou|faltou|faltas?|quantas vezes)\b/.test(t)) ||
    (pessoa && /\b(?:presencas?|frequencia|faltas?|esteve presente|compareceu)\b/.test(t));
  const respostaPeriodo = anterior?.semPeriodo && (t.match(nomeMes) || /\b(?:20\d{2}|mes|ano|ultimos)\b/.test(t));
  if (!assunto && !respostaPeriodo && !(anterior && pessoa) && !(anterior && /^(?:e |compare |comparar |mostre |gere |so |apenas |por |grafico|pdf|excel|em )/.test(t) &&
    (t.match(nomeMes) || /\b(?:mes(?:es)?|anos?|20\d{2}|semana|reuniao|grafico|pdf|excel|zoom|presencial|visitantes|mensal)\b/.test(t)) &&
    !/\b(?:campo|territorios?|designacoes|privilegios|partes|horas|rodizio|limpeza|vida e ministerio)\b/.test(t))) return null;
  if (/^(?:como (?:registrar|lancar|editar|gerar)|o que (?:e|significa))\b|\b(?:assistencia (?:tecnica|medica|social)|edite|registre|lance|apague)\b/.test(t)) return null;
  const referencia = /\b(?:nesse|neste|esse|este|mesmo|desse|deste|naquele) (?:periodo|intervalo)\b/.test(t);
  if (referencia && !anterior?.inicio) return { ...erro, semPeriodo: true, pessoa: pessoa || undefined, datas, comparacao };
  const continuar = comparacao || !assunto || pessoa || referencia || pronome || datas;
  const periodo = intervalo(t, hoje, continuar ? anterior : null);
  const recentes = /\b(?:ultima reuniao|ultimas (\d+) reunioes)\b/.exec(t);
  if (recentes && periodo) {
    periodo.limite = Number(recentes[1] ?? 1);
    if (!periodo.limite || periodo.limite > 100) return erro;
    if (!t.match(nomeMes) && !/\b(?:ano|mes|20\d{2})\b/.test(t)) periodo.inicio = data(Number(hoje.slice(0, 4)) - 2, 0);
  }
  if (!periodo || !isCalendarDate(periodo.inicio) || !isCalendarDate(periodo.fim) ||
      periodo.inicio > hoje || periodo.fim < periodo.inicio || Date.parse(periodo.fim) - Date.parse(periodo.inicio) > 1096 * 86400000) return erro;
  if (periodo.fim > hoje) periodo.fim = hoje;
  const semana = /\bmeio (?:da |de )?semana|meio e fim/.test(t);
  const final = /\b(?:fim|final) (?:da |de )?semana/.test(t);
  const tipo = semana && final ? null : semana ? meio : final ? fim : continuar ? anterior?.tipo ?? null : null;
  const detalhe = Boolean(periodo.limite) || /por reuniao|cada reuniao|detalhad|por data/.test(t) ||
    Boolean(!assunto && anterior.detalhe && /^(?:em )?(?:pdf|excel|xlsx)$/.test(t));
  const formatos = formatosRelatorio(t);
  const ordem = comparacao || (!assunto && !pessoa && anterior?.comparacao);
  if (ordem) {
    const filtro = tipos.length ? tipos : /\b(?:todos|todas|cada publicador|congregacao)\b/.test(t) ? null : anterior?.tipos;
    return { acao: filtro?.length ? 'assistencia-grupos' : 'assistencia', ...periodo, tipo,
      ...(filtro?.length && { tipos: filtro }), comparacao: ordem, formatos: formatos.length ? formatos : ['pdf', 'xlsx'] };
  }
  const individual = pessoa || (continuar && !/\b(?:geral|todos|congregacao)\b/.test(t) && anterior?.pessoa);
  const filtroDatas = datas || (anterior?.datas && (anterior.pedirNome || anterior.semPeriodo || !assunto && !detalhe) ? anterior.datas : null);
  const pedirNome = !individual && (filtroDatas === 'faltas' || /\b(?:individual|publicadora?|ele|ela|dele|dela|esteve presente|compareceu|faltou)\b/.test(t));
  return { acao: 'assistencia', ...periodo, tipo, detalhe, ...(individual && { pessoa: individual }),
    ...(filtroDatas && (individual || pedirNome) && { datas: filtroDatas }),
    ...(pedirNome && { pedirNome }), formatos: formatos.length ? formatos : ['pdf', 'xlsx'] };
}

function resumo(itens) {
  const soma = chave => itens.reduce((total, item) => total + item[chave], 0);
  const total = soma('total');
  return { n: itens.length, total, media: itens.length ? total / itens.length : null,
    presencial: soma('presencial'), zoom: soma('zoom'), visitantes: soma('visitantes') };
}

function tabela(titulo, grupos) {
  const linhas = ['| ' + titulo + ' | ' + colunasAssistencia.join(' | ') + ' |',
    '| --- | --- | --- | --- | --- | --- | --- |'];
  for (const [nome, r] of grupos) {
    linhas.push('| ' + nome + ' | ' + (r.n ? [r.n, r.presencial, r.zoom, r.visitantes, r.total, numero(r.media)].join(' | ') : '0 | — | — | — | — | —') + ' |');
  }
  return linhas.join('\n');
}

function frequenciaIndividual(nome, registros, periodo, pedido) {
  const reunioes = registros.filter(r => r.presencial + r.zoom > 0);
  const partes = ['### Assistência individual · ' + nome + (pedido.tipo ? ' · ' + pedido.tipo : ''), periodo];
  const semDados = registros.length - reunioes.length;
  if (semDados) partes.push('Reuniões sem lançamentos de publicadores, excluídas da contagem: ' + semDados + '.');
  if (!reunioes.length) return [...partes, 'Não há registros suficientes para contar as presenças nesse período.'].join('\n\n');
  if (pedido.datas) {
    const faltas = pedido.datas === 'faltas';
    const selecionadas = reunioes.filter(item => faltas ? !item.modalidade : Boolean(item.modalidade));
    const dia = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'UTC' });
    const titulo = faltas ? 'Reuniões sem presença registrada' : 'Reuniões com presença registrada';
    partes[0] = '### ' + titulo + ' · ' + nome;
    if (!selecionadas.length) {
      partes.push(faltas ? 'Há presença registrada em todas as reuniões com lançamento.' : 'Não há presença registrada nesse período.');
    } else {
      partes.push(['| Data | Dia da semana | Reunião | Presença |', '| --- | --- | --- | --- |',
        ...selecionadas.map(item => '| ' + [formatDateBR(item.data), dia.format(new Date(item.data)),
          item.tipo, item.modalidade || 'Sem registro'].join(' | ') + ' |')].join('\n'));
    }
    return partes.join('\n\n');
  }
  function contar(lista) {
    const presencial = lista.filter(r => r.modalidade === 'Presencial').length;
    const zoom = lista.filter(r => r.modalidade === 'Zoom').length;
    const total = presencial + zoom;
    return { presencial, zoom, total, taxa: numero(100 * total / lista.length) + '%' };
  }
  const r = contar(reunioes);
  partes.push('**' + nome + '** esteve presente em **' + r.total + ' de ' + reunioes.length +
    ' reuniões** (' + r.taxa + '). Presencial: **' + r.presencial + '**. Pelo Zoom: **' + r.zoom + '**.');
  const linhas = ['| Período | Reuniões | Presencial | Zoom | Presenças | Sem presença | Frequência |',
    '| --- | --- | --- | --- | --- | --- | --- |'];
  const grupos = Map.groupBy(reunioes, item => item.data.slice(0, pedido.anual ? 4 : 7));
  if (!pedido.tipo) {
    for (const tipo of [meio, fim]) {
      const lista = reunioes.filter(item => item.tipo === tipo);
      if (lista.length) grupos.set(tipo, lista);
    }
  }
  for (const [chave, lista] of grupos) {
    const { presencial, zoom, total, taxa } = contar(lista);
    linhas.push('| ' + [chave.split('-').reverse().join('/'), lista.length, presencial, zoom, total, lista.length - total, taxa].join(' | ') + ' |');
  }
  partes.push(linhas.join('\n'));
  if (pedido.detalhe) {
    partes.push(['| Data | Reunião | Presença |', '| --- | --- | --- |',
      ...reunioes.map(item => '| ' + formatDateBR(item.data) + ' | ' + item.tipo + ' | ' + (item.modalidade || 'Sem registro') + ' |')].join('\n'));
  }
  return partes.join('\n\n');
}

async function compararPublicadores(db, pedido, hoje) {
  const { inicio, fim, tipo, selecionar, limite, comparacao } = pedido;
  const tipos = pedido.tipos || [];
  const privilegios = tipos.filter(valor => campoDoTipoDeCadastro(valor) === 'privilegios');
  const designacoes = tipos.filter(valor => campoDoTipoDeCadastro(valor) === 'designacoes');
  // Limite antes da validação para manter as mesmas reuniões do relatório individual.
  const { rows } = await db.query(`WITH periodo AS (
    SELECT r.id, r.data FROM reunioes_registro r
    WHERE r.data BETWEEN $1::date AND LEAST($2::date, $3::date) AND NOT COALESCE(r.cancelada, false)
      AND ($4::text IS NULL OR r.tipo = $4)
      AND ($5::text[] IS NULL OR to_char(r.data, 'YYYY-MM-DD') LIKE ANY($5::text[]))
    ORDER BY r.data DESC LIMIT $6
  ), presencas AS (
    SELECT a.publicador_id, a.reuniao_id, MAX(a.modalidade) AS modalidade
    FROM periodo r JOIN assistencia_detalhe a ON a.reuniao_id = r.id
    WHERE a.modalidade IN ('Presencial', 'Zoom')
    GROUP BY a.publicador_id, a.reuniao_id
  )
  SELECT p.nome_completo, p.nome_chamado,
    (SELECT COUNT(DISTINCT reuniao_id)::int FROM presencas) AS reunioes,
    (SELECT COUNT(*)::int FROM periodo) AS previstas,
    COUNT(*) FILTER (WHERE a.modalidade = 'Presencial')::int AS presencial,
    COUNT(*) FILTER (WHERE a.modalidade = 'Zoom')::int AS zoom
  FROM publicadores p LEFT JOIN grupos g ON g.id = p.grupo_id
  LEFT JOIN presencas a ON a.publicador_id = p.id
  WHERE ${ABSENCE_ELIGIBLE_GROUP_SQL}
    AND ($7::text[] IS NULL OR p.privilegios::text[] && $7::text[] OR p.designacoes::text[] && $8::text[])
  GROUP BY p.id, p.nome_completo, p.nome_chamado`,
  [inicio, fim, hoje, tipo, selecionar?.map(chave => chave + '%') ?? null, limite ?? null,
    tipos.length ? privilegios : null, designacoes]);
  const periodo = selecionar ? selecionar.map(chave => chave.split('-').reverse().join('/')).join(', ')
    : formatDateBR(inicio) + ' a ' + formatDateBR(fim);
  const partes = ['### Frequência por publicador' + (tipos.length ? ' · ' + tipos.map(nomeDoTipoDeCadastro).join(', ') : '') + (tipo ? ' · ' + tipo : ''),
    (limite ? 'Últimas ' + limite + ' reuniões · ' : '') + periodo];
  if (!rows.length) return [...partes, 'Não encontrei publicadores elegíveis para a comparação.'].join('\n\n');
  const { reunioes, previstas } = rows[0];
  if (!reunioes) return [...partes, 'Não há reuniões com presenças de publicadores registradas no período.'].join('\n\n');
  const lista = rows.map(r => {
    const nome = (r.nome_completo || r.nome_chamado || 'Sem nome').replace(/[\r\n|*\x60[\]]/g, ' ').trim();
    const total = r.presencial + r.zoom;
    return { nome, total, faltas: reunioes - total, presencial: r.presencial, zoom: r.zoom };
  }).sort((a, b) => (comparacao === 'faltas' ? a.total - b.total : b.total - a.total) || a.nome.localeCompare(b.nome, 'pt-BR'));
  partes.push('Reuniões com lançamento: **' + reunioes + '** · Publicadores: **' + lista.length + '**' +
    (previstas > reunioes ? ' · Reuniões excluídas por falta de lançamento: ' + (previstas - reunioes) : ''));
  for (const [campo, titulo] of [['faltas', 'Mais faltas'], ['total', 'Mais presenças']]) {
    const maximo = Math.max(...lista.map(item => item[campo]));
    const lideres = lista.filter(item => item[campo] === maximo);
    if (!maximo) partes.push(campo === 'faltas' ? 'Nenhuma falta registrada.' : 'Nenhuma presença registrada.');
    else partes.push('**' + titulo + ' (' + maximo + ')** · ' +
      (lideres.length > 5 ? lideres.length + ' publicadores empatados' : lideres.map(item => item.nome).join(', ')));
  }
  partes.push(['| Publicador | Presencial | Zoom | Presenças | Faltas | Frequência |', '| --- | --- | --- | --- | --- | --- |',
    ...lista.map(r => '| ' + [r.nome, r.presencial, r.zoom, r.total, r.faltas, numero(100 * r.total / reunioes) + '%'].join(' | ') + ' |')].join('\n'));
  partes.push('Cada reunião com lançamento e sem presença registrada para a pessoa conta como falta. A comparação usa o cadastro atual, exclui os grupos Inativos e Removidos e não ajusta o período pela data de entrada na congregação.');
  return partes.join('\n\n');
}

export async function relatorioDeAssistencia(db, pedido, hoje, publicador) {
  if (pedido.semPeriodo) return 'A qual período você se refere? Informe o mês, o ano ou as datas de início e fim.';
  if (pedido.erro) return 'Informe um período válido de até três anos, iniciado até hoje. Exemplo: assistência de 01/03/2026 a 30/06/2026.';
  if (pedido.comparacao) return compararPublicadores(db, pedido, hoje);
  if (pedido.pessoa && !publicador) return 'Informe o nome e o sobrenome do publicador.';
  const { inicio, fim: ate, tipo, selecionar, anual, detalhe } = pedido;
  // A leitura por chave também funciona antes da migração dos visitantes por modalidade.
  const { rows } = await db.query(`SELECT to_char(r.data, 'YYYY-MM-DD') AS data, r.tipo,
    to_jsonb(r)->>'visitantes' AS visitantes, to_jsonb(r)->>'visitantes_presencial' AS visitantes_presencial,
    to_jsonb(r)->>'visitantes_zoom' AS visitantes_zoom,
    MAX(a.modalidade) FILTER (WHERE a.publicador_id = $5 AND a.modalidade IN ('Presencial', 'Zoom')) AS modalidade,
    COUNT(*) FILTER (WHERE a.modalidade = 'Presencial')::int AS presencial,
    COUNT(*) FILTER (WHERE a.modalidade = 'Zoom')::int AS zoom
    FROM reunioes_registro r LEFT JOIN assistencia_detalhe a ON a.reuniao_id = r.id
    WHERE r.data BETWEEN $1::date AND LEAST($2::date, $3::date) AND NOT COALESCE(r.cancelada, false)
      AND ($4::text IS NULL OR r.tipo = $4)
    GROUP BY r.id, r.data, r.tipo ORDER BY r.data`, [inicio, ate, hoje, tipo, publicador?.id ?? null]);
  const selecionada = dia => !selecionar || selecionar.some(prefixo => dia.startsWith(prefixo));
  const registros = rows.filter(r => selecionada(r.data)).slice(pedido.limite ? -pedido.limite : 0).map(r => {
    const visitas = meetingVisitors(r);
    return { ...r, ...visitas, total: r.presencial + r.zoom + visitas.visitantes };
  });
  const de = pedido.limite && registros.length ? registros[0].data : inicio;
  const periodo = (selecionar ? 'Períodos selecionados entre ' : 'Entre ') + formatDateBR(de) + ' e ' + formatDateBR(ate);
  if (publicador) return frequenciaIndividual(publicador.nome, registros, periodo, pedido);
  const itens = registros.filter(r => r.total > 0);
  const geral = resumo(itens);
  const partes = ['### Assistência das reuniões' + (tipo ? ' · ' + tipo : ''), periodo];
  const vazias = registros.length - itens.length;
  if (vazias) partes.push('Reuniões sem presenças lançadas, excluídas das médias: **' + vazias + '**.');
  if (!itens.length) return [...partes, 'Não encontrei assistência registrada nesse período.'].join('\n\n');
  partes.push('**' + numero(geral.media) + ' pessoas por reunião** · ' + geral.n + ' reuniões · ' + geral.total + ' presenças acumuladas.');
  const grupos = [];
  for (let dia = de.slice(0, 7) + '-01'; dia <= ate; dia = data(Number(dia.slice(0, 4)), Number(dia.slice(5, 7)) + (anual ? 11 : 0))) {
    if (!selecionada(dia)) continue;
    const chave = dia.slice(0, anual ? 4 : 7);
    grupos.push([chave.split('-').reverse().join('/'), resumo(itens.filter(r => r.data.startsWith(chave)))]);
  }
  if (grupos.length > 1) {
    const [a, b] = grupos.slice(-2);
    if (a[1].n && b[1].n) {
      const variacao = 100 * (b[1].media / a[1].media - 1);
      partes.push('Variação da média de ' + a[0] + ' para ' + b[0] + ': **' + (variacao > 0 ? '+' : '') + numero(variacao) + '%**.');
    }
    if (ate !== data(Number(ate.slice(0, 4)), anual ? 12 : Number(ate.slice(5, 7)), 0)) partes.push('O último período é parcial, até ' + formatDateBR(ate) + '.');
    partes.push(tabela(anual ? 'Ano' : 'Mês', grupos));
  }
  if (!tipo) partes.push(tabela('Tipo de reunião', [meio, fim].map(nome => [nome, resumo(itens.filter(r => r.tipo === nome))])));
  const pico = itens.reduce((a, b) => b.total > a.total ? b : a);
  const menor = itens.reduce((a, b) => b.total < a.total ? b : a);
  partes.push('Maior assistência: **' + pico.total + '** em ' + formatDateBR(pico.data) +
    '. Menor: **' + menor.total + '** em ' + formatDateBR(menor.data) + '.');
  partes.push('Presencial e Zoom contam publicadores. Os ' + geral.visitantes + ' visitantes (' +
    itens.reduce((n, r) => n + r.visitantes_presencial, 0) + ' presenciais e ' +
    itens.reduce((n, r) => n + r.visitantes_zoom, 0) + ' pelo Zoom) entram uma vez no total.');
  if (detalhe || grupos.length === 1) partes.push(tabela('Data', itens.map(r => [formatDateBR(r.data), resumo([r])])));
  return partes.join('\n\n');
}
