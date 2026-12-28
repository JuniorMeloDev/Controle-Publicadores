import { isCalendarDate } from '../meeting-calendar.js';
import { formatDateBR } from '../date-format.js';
import { meses } from './planejamento.js';

const nomesMeses = new RegExp('\\b(' + meses.join('|') + ')(?: (?:de )?(20\\d{2}))?\\b', 'g');
const iso = data => data.toISOString().slice(0, 10);
const dataUTC = (ano, mes, dia) => iso(new Date(Date.UTC(ano, mes, dia)));
const rotulo = p => formatDateBR(p.inicio) + ' a ' + formatDateBR(p.fim);
const numeroBR = n => n.toLocaleString('pt-BR', { maximumFractionDigits: 1 });

function periodosCalendario(t, hoje, anterior) {
  const ano = Number(hoje.slice(0, 4)), mes = Number(hoje.slice(5, 7)) - 1;
  if (anterior?.inicio && /^compar(?:e|ar) com o (?:ano|mes) (?:passado|anterior)$/.test(t)) {
    const deslocar = (valor, fim = false) => {
      const a = Number(valor.slice(0, 4)), m = Number(valor.slice(5, 7)) - 1 - (t.includes('ano') ? 12 : 1);
      const ultimo = new Date(Date.UTC(a, m + 1, 0)).getUTCDate();
      if (fim && valor === dataUTC(a, Number(valor.slice(5, 7)), 0)) return dataUTC(a, m, ultimo);
      return dataUTC(a, m, Math.min(ultimo, Number(valor.slice(8))));
    };
    const passado = { inicio: deslocar(anterior.inicio), fim: deslocar(anterior.fim, true) };
    if (passado.fim < anterior.inicio) return [passado, { inicio: anterior.inicio, fim: anterior.fim }];
  }
  const nomes = [...t.matchAll(nomesMeses)];
  const anos = [...t.matchAll(/\b20\d{2}\b/g)].map(m => Number(m[0]));
  const anual = !nomes.length && !/\bmes(?:es)?\b/.test(t) && (anos.length || /\b(?:ano|anos|anual)\b/.test(t));
  const criar = (a, m) => ({
    inicio: dataUTC(a, m, 1), fim: dataUTC(a, m + (anual ? 12 : 1), 0),
  });
  let lista;
  if (nomes.length >= 2) {
    const primeiro = meses.indexOf(nomes[0][1]), ultimo = meses.indexOf(nomes.at(-1)[1]);
    const virada = Number(primeiro > ultimo && !nomes[0][2]);
    const referencia = Number(nomes.at(-1)[2]) || Number(nomes[0][2]) + Number(primeiro > ultimo) || ano - Number(ultimo > mes);
    lista = nomes.map((m, i) => criar(Number(m[2]) || referencia - (i === 0 ? virada : 0), meses.indexOf(m[1])));
  } else if (anual && anos.length > 1) {
    lista = anos.map(a => criar(a, 0));
  } else if (nomes.length && anos.length === 2) {
    lista = anos.map(a => criar(a, meses.indexOf(nomes[0][1])));
  } else if (/\b(?:mes a mes|mensal|por mes)\b/.test(t) && !nomes.length && !/\bultimos\b/.test(t)) {
    const referencia = anos[0] || ano - Number(/\bano (?:passado|anterior)\b/.test(t));
    lista = Array.from({ length: referencia === ano ? mes + 1 : 12 }, (_, i) => criar(referencia, i));
  } else {
    const quantia = /\bultimos (\d+|dois|tres|quatro|seis|doze) (?:meses|anos)\b/.exec(t)?.[1];
    const n = quantia ? Number(quantia) || ({ dois: 2, tres: 3, quatro: 4, seis: 6, doze: 12 })[quantia] : 2;
    if (!n || n > 12) return [];
    const alvo = anual ? criar(anos[0] || ano, 0) : nomes.length
      ? criar(anos[0] || ano - Number(meses.indexOf(nomes[0][1]) > mes), meses.indexOf(nomes[0][1])) : criar(ano, mes);
    if (anterior?.inicio && /\bcompar(?:e|ar) com\b/.test(t) && (nomes.length || anos.length)) {
      lista = [{ inicio: anterior.inicio, fim: anterior.fim }, alvo];
    } else if (/\bretrasado\b/.test(t)) {
      lista = [2, 1].map(i => anual ? criar(ano - i, 0) : criar(ano, mes - i));
    } else {
      lista = Array.from({ length: n }, (_, i) => criar(Number(alvo.inicio.slice(0, 4)),
        Number(alvo.inicio.slice(5, 7)) - 1 - (n - i - 1) * (anual ? 12 : 1)));
    }
  }
  lista.sort((a, b) => a.inicio.localeCompare(b.inicio));
  if (lista.length > 12 || lista.some((p, i) => p.inicio > hoje || (i && lista[i - 1].fim >= p.inicio))) return [];
  // Compare o período em curso com a mesma parte dos anteriores, incluindo fevereiro.
  if (lista.at(-1).fim > hoje || (lista.at(-1).fim === hoje && hoje.slice(8) !== dataUTC(ano, mes + 1, 0).slice(8))) {
    for (const p of lista) {
      const a = Number(p.inicio.slice(0, 4)), m = anual ? mes : Number(p.inicio.slice(5, 7)) - 1;
      const corte = dataUTC(a, m, Math.min(Number(hoje.slice(8)), new Date(Date.UTC(a, m + 1, 0)).getUTCDate()));
      if (corte < p.fim) p.fim = corte;
    }
  }
  return lista;
}

