import { addCalendarDays, isCalendarDate } from '../meeting-calendar.js';
import { formatDateBR } from '../date-format.js';
import { territoryBlocks } from '../territory-blocks.js';
import { withTerritoryDrawing } from '../territory-map-display.js';
import { ultimaConsulta } from './politica.js';
import { extrairPeriodoMensal, falhaDeInterpretacao } from './planejamento.js';
import { compararCobertura, pedidoDeComparacao, resolverGrupos } from './comparacoes-campo.js';
import { pedidoDePrevisao, preverCobertura, alertasDeCampo } from './previsao-campo.js';
import { chaveDaRegraDeCampo, limitesDePrioridade, lerRegrasSetoriais, setoresComRegras } from './regras-setoriais.js';

const setor = setoresComRegras.find(item => item.id === 'servico_campo');
const tamanhoPagina = 15;
const diasEntre = (a, b) => (Date.parse(b) - Date.parse(a)) / 86400000;
const iso = date => date.toISOString().slice(0, 10);
const numeroBR = valor => valor.toLocaleString('pt-BR', { maximumFractionDigits: 1 });
const periodo = ({ inicio, fim }) => formatDateBR(inicio) + ' a ' + formatDateBR(fim);
const anoDe = data => Number(data.slice(0, 4));

function mesesAtras(hoje, n) {
  const mes = Number(hoje.slice(5, 7)) - 1 - n;
  const dia = Math.min(Number(hoje.slice(8)), new Date(Date.UTC(anoDe(hoje), mes + 1, 0)).getUTCDate());
  return iso(new Date(Date.UTC(anoDe(hoje), mes, dia)));
}

export const inicioDaCobertura = hoje => addCalendarDays(mesesAtras(hoje, 4), 1);

function intervalo(texto, hoje) {
  const datas = [...texto.matchAll(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/g)]
    .map(([, d, m, a]) => a + '-' + m.padStart(2, '0') + '-' + d.padStart(2, '0'));
  if (datas.length) return { inicio: datas[0], fim: datas.at(-1) };
  const ultimos = /\bultimos? (\d+|um|dois|tres|quatro|seis|doze) (dias?|mes(?:es)?|anos?)\b/.exec(texto);
  if (ultimos) {
    const n = Number(ultimos[1]) || ({ um: 1, dois: 2, tres: 3, quatro: 4, seis: 6, doze: 12 })[ultimos[1]];
    if (!n || n > (ultimos[2].startsWith('dia') ? 3650 : ultimos[2].startsWith('mes') ? 120 : 10)) return { inicio: '', fim: '' };
    return { inicio: ultimos[2].startsWith('dia') ? addCalendarDays(hoje, 1 - n)
      : addCalendarDays(mesesAtras(hoje, ultimos[2].startsWith('ano') ? n * 12 : n), 1), fim: hoje };
  }
  const mes = extrairPeriodoMensal(texto, hoje);
  if (mes) {
    if (mes.inicio > hoje && !/\b20\d{2}\b/.test(texto)) return extrairPeriodoMensal(texto, mesesAtras(hoje, 12));
    return mes;
  }
  if (/\bmes (?:passado|anterior)\b/.test(texto)) {
    const fim = addCalendarDays(hoje.slice(0, 8) + '01', -1);
    return { inicio: fim.slice(0, 8) + '01', fim };
  }
  if (/\b(?:[dn]?es[st]e mes|mes atual)\b/.test(texto)) return { inicio: hoje.slice(0, 8) + '01', fim: hoje };
  const ano = /\b20\d{2}\b/.exec(texto)?.[0] || (/\bano (passado|anterior)\b/.test(texto) ? anoDe(hoje) - 1
    : /\b(?:[dn]?es[st]e ano|ano atual)\b/.test(texto) ? anoDe(hoje) : null);
  if (ano) return { inicio: ano + '-01-01', fim: ano + '-12-31' };
  return null;
}

const situacoes = [
  [/\batencao\b/, 'Atenção'], [/\brecentes?\b/, 'Recente'], [/\bprioritari[oa]s?\b/, 'Prioritário'],
  [/\burgentes?\b/, 'Urgente'], [/\bsem historico\b/, 'Sem histórico'], [/\bem andamento\b/, 'Em andamento'],
];

