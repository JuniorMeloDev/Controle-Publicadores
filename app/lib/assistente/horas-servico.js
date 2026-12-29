import { meses } from './planejamento.js';
import { ultimaConsulta } from './politica.js';
import { data, intervaloRelatorio, nomeMes } from './intervalo-relatorio.js';
import { formatosRelatorio } from './formato-relatorio.js';

const normalizar = texto => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/[.!?]+$/, '').replace(/\s+/g, ' ');
const rotulos = { todos: 'Todos os publicadores', regular: 'Pioneiros regulares', auxiliar: 'Pioneiros auxiliares',
  especial: 'Pioneiros especiais', anciao: 'Anciãos', servo_ministerial: 'Servos ministeriais' };
const nomesMeses = meses.map(m => m === 'marco' ? 'Março' : m[0].toUpperCase() + m.slice(1));
const numero = valor => valor.toLocaleString('pt-BR', { maximumFractionDigits: 2, useGrouping: false });
const mesBR = chave => chave.slice(5, 7) + '/' + chave.slice(0, 4);

function categoria(t) {
  if (/\b(?:todos os publicadores|congregacao|todos|geral)\b/.test(t) && !/pioneir|anciaos|servos/.test(t)) return 'todos';
  if (/\bregular(?:es)?\b/.test(t)) return 'regular';
  if (/\bauxiliar(?:es)?\b/.test(t)) return 'auxiliar';
  if (/\bespecia(?:l|is)\b/.test(t)) return 'especial';
  if (/\banciaos\b/.test(t)) return 'anciao';
  if (/\bservos(?: ministeriais)?\b/.test(t)) return 'servo_ministerial';
  if (/\b(?:pioneir[oa]s|(?:cada|por) pioneir[oa])\b/.test(t)) return 'pioneiros';
  if (/\bpublicadores\b/.test(t)) return 'todos';
  return null;
}

function formato(t) {
  if (/\b(?:por mes|mes a mes|mensal|mensais|evolucao)\b/.test(t)) return 'mensal';
  if (/\b(?:lista|individual|individuais|cada|por (?:pioneiro|publicador|pessoa)|ranking|quem)\b/.test(t)) return 'lista';
  if (/\b(?:soma|somar|total|somadas|juntos|ao todo)\b/.test(t)) return 'total';
  return null;
}

const quantidades = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const quantidadeRanking = new RegExp('\\b(\\d{1,3}|' + Object.keys(quantidades).join('|') +
  ') (?=(?:pioneir[oa]s?|publicador(?:es)?|anciaos|servos|que|com|menores|maiores|primeiros|ultimos)\\b)');

function limiteRanking(t, anterior) {
  const quantidade = quantidadeRanking.exec(t)?.[1] || /\btop (\d{1,3})\b/.exec(t)?.[1] ||
    (anterior && /^(?:e |agora |mostre |me mostre )*(?:os |as )?(\d{1,3})$/.exec(t)?.[1]);
  return quantidades[quantidade] || Number(quantidade) || undefined;
}

function extremoHoras(t, anterior) {
  if (!/\bhoras\b/.test(t) && !anterior) return null;
  if (!anterior && !/\b(?:quem|qual|quais|pioneir[oa]s?|publicador(?:es)?|anciaos|servos|campo|pregacao|top)\b/.test(t)) return null;
  const comparativo = /\b(menos|mais) horas\b/.exec(t)?.[1]
    || /\b(menores|maiores) (?:totais|quantidades|numeros)\b/.exec(t)?.[1]
    || (anterior && /\b(?:com|tem|fizeram) (menos|mais)$/.exec(t)?.[1])
    || /\b(menor|maior) (?:numero|quantidade|total|soma)(?: de horas)?\b/.exec(t)?.[1]
    || (anterior && /^(?:e )?(?:quem (?:fez|tem|relatou) |[oa] (?:que |com )?)?(menos|mais|menor|maior)$/.exec(t)?.[1]);
  if (!comparativo) return null;
  return ['menos', 'menor', 'menores'].includes(comparativo) ? 'menor' : 'maior';
}