function chaveGrupo(nome) {
  return nome.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ')
    .replace(/^grupo\s+/, '').replace(/^0+(?=\d+$)/, '');
}

const inicioDePeriodo = new RegExp(
  '\\b(?:(?:em|de|no|na|nos|nas|durante|entre|desde) )?(?:[dn]?es[st]e |ultimos? |proximos? )?' +
  '(?:mes(?:es)?|anos?|20\\d{2}|\\d+\\/|\\w+ (?:dias|meses|anos)|' + meses.join('|') + ')\\b'
);

function gruposDoPedido(t) {
  const trecho = t.replace(/^.*?\bgrupos?\b/, '')
    .split(inicioDePeriodo)[0]
    .replace(/\b(?:que |ficaram |estao )?(?:sem conclusao|pendentes|em andamento|faltaram|nao foram trabalhados)\b.*$/, '')
    .replace(/(?:\b(?:por favor|por|e|com|no|na|nos|nas|de|em)|[,.:])\s*$/, '').trim();
  if (!trecho || /^(?:da congregacao|de campo|ativos|em geral)$/.test(trecho)) return [];
  return trecho.split(/\s+(?:e|com|versus|vs)\s+(?:(?:o|do) )?|,\s*/).map(chaveGrupo).filter(Boolean);
}

export async function resolverGrupos(db, nomes) {
  const { rows } = await db.query('SELECT id, nome_grupo FROM grupos ORDER BY nome_grupo, id');
  const grupos = [];
  for (const nome of nomes) {
    const encontrados = rows.filter(g => chaveGrupo(g.nome_grupo) === chaveGrupo(String(nome)));
    if (encontrados.length !== 1) {
      const mensagem = encontrados.length ? 'Encontrei mais de um grupo com esse nome.' : 'Não encontrei esse grupo no cadastro.';
      return { erro: mensagem + ' Peça “Cobertura dos territórios por grupo” para conferir os nomes.' };
    }
    grupos.push({ id: encontrados[0].id, nome: encontrados[0].nome_grupo.replace(/[|\r\n*_[\]<>]/g, ' ').trim() });
  }
  return { grupos };
}