function pedidoDeExplicacao(t, anterior, hoje) {
  if (/\b(?:privilegios?|vida e ministerio|publicadores?|designacoes|limpeza|reunioes?|grupos? \w+)\b/.test(t)) return null;
  const nome = situacoes.find(([padrao]) => padrao.test(t))?.[1];
  const perguntar = /\b(?:significa\w*|quer dizer|explique|explica|entender|por que|porque|o que e|o que sao|como funciona)\b/.test(t);
  const curta = /^(?:e |e o |e a )?["“']?(?:atencao|recente|prioritario|urgente|sem historico|em andamento)["”']?$/.test(t);
  if (!curta && (!perguntar || !(nome || /\b(?:situac(?:ao|oes)|status|classificacao|faixas)\b/.test(t)))) return null;
  const numero = /\bterritorio (\d{1,9})\b/.exec(t)?.[1];
  const explicar = nome || 'todas';
  if (numero) return { acao: 'metricas-campo', modo: 'detalhe', numero: Number(numero), inicio: inicioDaCobertura(hoje), fim: hoje, explicar };
  if (anterior?.acao === 'metricas-campo' && (anterior.modo !== 'evolucao' ||
    (anterior.grupos?.length === 1 && anterior.periodos?.length === 1))) return { ...anterior, explicar, formatos: undefined };
  if (anterior || /\bterritorios?\b/.test(t)) return { acao: 'metricas-campo', modo: 'legenda', inicio: hoje, fim: hoje, explicar };
  return null;
}

export function pedidoDeMetricas(texto, hoje, mensagens) {
  const ultimo = ultimaConsulta(mensagens.at(-1));
  const anterior = ['metricas-campo', 'historico-campo'].includes(ultimo?.acao) ? ultimo : null;
  const t = texto.replace(/[.?!]+$/, '').replace(/\s+/g, ' ');
  const retomada = mensagens.at(-1)?.role === 'assistant' && mensagens.at(-1).content === falhaDeInterpretacao
    ? ultimaConsulta(mensagens.at(-3)) : anterior;
  const explicacao = pedidoDeExplicacao(t, retomada, hoje);
  if (explicacao) return explicacao;
  const previsao = pedidoDePrevisao(t, hoje, anterior, inicioDaCobertura(hoje));
  if (previsao) return previsao;
  const explicito = /\bterritorios?\b/.test(t) || (/\bcobertura\b/.test(t) &&
    /\b(?:campo|grupos?|meses|mes|anos?|20\d{2}|compar\w*|mensal|anual)\b/.test(t));
  if (!explicito && !anterior) return null;
  if (/\b(?:agenda|programacao|designacoes|privilegios|vida e ministerio|escala|dirigentes?|reuniao|cadastre|agende|planeje|monte|saidas? de campo|regras?)\b/.test(t)) return null;
  if (anterior?.acao === 'metricas-campo' && !anterior.explicar && /^(?:ver mais|proxima pagina|mais territorios)$/.test(t)) {
    return { ...anterior, pagina: (anterior.pagina || 0) + 1 };
  }
  const numero = Number(/\bterritorios?\s+(?:(?:n[º°.]|numero)\s*)?(\d{1,9})\b/.exec(t)?.[1]
    || /\bcompar(?:e|ar) (?:os? )?(\d{1,9})\b/.exec(t)?.[1]
    || (anterior && /^(?:e |agora |compare com )?(?:(?:o|do) )?(\d{1,9})$/.exec(t)?.[1]));
  const tempo = intervalo(t, hoje);
  const evolucao = pedidoDeComparacao(t, hoje, anterior, tempo, { inicio: inicioDaCobertura(hoje), fim: hoje });
  if (evolucao) return evolucao;
  const cobertura = /\b(?:cobertura|metricas?|estatisticas?|relatorio|balanco|resumo geral|quantos territorios|percentual|porcentagem)\b/.test(t);
  const acimaDe = /\bmais de (\d{1,5}) dias\b/.exec(t)?.[1];
  const filtro = acimaDe ? 'atraso' : /\bsem historico\b/.test(t) ? 'historico' : /\b(?:parciais|parcialmente)\b/.test(t) ? 'parciais'
    : /\b(?:em andamento|pendentes?|abertos?)\b/.test(t) && !/quadras?/.test(t) ? 'abertos'
    : /\b(?:sem conclusao|nao (?:foram |foram ainda )?(?:trabalhados|concluidos)|faltam|faltando)\b/.test(t) ? 'faltam'
    : /\burgentes?\b/.test(t) ? 'urgentes' : /\b(?:prioridades?|prioritarios?|atencao|esquecidos|ha mais tempo|atrasados?)\b/.test(t) ? 'prioridade'
    : /\b(?:trabalhados|concluidos)\b/.test(t) && !cobertura ? 'concluidos' : null;
  const detalhes = /\b(?:fale|conte|informacoes|detalhes|analise|situacao|resumo|quantas vezes|quantos dias|frequencia|quadras?|quem|responsavel|antes disso|compare|comparar|como (?:esta|foi))\b/.test(t)
    || (/\bhistorico\b/.test(t) && !/\b(?:ultimas?|datas?)\b/.test(t));
  const curto = /^(?:e |agora )?(?:(?:o|do) )?(?:territorio )?\d+$/.test(t);
  if (!explicito && !curto && !/^(?:e |agora |compare |quem |quais |quantas vezes|mostre |so |antes disso|como |qual |ver |quando )/.test(t)) return null;
  if (!explicito && /\b(?:quem|qual|quando)\b/.test(t) && !/\b(?:trabalhou|responsavel|concluiu|territorio|ultima|conclusao|cobertura)\b/.test(t)) return null;
  if (!explicito && !numero && !tempo && !filtro && !cobertura && !/\b(?:trabalhou|concluiu|responsavel|quadras?|antes disso|quantas vezes|ultima conclusao)\b/.test(t)) return null;
  if (anterior?.acao === 'historico-campo' && curto && !detalhes) return null;
  const individual = numero || (!explicito && !cobertura && !filtro && anterior?.numero);
  const comparar = /\bcompar(?:e|ar)\b/.test(t) || (anterior?.modo === 'comparar' && !numero && !explicito && tempo && !filtro && !cobertura);
  const segundo = Number(/\b(?:com|e) (?:o )?(?:territorio )?(\d{1,9})\b/.exec(t)?.[1] || (!numero && anterior?.segundo));
  const base = comparar && anterior?.numero && numero === segundo ? anterior.numero : individual;
  if (explicito && !cobertura && !filtro && !detalhes && !(numero && (curto || tempo))) return null;
  if (!individual && !cobertura && !filtro && !tempo && !comparar) return null;
  const janela = tempo || (anterior?.inicio && (!explicito || numero || comparar || filtro) ? anterior
    : { inicio: inicioDaCobertura(hoje), fim: hoje });
  const modo = comparar ? 'comparar' : individual ? 'detalhe' : filtro && (!cobertura || /quais|liste|mostre|quantos/.test(t)) ? filtro
    : !explicito && !cobertura && anterior?.modo && !['evolucao', 'previsao', 'alertas', 'legenda'].includes(anterior.modo) ? anterior.modo : 'cobertura';
  return { acao: 'metricas-campo', modo, inicio: janela.inicio, fim: janela.fim > hoje ? hoje : janela.fim,
    ...(base && { numero: base }), ...(comparar && segundo && { segundo }),
    ...(modo === 'atraso' && { acimaDe: Number(acimaDe ?? anterior.acimaDe) }),
    ...(/\bantes disso\b/.test(t) && { posicao: (anterior?.posicao || 0) + 1 }) };
}

// A cobertura usa o cadastro ativo atual. Uma conclusão pode vir do histórico importado,
// sem saída associada. Somar também os resultados "concluído" duplicaria o trabalho.
async function lerIndicadores(db, pedido, hoje, grupo) {
  const numeros = pedido.numero ? [pedido.numero, pedido.segundo].filter(Boolean) : null;
  const { rows } = await db.query(`
    WITH historico AS (
      SELECT territorio_id, data_conclusao,
        data_conclusao - lag(data_conclusao) OVER (PARTITION BY territorio_id ORDER BY data_conclusao, id) AS intervalo
      FROM campo_designacoes WHERE data_conclusao <= $3::date
    ), totais AS (
      SELECT territorio_id, max(data_conclusao)::text AS ultima,
        count(*) FILTER (WHERE data_conclusao BETWEEN $1::date AND $2::date)::int AS total,
        count(intervalo) FILTER (WHERE data_conclusao BETWEEN $1::date AND $2::date)::int AS ciclos,
        coalesce(sum(intervalo) FILTER (WHERE data_conclusao BETWEEN $1::date AND $2::date), 0)::int AS dias
      FROM historico GROUP BY territorio_id
    ), resultados AS (
      SELECT territorio_id, count(*) FILTER (WHERE resultado = 'parcial')::int AS parciais,
        count(*) FILTER (WHERE resultado = 'nao_trabalhado')::int AS sem_trabalho
      FROM campo_saida_resultados WHERE data BETWEEN $1::date AND $2::date GROUP BY territorio_id
    ), abertas AS (
      SELECT territorio_id, min(data_designacao)::text AS entrega FROM campo_designacoes
      WHERE data_designacao <= $3::date AND (data_conclusao IS NULL OR data_conclusao > $3::date)
        AND (data_devolucao IS NULL OR data_devolucao > $3::date) AND (data_transferencia IS NULL OR data_transferencia > $3::date) GROUP BY territorio_id
    )
    SELECT t.numero, t.id, t.ativo, h.ultima, coalesce(h.total,0) AS total, coalesce(h.ciclos,0) AS ciclos,
      coalesce(h.dias,0) AS dias, coalesce(r.parciais,0) AS parciais, coalesce(r.sem_trabalho,0) AS sem_trabalho,
      a.entrega, a.entrega IS NOT NULL AS aberto
    FROM campo_territorios t LEFT JOIN totais h ON h.territorio_id = t.id
    LEFT JOIN abertas a ON a.territorio_id = t.id
    LEFT JOIN resultados r ON r.territorio_id = t.id
    WHERE CASE WHEN $4::int[] IS NULL THEN t.ativo ELSE t.numero = ANY($4::int[]) END
    ${grupo ? 'AND t.mapa_grupo_id = $5' : ''}
    ORDER BY t.numero`, [pedido.inicio, pedido.fim, hoje, numeros, ...(grupo ? [grupo.id] : [])]);
  return rows;
}

export function situacaoDoTerritorio(item, hoje, limites) {
  const idade = item.ultima ? diasEntre(item.ultima, hoje) : null;
  const faixa = idade == null ? 'Sem histórico' : idade <= limites[0] ? 'Recente'
    : idade <= limites[1] ? 'Atenção' : idade <= limites[2] ? 'Prioritário' : 'Urgente';
  return { ...item, idade, faixa, estado: item.aberto ? 'Em andamento' : faixa };
}

const media = (dias, ciclos) => ciclos ? numeroBR(dias / ciclos) + ' dias' : 'Sem intervalo registrado';
const dataOuTraco = valor => valor ? formatDateBR(valor) : '—';
const linha = (...valores) => '| ' + valores.join(' | ') + ' |';
const tabela = (colunas, linhas) => [linha(...colunas), linha(...colunas.map(() => '---')), ...linhas].join('\n');

function resumo(itens, pedido) {
  const soma = chave => itens.reduce((n, item) => n + item[chave], 0);
  const cobertos = itens.filter(i => i.total > 0).length;
  const taxa = numeroBR(cobertos * 100 / itens.length);
  return ['### Cobertura dos territórios',
    periodo(pedido) + ' · **' + taxa + '%** de cobertura',
    tabela(['Indicador', 'Total'], [
      linha('Territórios ativos', itens.length), linha('Com conclusão no período', cobertos),
      linha('Sem conclusão no período', itens.length - cobertos), linha('Conclusões, incluindo repetições', soma('total')),
      linha('Resultados parciais', soma('parciais')), linha('Registros de não trabalhado', soma('sem_trabalho')),
      linha('Média entre conclusões', media(soma('dias'), soma('ciclos'))),
      linha('Em andamento hoje', itens.filter(i => i.aberto).length),
      linha('Sem histórico de conclusão até hoje', itens.filter(i => !i.ultima).length),
    ]),
    'Cada território ativo hoje conta uma vez na cobertura. A média usa os intervalos entre conclusões do mesmo território encerrados no período.',
  ].join('\n\n');
}

function explicarSituacao(pedido, [a, b, c], hoje, itens = [], grupo) {
  const definicoes = {
    'Recente': 'A última conclusão foi há no máximo ' + a + ' dias.',
    'Atenção': 'A última conclusão foi há ' + (a + 1) + ' a ' + b + ' dias. Vale considerar o território nas próximas saídas.',
    'Prioritário': 'A última conclusão foi há ' + (b + 1) + ' a ' + c + ' dias.',
    'Urgente': 'Já se passaram mais de ' + c + ' dias desde a última conclusão.',
    'Sem histórico': 'Ainda não há uma conclusão registrada para o território.',
    'Em andamento': 'Há uma entrega aberta, mesmo que o território já tenha sido concluído em uma saída anterior.',
  };
  const nome = pedido.explicar;
  const partes = nome === 'todas'
    ? ['### Situação atual dos territórios', ...Object.entries(definicoes).map(([chave, valor]) => '**' + chave + '** · ' + valor)]
    : ['**' + nome + '** · ' + definicoes[nome]];
  if (nome === 'todas' || nome === 'Atenção') {
    partes.push('A cobertura conta os territórios concluídos no período. A situação atual indica há quanto tempo ocorreu a última conclusão ou se há uma entrega aberta. Por isso, um grupo pode ter 100% de cobertura e ainda ter territórios em atenção.');
  }
  const exemplos = itens.filter(i => nome === 'todas' || i.estado === nome);
  if (exemplos.length && (nome !== 'todas' || itens.length === 1)) {
    partes.push((grupo ? 'Grupo ' + grupo.nome.replace(/^grupo\s+/i, '') + ' · ' : '') + 'Em ' + formatDateBR(hoje) + '\n\n' +
      exemplos.map(i => '- **Território ' + i.numero + '** · ' + i.estado + (i.aberto && i.entrega ? ' desde ' + formatDateBR(i.entrega) : '') +
        (i.ultima ? ' · Última conclusão em ' + formatDateBR(i.ultima) + ' (há ' + i.idade + (i.idade === 1 ? ' dia)' : ' dias)') : '')).join('\n'));
  } else if (itens.length && !exemplos.length) {
    partes.push('Nenhum dos territórios consultados está nessa situação hoje.');
  }
  return { acao: pedido.acao, texto: partes.join('\n\n') };
}

function lista(itens, pedido, limites, hoje) {
  const [a, b, c] = limites;
  const opcoes = {
    prioridade: ['Prioridade dos territórios', () => true],
    urgentes: ['Territórios urgentes', i => i.estado === 'Urgente'],
    atraso: ['Última conclusão há mais de ' + pedido.acimaDe + ' dias', i => i.idade != null && i.idade > pedido.acimaDe],
    abertos: ['Territórios em andamento', i => i.aberto],
    parciais: ['Territórios com resultado parcial no período', i => i.parciais > 0],
    historico: ['Territórios sem histórico de conclusão', i => !i.ultima],
    faltam: ['Territórios sem conclusão no período', i => !i.total],
    concluidos: ['Territórios concluídos no período', i => i.total > 0],
  };
  const [titulo, incluir] = opcoes[pedido.modo];
  const encontrados = itens.filter(incluir).sort((x, y) => Number(x.aberto) - Number(y.aberto)
    || (x.ultima || '').localeCompare(y.ultima || '') || x.numero - y.numero);
  const inicio = (pedido.pagina || 0) * tamanhoPagina;
  const pagina = pedido.formatos?.length ? encontrados : encontrados.slice(inicio, inicio + tamanhoPagina);
  if (pedido.explicar) return explicarSituacao(pedido, limites, hoje, pagina);
  const indicador = ['faltam', 'concluidos', 'parciais'].includes(pedido.modo) ? periodo(pedido) + ' · ' : '';
  const partes = ['### ' + titulo, indicador + encontrados.length + ' de ' + itens.length + ' ativos. Situação em ' + formatDateBR(hoje) + '.'];
  if (pagina.length) partes.push(tabela(['Território', 'Última conclusão', 'Dias', 'Situação atual'],
    pagina.map(i => linha(i.numero, dataOuTraco(i.ultima), i.idade ?? '—', i.estado))));
  if (pedido.modo === 'atraso') partes.push('Territórios sem data de conclusão ficam na lista “Sem histórico”.');
  if (['prioridade', 'urgentes'].includes(pedido.modo)) partes.push(
    'Recente até ' + a + ' dias, atenção de ' + (a + 1) + ' a ' + b + ', prioritário de ' + (b + 1) + ' a ' + c + ' e urgente acima de ' + c + ' dias. Entregas abertas aparecem como em andamento.');
  const mais = inicio + pagina.length < encontrados.length;
  if (mais) partes.push('Exibindo ' + (inicio + 1) + ' a ' + (inicio + pagina.length) + ' de ' + encontrados.length + '. Peça “Ver mais”.');
  return { texto: partes.join('\n\n'), mais };
}

async function progresso(db, id, hoje) {
  const { rows: [mapa] } = await db.query(`SELECT t.limites, t.mapa_layout, d.quadras_concluidas
    FROM campo_territorios t JOIN campo_designacoes d ON d.territorio_id = t.id
    WHERE t.id = $1 AND d.data_designacao <= $2::date AND (d.data_conclusao IS NULL OR d.data_conclusao > $2::date)
      AND (d.data_devolucao IS NULL OR d.data_devolucao > $2::date) AND (d.data_transferencia IS NULL OR d.data_transferencia > $2::date)
    ORDER BY d.data_designacao DESC, d.id DESC LIMIT 1`, [id, hoje]);
  if (!mapa?.quadras_concluidas?.length) return 'Sem marcação de quadras nesta entrega.';
  const quadras = territoryBlocks(withTerritoryDrawing(mapa).mapa_layout);
  const pendentes = quadras.flatMap((q, i) => mapa.quadras_concluidas.includes(q.id) ? [] : [i + 1]);
  if (pendentes.length === quadras.length) return 'As marcações não correspondem ao mapa atual.';
  return 'Quadras concluídas na entrega atual: ' + (quadras.length - pendentes.length) + ' de ' + quadras.length +
    '. Pendentes: ' + (pendentes.join(', ') || 'nenhuma') + '.';
}

async function detalhe(db, item, pedido, hoje) {
  const { rows } = await db.query(`SELECT d.data_conclusao::text AS data,
    coalesce(nullif(trim(d.responsavel_nome), ''), nullif(trim(p.nome_chamado), ''), p.nome_completo) AS nome
    FROM campo_designacoes d LEFT JOIN publicadores p ON p.id = d.publicador_id
    WHERE d.territorio_id = $1 AND d.data_conclusao <= $2::date
    ORDER BY d.data_conclusao DESC, d.id DESC LIMIT 3 OFFSET $3`, [item.id, pedido.fim, pedido.posicao || 0]);
  const partes = ['### Território ' + item.numero + (item.ativo ? '' : ' · Inativo'), periodo(pedido),
    tabela(['Indicador', 'Resultado'], [
      linha('Conclusões', item.total), linha('Resultados parciais', item.parciais),
      linha('Registros de não trabalhado', item.sem_trabalho), linha('Média entre conclusões', media(item.dias, item.ciclos)),
    ]), 'Hoje · **' + item.estado + '**' + (item.ultima ? ' · Última conclusão em ' + formatDateBR(item.ultima) + ' (' + item.idade + ' dias).' : ' · Sem conclusão registrada.')];
  if (item.aberto) partes.push(await progresso(db, item.id, hoje));
  if (rows.length) partes.push((pedido.posicao ? 'Conclusões anteriores' : 'Últimas conclusões até ' + formatDateBR(pedido.fim)) + '\n\n' +
    tabela(['Conclusão', 'Responsável registrado'], rows.map(r => linha(formatDateBR(r.data),
      r.nome?.replace(/[|\r\n*_[\]<>]/g, ' ') || 'Não informado'))));
  else partes.push(pedido.posicao ? 'Não há conclusão anterior registrada.' : 'Sem conclusões até ' + formatDateBR(pedido.fim) + '.');
  return partes.join('\n\n');
}

function territoriosDoGrupo(itens, grupo, pedido, hoje, limites) {
  const cobertos = itens.filter(i => i.total).length;
  const total = itens.reduce((soma, i) => soma + i.total, 0);
  const filtrados = itens.filter(i => pedido.filtro === 'faltam' ? !i.total : pedido.filtro === 'abertos' ? i.aberto : true);
  const inicio = (pedido.pagina || 0) * tamanhoPagina;
  const pagina = pedido.formatos?.length ? filtrados : filtrados.slice(inicio, inicio + tamanhoPagina);
  if (pedido.explicar) return explicarSituacao(pedido, limites, hoje, pagina, grupo);
  const mais = inicio + pagina.length < filtrados.length;
  const partes = ['### Territórios do grupo ' + grupo.nome.replace(/^grupo\s+/i, ''),
    periodo(pedido) + ' · **' + cobertos + '/' + itens.length + ' cobertos (' + numeroBR(100 * cobertos / itens.length) +
    '%)** · ' + total + (total === 1 ? ' conclusão' : ' conclusões')];
  if (pedido.filtro) partes.push((pedido.filtro === 'faltam' ? 'Sem conclusão no período' : 'Em andamento hoje') + ' · ' + filtrados.length);
  if (pagina.length) partes.push(tabela(['Território', 'Conclusões no período', 'Última conclusão', 'Situação atual'],
    pagina.map(i => linha(i.numero, i.total, dataOuTraco(i.ultima), i.estado))));
  if (mais) partes.push('Peça “Ver mais” para continuar.');
  partes.push('A lista usa os vínculos atuais dos mapas. A última conclusão e a situação consideram o histórico até ' + formatDateBR(hoje) + '.');
  return { acao: pedido.acao, texto: partes.join('\n\n'), mais };
}

export async function consultarMetricas(db, pedido, responsavelId, hoje) {
  const { acao, numero, segundo, modo, inicio, fim } = pedido;
  let grupo;
  if (modo === 'evolucao') {
    const selecao = pedido.grupos?.length ? await resolverGrupos(db, pedido.grupos) : { grupos: [] };
    if (selecao.erro) return { acao, texto: selecao.erro };
    if (selecao.grupos.length !== 1 || pedido.periodos.length !== 1) return compararCobertura(db, pedido, hoje, selecao.grupos);
    grupo = selecao.grupos[0];
  }
  if (!isCalendarDate(inicio) || !isCalendarDate(fim) || inicio > fim || fim > hoje) {
    return { texto: 'Informe um período válido até hoje, como “Cobertura dos territórios nos últimos 90 dias”.' };
  }
  if (modo === 'comparar' && (!numero || !segundo || numero === segundo)) {
    return { texto: 'Informe dois números diferentes, como “Compare os territórios 15 e 16”.' };
  }
  const legenda = pedido.explicar && ['legenda', 'cobertura', 'previsao', 'alertas'].includes(modo);
  const dados = legenda ? [] : await lerIndicadores(db, pedido, hoje, grupo);
  if (grupo && !dados.length) return { acao, texto: 'Sem territórios ativos vinculados a ' + grupo.nome + '.' };
  const ausente = [numero, segundo].find(n => n && !dados.some(i => i.numero === n));
  if (ausente) return { acao, texto: 'O território ' + ausente + ' não foi encontrado no cadastro.' };
  if (!legenda && !dados.length) return { acao, texto: 'Não há territórios ativos cadastrados.' };
  if (!legenda && modo === 'cobertura') return { acao, texto: resumo(dados, pedido) };
  if (!legenda && modo === 'previsao') return { acao, texto: preverCobertura(dados, pedido, hoje) };
  const [regras] = await lerRegrasSetoriais(db, responsavelId, [setor]);
  const limites = limitesDePrioridade(regras?.textos.find(l => chaveDaRegraDeCampo(l) === 'prioridade dos territorios'));
  if (!limites) return { texto: 'Confira a regra de prioridade dos territórios. Use três limites crescentes em dias.' };
  const itens = dados.map(i => situacaoDoTerritorio(i, hoje, limites));
  if (grupo) return territoriosDoGrupo(itens, grupo, pedido, hoje, limites);
  if (legenda || (pedido.explicar && ['detalhe', 'comparar'].includes(modo))) return explicarSituacao(pedido, limites, hoje, itens);
  if (modo === 'alertas') return { acao, texto: await alertasDeCampo(db, itens, pedido, hoje, limites) };
  if (modo === 'detalhe') return { acao, texto: await detalhe(db, itens[0], pedido, hoje) };
  if (modo === 'comparar') return { acao, texto: '### Comparação de territórios\n\n' + periodo(pedido) + '\n\n' +
    tabela(['Território', 'Conclusões', 'Parciais', 'Última conclusão até hoje', 'Situação atual'],
      itens.map(i => linha(i.numero, i.total, i.parciais, dataOuTraco(i.ultima), i.ativo ? i.estado : 'Inativo'))) };
  return { acao, ...lista(itens, pedido, limites, hoje) };
}