function intervaloHoras(t, hoje, anterior) {
  const servico = /\bano (?:de )?servico(?: (?:de )?(20\d{2}))?\b/.exec(t);
  if (servico) {
    const ano = Number(servico[1]) || Number(hoje.slice(0, 4)) + Number(hoje.slice(5, 7) >= '09') - Number(/passado|anterior/.test(t));
    return { inicio: data(ano - 1, 8), fim: data(ano, 8, 0), anoServico: ano };
  }
  if (/\b(?:semanas?|dias?|hoje|ontem|amanha|trimestre|semestre)\b|\d\/\d/.test(t)) return null;
  if (!t.match(nomeMes) && !/\b(?:20\d{2}|mes|meses|anos?)\b/.test(t)) return anterior?.periodo;
  return intervaloRelatorio(t, hoje, anterior?.periodo, 0);
}

const tituloIndividual = /\b(?:pioneir[oa](?: regular| auxiliar| especial)?|publicadora?|irmao|irma)\b/;
const fimNome = new RegExp('\\s+(?:fez|tem|relatou|trabalhou|pregou|somou|registrou|acumulou|em|no|na|durante|nos|neste|nesse|este|esse|para|20\\d\\d|de (?:20\\d\\d|' + meses.join('|') + ')|como pioneir[oa]|que e pioneir[oa]|por favor|mes a mes|pdf|excel)\\b');