export function pedidoDeComparacao(t, hoje, anterior, tempo, padrao) {
  if (anterior?.porGrupo && /^(?:e |agora )(?:os |as )?(?:do|da|de) (?!grupo\b)/.test(t) && !tempo) {
    t = t.replace(/^(?:e |agora )(?:os |as )?(?:do|da|de) /, 'e do grupo ');
  }
  const grupos = /\bgrupos?\b/.test(t);
  const comparacao = /\b(?:compare|comparar|comparacao|comparativo|versus|vs|evolucao|mes a mes|ano a ano|por mes|por ano|mensal|anual)\b/.test(t);
  const calendario = /\b(?:20\d{2}|mes(?:es)?|anos?|mensal|anual)\b/.test(t) || [...t.matchAll(nomesMeses)].length > 0;
  const contextual = anterior?.modo === 'evolucao' && /^(?:e |agora |por |mostre |compare |quais |so |liste |como )/.test(t);
  const filtro = /\b(?:sem conclusao|faltam|faltaram|nao foram trabalhados)\b/.test(t) ? 'faltam'
    : /\b(?:em andamento|pendentes)\b/.test(t) ? 'abertos' : null;
  const manterGrupo = contextual && anterior.grupos?.length === 1 && !/\b(?:geral|congregacao)\b/.test(t);
  if (!/\b(?:cobertura|territorios?)\b/.test(t) && /\b(?:publicadores?|partes?|horas?|privilegios?|relatorios?|visitas?|estudos?|reunioes|limpeza)\b/.test(t)) return null;
  if (!grupos && !(comparacao && calendario) && !(contextual && calendario) && !(manterGrupo && (filtro || /cobertura/.test(t)))) return null;
  if (/\bterritorios? (?:numero )?\d{1,3}\b/.test(t) || (anterior?.numero && !/territorios|cobertura/.test(t))) return null;
  const porGrupo = grupos || (contextual && anterior.porGrupo && !/\b(?:geral|congregacao)\b/.test(t));
  const selecao = grupos ? gruposDoPedido(t) : porGrupo ? anterior.grupos : [];
  const periodosExplicitos = /\b(?:mes a mes|ano a ano|por mes|por ano|mensal|anual|ultimos|versus|vs)\b/.test(t)
    || [...t.matchAll(nomesMeses)].length > 1 || (t.match(/\b20\d{2}\b/g) || []).length > 1
    || /\b(?:mes|ano) (?:passado|anterior)\b/.test(t) && /\b(?:[dn]?es[st]e|atual)\b/.test(t);
  let periodos;
  if (comparacao && calendario && (!grupos || periodosExplicitos)) {
    periodos = periodosCalendario(t, hoje, anterior);
  } else if (!tempo && anterior?.periodos && !filtro && !(grupos && selecao.length && /territorios/.test(t))) {
    periodos = anterior.periodos;
  } else {
    const p = tempo || (anterior?.inicio ? anterior : padrao);
    periodos = [{ inicio: p.inicio, fim: p.fim > hoje ? hoje : p.fim }];
  }
  return { acao: 'metricas-campo', modo: 'evolucao', periodos, porGrupo: Boolean(porGrupo),
    grupos: selecao, ...(filtro && selecao.length === 1 && { filtro }),
    inicio: periodos.at(-1)?.inicio, fim: periodos.at(-1)?.fim };
}

const taxa = item => item.cobertos * 100 / item.ativos;
function variacao(item, anterior) {
  if (!anterior || !item.ativos) return '—';
  const delta = Math.round((taxa(item) - taxa(anterior)) * 10) / 10;
  return (delta > 0 ? '+' : '') + numeroBR(delta) + ' p.p.';
}

export async function compararCobertura(db, pedido, hoje, selecionados = []) {
  const { acao, periodos, porGrupo } = pedido;
  if (!periodos.length || periodos.length > 12 || periodos.some(p =>
    !isCalendarDate(p.inicio) || !isCalendarDate(p.fim) || p.inicio > p.fim || p.fim > hoje)) {
    return { texto: 'Escolha até 12 períodos distintos até hoje. Você pode pedir “Compare a cobertura dos territórios de março e abril de 2025”.' };
  }
  // Um único retrato dos mapas atuais para todos os períodos. Só o histórico
  // de conclusões comprova cobertura, inclusive quando foi importado.
  const { rows } = await db.query(`
    WITH periodos AS (
      SELECT * FROM unnest($1::date[], $2::date[]) WITH ORDINALITY AS p(inicio, fim, ordem)
    ), cobertura AS (
      SELECT p.ordem, t.id, t.mapa_grupo_id, count(d.id) AS vezes
      FROM periodos p CROSS JOIN campo_territorios t
      LEFT JOIN campo_designacoes d ON d.territorio_id = t.id AND d.data_conclusao BETWEEN p.inicio AND p.fim
      WHERE t.ativo GROUP BY p.ordem, t.id, t.mapa_grupo_id
    )
    SELECT c.ordem::int AS indice, CASE WHEN $3 THEN c.mapa_grupo_id END AS grupo,
      CASE WHEN $3 THEN g.nome_grupo END AS nome, count(*)::int AS ativos,
      count(*) FILTER (WHERE c.vezes > 0)::int AS cobertos, sum(c.vezes)::int AS total
    FROM cobertura c LEFT JOIN grupos g ON g.id = c.mapa_grupo_id
    GROUP BY 1, 2, 3 ORDER BY 2 NULLS LAST, 1`, [periodos.map(p => p.inicio), periodos.map(p => p.fim), porGrupo]);
  if (!rows.length) return { acao, texto: 'Não há territórios ativos cadastrados.' };
  const linhas = [];
  const anteriores = new Map();
  for (const item of rows) {
    const nome = item.nome?.replace(/[|\r\n*_[\]<>]/g, ' ').trim() || 'Sem grupo';
    if (selecionados.length && !selecionados.some(g => g.id === item.grupo)) continue;
    const p = periodos[item.indice - 1];
    const valores = [...(porGrupo ? [nome] : []), ...(periodos.length > 1 ? [rotulo(p)] : []),
      item.cobertos + '/' + item.ativos, numeroBR(taxa(item)) + '%', item.total,
      ...(periodos.length > 1 ? [variacao(item, anteriores.get(item.grupo))] : [])];
    linhas.push('| ' + valores.join(' | ') + ' |');
    anteriores.set(item.grupo, item);
  }
  const faltam = selecionados.filter(g => !anteriores.has(g.id));
  if (faltam.length) return { acao, texto: 'Sem territórios ativos vinculados a ' + faltam.map(g => g.nome).join(', ') + '.' };
  const colunas = [...(porGrupo ? ['Grupo'] : []), ...(periodos.length > 1 ? ['Período'] : []),
    'Cobertos/ativos', 'Cobertura', 'Conclusões', ...(periodos.length > 1 ? ['Variação'] : [])];
  const titulo = porGrupo ? 'Cobertura dos territórios por grupo' : 'Evolução da cobertura dos territórios';
  const tamanho = pedido.formatos?.length ? linhas.length : Math.floor(20 / periodos.length) * periodos.length;
  const inicio = (pedido.pagina || 0) * tamanho;
  const mais = inicio + tamanho < linhas.length;
  return { acao, mais, texto: ['### ' + titulo, ...(periodos.length === 1 ? [rotulo(periodos[0])] : []),
    ['| ' + colunas.join(' | ') + ' |', '| ' + colunas.map(() => '---').join(' | ') + ' |', ...linhas.slice(inicio, inicio + tamanho)].join('\n'),
    ...(mais ? ['Peça “Ver mais” para continuar a lista de grupos.'] : []),
    'Cada território ativo hoje conta uma vez por período. As conclusões incluem repetições.' +
      (periodos.length > 1 ? ' A variação está em pontos percentuais em relação à linha anterior do mesmo conjunto de territórios.' : '') +
      (porGrupo ? ' A divisão usa os vínculos atuais dos mapas e não identifica quem realizou o trabalho.' : ''),
  ].join('\n\n') };
}