function nomeIndividual(t, anterior) {
  const titulo = tituloIndividual.exec(t);
  const sujeito = /^(.+?) (?:fez|relatou|trabalhou|somou|registrou) quantas horas/.exec(t)?.[1];
  const depoisHoras = /\bhoras(?: de (?:servico de )?campo| de pregacao| trabalhadas| relatadas)? (.+)$/.exec(t)?.[1];
  const aposTitulo = titulo && !/(?:como |que e |, )$/.test(t.slice(0, titulo.index)) &&
    t.slice(titulo.index + titulo[0].length).replace(/^[:, -]+/, '');
  const trecho = aposTitulo || sujeito || depoisHoras || (anterior && t);
  if (!trecho) return null;
  const nome = trecho.replace(/^(?:(?:e|agora|quero|saber|mostre|apenas|so|somente|do|da|de|para|o|a|pelo|pela|fez|relatou|trabalhou|nome|chamad[oa]) )+/, '')
    .split(fimNome)[0].split(/[,;:()]/)[0].trim().replace(/^["“]|["”]$/g, '');
  if (/\b(?:um|uma|relatorios?|assunto|ajuda|obrigad[oa]|resumo|dados|outra|outro|por favor|quero|pode|quais|quando|exporte|gere|faca|me|especific[oa])\b/.test(nome)) return null;
  if (!/^[\p{L}][\p{L} '’-]{0,119}$/u.test(nome)) return null;
  if (/^(?:em|dos|das|no|na|nos|nas|ano|mes|neste|nesse|este|esse|ultimo|ultimos|campo|servico|pregacao|foram|feitas|ele|ela|dele|dela|total|por|para|trabalhadas|relatadas|pioneir[oa]s?|grupo|publicador|fez|relatou|trabalhou|mensal|lista|soma|todos|todas|cada|individual|especific[oa]|regular|auxiliar|especial|periodo|horas|qual|quem|quanto|quantas|sim|nao|obrigad[oa]|pdf|excel|xlsx|relatorio|gere|faca|compare|grafico|mais|menos)\b/.test(nome)) return null;
  if (categoria(nome) || formato(nome) || meses.includes(nome)) return null;
  return nome;
}

const referenciaRanking = new RegExp('\\b(?:[dn]?ess[ea]s|[dn]?est[ea]s|d?aqueles|d?elas|d?eles|os mesmos|as mesmas|do ranking|da lista)' +
  '(?: (\\d{1,3}|' + Object.keys(quantidades).join('|') + '))?\\b');

function detalharRanking(t, anterior) {
  if (!anterior?.periodo) return null;
  if (!['maior', 'menor'].includes(anterior.modo) && !anterior.ranking) {
    if (referenciaRanking.test(t) && formato(t) === 'mensal' && !anterior.pessoa) {
      return { acao: 'horas-servico', grupo: anterior.grupo, periodo: anterior.periodo, falta: 'origem' };
    }
    return null;
  }
  const ranking = anterior.ranking || { modo: anterior.modo, limite: anterior.limite, ids: anterior.idsRanking };
  const base = { acao: 'horas-servico', grupo: anterior.grupo, periodo: anterior.periodo };
  if (t === 'refazer ranking' || (anterior.falta === 'ranking' && t === 'sim')) {
    return { ...base, modo: ranking.modo, limite: ranking.limite, formatos: ['pdf', 'xlsx'] };
  }
  const referencia = referenciaRanking.exec(t);
  const todos = /\b(?:grupo inteiro|todo o grupo|todos os publicadores|todos os pioneiros|todos do grupo)\b/.test(t);
  const separado = /\b(?:separad[oa]s?|separadamente|individualmente|individual|cada um|cada uma|por pessoa|por pioneiro|de cada|primeira opcao)\b/.test(t);
  const somado = /\b(?:soma|somar|somados?|somadas?|junt[oa]s?|total|somando|segunda opcao)\b/.test(t);
  const mensal = formato(t) === 'mensal';
  if (!mensal && !referencia && !anterior.ranking) return null;
  if (anterior.falta && t === 'nao') return { ...base, falta: 'origem' };
  if (extremoHoras(t, anterior) || (!referencia && categoria(t) && !todos)) return null;
  if (!mensal && !referencia && !separado && !somado && !todos && !/^(?:sim|nao|os do ranking)$/.test(t)) return null;
  if (todos && !referencia) return { ...base, modo: 'mensal', formatos: ['pdf', 'xlsx'] };
  const pedido = { ...base, modo: 'mensal', ranking };
  if (!ranking.ids?.length) return { ...pedido, falta: 'ranking' };
  const n = quantidades[referencia?.[1]] || Number(referencia?.[1]);
  if ((n && n !== ranking.ids.length) || (todos && referencia)) return { ...pedido, falta: 'selecao' };
  if (separado === somado && ranking.ids.length > 1) return { ...pedido, falta: 'detalhamento' };
  return { ...pedido, separado: !somado, formatos: ['pdf', 'xlsx'] };
}

export function pedidoDeHoras(pergunta, hoje, mensagens = []) {
  const t = normalizar(pergunta);
  if (/\b(?:reuniao|reunioes|assistencia|presencas?|designacoes|escala|territorios?|horario|cartao|s-?21|telefone|endereco|cadastro|agenda|saidas?|partes?|limpeza|privilegios|regras?|confirmacoes|vida e ministerio|metas?)\b/.test(t) ||
      /^(?:como |o que |que horas|a que horas)/.test(t)) return null;
  const ultima = mensagens.at(-1);
  const plano = ultimaConsulta(ultima);
  let anterior = plano?.acao === 'horas-servico' ? plano : null;
  const detalhe = detalharRanking(t, anterior);
  if (detalhe) return detalhe;
  // Conversas anteriores à consulta local já podiam oferecer a escolha entre soma e lista.
  const escolha = plano?.acao === 'cartao-publicador' && mensagens.at(-2)?.role === 'user' &&
    formato(normalizar(mensagens.at(-2).content)) ? mensagens.at(-3) : ultima;
  if (!anterior && formato(t) && escolha?.role === 'assistant' && escolha.content.length < 700 &&
      !escolha.content.startsWith('assistente:') && /horas/i.test(escolha.content) && /soma|lista/i.test(escolha.content)) {
    const contexto = normalizar(escolha.content);
    if (categoria(contexto)) anterior = { grupo: categoria(contexto), periodo: intervaloHoras(contexto, hoje) };
  }
  // "O pioneiro que tem menos horas" descreve uma comparação, não um nome.
  const quantidade = limiteRanking(t, anterior);
  const rankingAnterior = ['menor', 'maior'].includes(anterior?.modo);
  const extremo = extremoHoras(t, anterior) || (quantidade && rankingAnterior && !/\b(?:um|uma|especific[oa])\b/.test(t) ? anterior.modo : null);
  const nome = extremo ? null : nomeIndividual(t, anterior);
  const explicito = /\bhoras\b/.test(t) && (extremo || nome || /\b(?:campo|pregacao|ministerio|pioneir[oa]s?|publicador(?:es)?|anciaos|servos|fez|relatou|trabalhou|pregou|congregacao)\b/.test(t));
  const individual = !extremo && tituloIndividual.test(t) && !/\b(?:cada|por) pioneir[oa]\b/.test(t);
  const continuacao = anterior && (extremo || formato(t) || categoria(t) || t.match(nomeMes) ||
    nome || individual || /\b(?:20\d\d|mes|meses|ano|pdf|excel|xlsx)\b/.test(t) || anterior.pedirNome);
  if (!explicito && !continuacao) return null;
  const grupo = categoria(t);
  const pessoa = nome || (!extremo && !grupo && !individual && (!explicito || /\b(?:ele|ela|dele|dela)\b/.test(t)) ? anterior?.pessoa : null);
  const semNome = nome ? t.replace(nome, ' ') : t;
  const periodo = intervaloHoras(semNome, hoje, anterior);
  const modo = extremo || formato(semNome) || (anterior?.pedirNome && anterior.modo) || (nome ? 'mensal' : anterior?.modo);
  const pedePioneiros = extremo && /\bpioneir[oa]s?\b/.test(t) && (!grupo || grupo === 'pioneiros');
  const filtro = pedePioneiros
    ? (['regular', 'auxiliar', 'especial'].includes(anterior?.grupo) ? anterior.grupo : 'pioneiros')
    : grupo || anterior?.grupo || 'todos';
  const pedido = { acao: 'horas-servico', grupo: pessoa && filtro === 'pioneiros' ? 'todos' : filtro, periodo, modo,
    ...(pessoa && { pessoa }) };
  if (modo === 'menor' || modo === 'maior') {
    const limite = quantidade || (rankingAnterior && !/\b(?:qual|quem|pioneir[oa]|publicador)\b/.test(t) && anterior.limite);
    if (limite) pedido.limite = limite;
  }
  if (!extremo && !pessoa && (individual || (!grupo && (anterior?.pedirNome || /\b(?:ele|ela|dele|dela)\b/.test(t))))) {
    return { ...pedido, modo: formato(semNome), falta: 'nome' };
  }
  if (!periodo?.inicio || periodo.inicio > hoje || periodo.fim < periodo.inicio ||
      Date.parse(periodo.fim) - Date.parse(periodo.inicio) > 1096 * 86400000) {
    return { ...pedido, periodo: null, falta: 'periodo' };
  }
  if (pedido.grupo === 'pioneiros' || /\bregulares e auxiliares\b/.test(t)) return { ...pedido, falta: 'grupo' };
  if (!modo) return { ...pedido, falta: 'modo' };
  const formatos = formatosRelatorio(t);
  return { ...pedido, ...(modo !== 'total' && { formatos: formatos.length ? formatos : ['pdf', 'xlsx'] }) };
}

function competencias(periodo, hoje) {
  const lista = [];
  for (let dia = periodo.inicio; dia <= periodo.fim && dia <= hoje; dia = data(Number(dia.slice(0, 4)), Number(dia.slice(5, 7)))) {
    if (periodo.selecionar && !periodo.selecionar.some(prefixo => dia.startsWith(prefixo))) continue;
    const mes = Number(dia.slice(5, 7));
    lista.push({ chave: dia.slice(0, 7), mes: nomesMeses[mes - 1], ano: Number(dia.slice(0, 4)) + Number(mes >= 9) });
  }
  return lista;
}

export async function relatorioDeHoras(db, pedido, hoje, pessoa) {
  const { grupo, modo, periodo, falta } = pedido;
  const ids = pedido.ranking?.ids;
  if (falta === 'origem') return { texto: 'Quais pessoas você quer acompanhar mês a mês? Podemos começar pelo ranking de mais ou menos horas.',
    sugestoes: ['Quem tem mais horas?', 'Quem tem menos horas?'] };
  if (falta === 'ranking') return { texto: 'A lista anterior não identifica os publicadores para esta consulta. Posso refazer o ranking do mesmo período?',
    sugestoes: ['Refazer ranking'] };
  if (falta === 'selecao') return { texto: 'O ranking anterior mostra ' + ids.length + ' pessoas. Quais delas você quer incluir?',
    sugestoes: ['Os do ranking', 'Todo o grupo'] };
  if (falta === 'detalhamento') return {
    texto: 'Para as ' + ids.length + ' pessoas do ranking, você quer ver as horas de cada uma mês a mês ou a soma delas em cada mês?',
    sugestoes: ['Separado por pessoa', 'Soma mensal do ranking', 'Todo o grupo'],
  };
  if (falta === 'nome' || (pedido.pessoa && !pessoa && !falta)) {
    return { pedirNome: true, texto: 'De qual publicador você quer consultar as horas? Informe o nome ou o apelido.' };
  }
  if (falta === 'periodo') return { texto: 'Os relatórios de campo são mensais. Qual mês, ano ou intervalo de até três anos você quer consultar?',
    sugestoes: ['Este ano', 'Ano de serviço atual', 'Mês passado'] };
  if (falta === 'grupo') return { texto: 'Quais pioneiros você quer incluir?', sugestoes: ['Regulares', 'Auxiliares', 'Especiais'] };
  const lista = competencias(periodo, hoje);
  if (!lista.length) return { texto: 'Não há meses disponíveis nesse período. Qual outro período você quer consultar?' };
  const intervalo = periodo.selecionar ? lista.map(item => mesBR(item.chave)).join(', ') :
    lista.length === 1 ? mesBR(lista[0].chave) : mesBR(lista[0].chave) + ' a ' + mesBR(lista.at(-1).chave);
  const titulo = [pessoa?.nome, (!pessoa || grupo !== 'todos') && rotulos[grupo], intervalo].filter(Boolean).join(' · ');
  const opcoes = { total: 'A soma total', lista: 'Lista individual', mensal: 'Mês a mês' };
  const extremo = modo === 'menor' || modo === 'maior';
  const escolherPessoa = !pessoa && ['regular', 'auxiliar', 'especial'].includes(grupo) ? ['Um pioneiro específico'] : [];
  if (falta === 'modo') return { texto: titulo + '\n\nVocê quer a soma total de horas, a lista individual ou a evolução mês a mês?',
    sugestoes: [...Object.values(opcoes), ...escolherPessoa] };
  const { rows } = await db.query(`WITH meses AS (
      SELECT * FROM unnest($1::text[], $2::int[], $3::text[]) AS m(mes, ano, chave)
    )
    SELECT m.chave, p.id, CASE WHEN $6::boolean THEN p.nome_completo END AS nome, SUM(r.horas) AS horas
    FROM meses m JOIN relatorios_mensais r ON r.ano_servico::int = m.ano AND r.mes = m.mes
    JOIN publicadores p ON p.id = r.publicador_id
    LEFT JOIN grupos g ON g.id = p.grupo_id
    WHERE (g.id IS NULL OR g.ativo = TRUE) AND ($5::int IS NULL OR p.id = $5)
      AND ($7::int[] IS NULL OR p.id = ANY($7::int[]))
      AND ($4::text = 'todos' OR ($4 = 'regular' AND 'pioneiro_regular' = ANY(p.designacoes))
        OR ($4 = 'especial' AND 'pioneiro_especial' = ANY(p.designacoes))
        OR ($4 = 'auxiliar' AND r.pioneiro_auxiliar IS TRUE)
        OR ($4 IN ('anciao','servo_ministerial') AND $4 = ANY(p.privilegios::text[])))
    GROUP BY m.chave, p.id, p.nome_completo ORDER BY m.chave, p.id`,
  [lista.map(m => m.mes), lista.map(m => m.ano), lista.map(m => m.chave), grupo, pessoa?.id ?? null,
    modo === 'lista' || extremo || Boolean(ids), ids ?? null]);
  const validos = rows.filter(r => r.horas != null && (!ids || ids.includes(r.id)));
  if (!validos.length) return { texto: titulo + '\n\nNão encontrei horas informadas nos relatórios desse período.' };
  const porPessoa = new Map(), porMes = new Map();
  let soma = 0;
  for (const r of validos) {
    const horas = Number(r.horas);
    soma += horas;
    const item = porPessoa.get(r.id) || { id: r.id, nome: r.nome, horas: 0, meses: 0, porMes: new Map() };
    item.porMes.set(r.chave, horas);
    item.horas += horas;
    item.meses++;
    porPessoa.set(r.id, item);
    porMes.set(r.chave, (porMes.get(r.chave) || 0) + horas);
  }
  const partes = ['### Horas de serviço de campo · ' + titulo, '**Total: ' + numero(soma) + ' horas**',
    'Publicadores com horas informadas: ' + porPessoa.size + ' · Meses com dados: ' + porMes.size + ' de ' + lista.length + '.'];
  let idsRanking;
  if (ids) {
    if (ids.some(id => !porPessoa.has(id))) return {
      texto: 'Não encontrei dados atuais para todas as pessoas da seleção. Quer refazer o ranking antes de comparar os meses?',
      sugestoes: ['Refazer ranking'],
    };
    partes[0] = '### Horas mensais · ' + titulo + ' · ' + ids.length + ' do ranking';
    if (pedido.separado) {
      const linhas = ['| Publicador | Mês | Horas |', '| --- | --- | --- |'];
      for (const id of ids) {
        const item = porPessoa.get(id);
        const nome = item.nome.replace(/[\r\n|*\x60[\]]/g, ' ');
        for (const { chave } of lista) {
          linhas.push('| ' + nome + ' | ' + mesBR(chave) + ' | ' + (item.porMes.has(chave) ? numero(item.porMes.get(chave)) : 'Sem dados') + ' |');
        }
      }
      partes.push(linhas.join('\n'));
    }
  }
  if (modo === 'lista' || extremo) {
    const sentido = modo === 'menor' ? 1 : -1;
    const compararHoras = (a, b) => Math.abs(a - b) <= Number.EPSILON * Math.max(1, a, b) * lista.length ? 0 : sentido * (a - b);
    let pessoas = [...porPessoa.values()].sort((a, b) => compararHoras(a.horas, b.horas) || a.nome.localeCompare(b.nome, 'pt-BR'));
    if (extremo) {
      if (pedido.limite) {
        const proximo = pessoas[pedido.limite];
        pessoas = pessoas.slice(0, pedido.limite);
        const ordem = modo === 'menor' ? 'menor para o maior' : 'maior para o menor';
        partes[1] = '**Total de horas, do ' + ordem + '** · ' + pessoas.length + ' de ' + porPessoa.size + ' publicadores';
        if (proximo && compararHoras(proximo.horas, pessoas.at(-1).horas) === 0) {
          partes[1] += '. Houve empate na última posição. Usei a ordem alfabética para mostrar a quantidade solicitada.';
        }
      } else {
        const valor = pessoas[0].horas;
        pessoas = pessoas.filter(p => compararHoras(p.horas, valor) === 0);
        partes[1] = '**' + (modo === 'menor' ? 'Menor' : 'Maior') + ' total informado: ' + numero(valor) +
          (valor === 1 ? ' hora' : ' horas') + '**' + (pessoas.length > 1 ? ' · Empate entre ' + pessoas.length + ' publicadores' : '');
      }
      partes[2] = 'Comparei ' + porPessoa.size + ' publicadores com horas informadas. Meses sem dados não contam como zero.';
      idsRanking = pessoas.map(p => p.id);
    }
    partes.push(['| Publicador | Meses com dados | Horas |', '| --- | --- | --- |',
      ...pessoas.map(p => '| ' + p.nome.replace(/[\r\n|*\x60[\]]/g, ' ') + ' | ' + p.meses + ' | ' + numero(p.horas) + ' |')].join('\n'));
  } else if (modo === 'mensal' && !pedido.separado) {
    partes.push(['| Mês | Horas |', '| --- | --- |', ...lista.map(({ chave }) =>
      '| ' + mesBR(chave) + ' | ' + (porMes.has(chave) ? numero(porMes.get(chave)) : 'Sem dados') + ' |')].join('\n'));
  }
  if (grupo !== 'todos') partes.push(grupo === 'auxiliar' ? 'Inclui apenas os meses marcados como pioneiro auxiliar.' : 'A seleção usa a função registrada no cadastro atual.');
  const inverso = modo === 'menor' ? 'mais' : 'menos';
  const sugestoes = extremo ? [pedido.limite ? 'Mostre os ' + pedido.limite + ' com ' + inverso + ' horas' : 'Quem tem ' + inverso + ' horas?', opcoes.lista]
    : Object.keys(opcoes).filter(k => k !== modo && !(pessoa && k === 'lista')).map(k => opcoes[k]);
  if (ids) return { texto: partes.join('\n\n'), sugestoes: [pedido.separado ? 'Soma mensal do ranking' : 'Separado por pessoa', 'Refazer ranking'] };
  if (extremo) sugestoes.push('Mês a mês do ranking');
  return { texto: partes.join('\n\n'), sugestoes: [...sugestoes, ...escolherPessoa], idsRanking };
}
