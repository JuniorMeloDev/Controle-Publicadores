import { getActiveAssignments } from '../alert-service.js';
import { dateKey, daysBetween } from '../alerts.js';
import { withAssignmentResponses, responseLabels } from '../assignment-response.js';
import { formatDateBR } from '../date-format.js';
import { isAllowed } from '../access-control.js';
import { getCalendarContext, withCalendarState } from '../meeting-calendar-service.js';
import { addCalendarDays, calendarWeekStart } from '../meeting-calendar.js';
import { isEligibleForMechanicalType, isMechanicalTypeApplicable, listarPublicadoresMecanicos, mechanicalPublishersByWeek, rankMechanicalCandidates, suggestMechanicalAssignmentsByWeek, weeklyAssignmentState } from '../mechanical-assignments.js';
import { getPublisherAssignments } from '../publisher-assignments.js';
import { consultaNaoPermitida, normalizarEscolhaSubstituto, podeConsultar } from './politica.js';
import { alterarExclusao, listarExclusoes } from './regras.js';
import { compilarRegrasMecanicas, lerRegrasMecanicas, renomearTituloRegraMecanica, salvarRegrasMecanicas } from './regras-mecanicas.js';
import { chairmanshipSlots, getPartTitles, isChairmanshipPart, matchLifeMinistrySlots } from '../life-ministry-parts.js';
import { isEligibleForLifeMinistrySlot, rankLifeMinistryCandidates, requisitoParaParteVidaMinisterio, suggestLifeMinistryAssignments } from '../life-ministry-suggestions.js';
import { atualizarTituloRegraVidaMinisterio, campoDoTipoDeCadastro, compilarRegrasVidaMinisterio, lerRegrasVidaMinisterio, lerRegrasVidaMinisterioLegadas, nomeDoTipoDeCadastro, publicadorTemTipoDeCadastro, salvarRegrasVidaMinisterio } from './regras-vida-ministerio.js';
import { relatorioDeAssistencia } from './assistencia.js';
import { relatorioDeHoras } from './horas-servico.js';
import { chaveDaRegraDeCampo, guardarRegrasSetoriais, limitesDePrioridade, setoresPermitidosParaRegras } from './regras-setoriais.js';
import { lerRegraDeSubstituicao, ordenarCandidatosDeSubstituicao, periodoRecenteDeSubstituicao, prepararRegraDeSubstituicao, salvarRegraDeSubstituicao } from './regras-substituicao.js';

const origem = '\n\n[Ver em Designações](/admin/designacoes)';
const linkPrivilegios = '\n\n[Abrir Privilégios Mecânicos](/admin/designacoes?aba=privilegios-mecanicos)';
const estadoResposta = { pendentes: 'sem_resposta', recusadas: 'nao', confirmadas: 'sim' };
const limiteLinhas = 40;

function textoSeguro(valor) {
  return String(valor ?? '').replace(/[\r\n\t|]/g, ' ').replaceAll('[', '［').replaceAll(']', '］').replace(/[*`]/g, '').trim();
}

function tabela(colunas, linhas) {
  const linha = itens => '| ' + itens.map(textoSeguro).join(' | ') + ' |';
  return [linha(colunas), linha(colunas.map(() => '---')), ...linhas.map(linha)].join('\n');
}

function periodo(inicio, fim) {
  return inicio === fim ? formatDateBR(inicio) : `${formatDateBR(inicio)} a ${formatDateBR(fim)}`;
}

function normalizar(valor) {
  return String(valor || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function termosDoNome(valor) {
  return normalizar(valor).split(' ').filter(Boolean);
}

function incluiTermos(nome, termos) {
  const texto = normalizar(nome);
  return termos.every(termo => texto.includes(termo));
}

function nomeParaExibir(pessoa) {
  return pessoa.nome_chamado?.trim() || pessoa.nome_completo;
}

function priorizarApelido(pessoas, pesquisa) {
  const procurado = normalizar(pesquisa);
  const apelidos = pessoas.filter(pessoa => normalizar(pessoa.nome_chamado) === procurado);
  if (apelidos.length) return apelidos;
  const nomes = pessoas.filter(pessoa => normalizar(pessoa.nome_completo) === procurado);
  return nomes.length ? nomes : pessoas;
}

const semAcentos = 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC';
const acentos = 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ';
const normalizarNomeSQL = coluna => `trim(regexp_replace(lower(translate(${coluna}, '${acentos}', '${semAcentos}')), '[^[:alnum:]]+', ' ', 'g'))`;

async function encontrarPessoa(client, pesquisa, apenasExatos = false) {
  const termos = termosDoNome(pesquisa);
  if (!termos.length) return { mensagem: 'Qual é o nome chamado ou apelido do publicador?' };
  const { rows } = await client.query(`
    WITH nomes AS (
      SELECT id, nome_completo, nome_chamado,
        ${normalizarNomeSQL("coalesce(nome_chamado, '')")} AS apelido,
        ${normalizarNomeSQL('nome_completo')} AS nome
      FROM publicadores
    )
    SELECT id, nome_completo, nome_chamado FROM nomes
    WHERE concat_ws(' ', nome, apelido) LIKE ALL($1::text[])
    ORDER BY (apelido = $2) DESC, (nome = $2) DESC, nome_completo, id
    LIMIT 9
  `, [termos.map(termo => '%' + termo + '%'), termos.join(' ')]);
  const termo = termos.join(' ');
  const correspondencias = apenasExatos ? rows.filter(item => [item.nome_completo, item.nome_chamado].some(nome => normalizar(nome) === termo)) : rows;
  const encontrados = priorizarApelido(correspondencias, pesquisa);
  if (encontrados.length === 1) return { pessoa: encontrados[0] };
  if (!encontrados.length) return { mensagem: 'Não encontrei um publicador com esse nome. Confira o apelido ou acrescente o sobrenome.' };
  const opcoes = encontrados.slice(0, 8).map(row => {
    const apelido = nomeParaExibir(row);
    return '- ' + textoSeguro(apelido === row.nome_completo ? apelido : `${apelido} (${row.nome_completo})`);
  }).join('\n');
  return {
    ambiguo: true, mensagem: 'Encontrei mais de um publicador. Acrescente o sobrenome ao apelido para identificar a pessoa.' +
      (encontrados.length <= 8 ? '\n\n' + opcoes : ''),
  };
}

const setoresDistribuicao = new Map([
  ['vida_ministerio', 'Vida e Ministério'], ['privilegios_mecanicos', 'Privilégios Mecânicos'],
  ['discursos_publicos', 'Discursos Públicos'], ['limpeza_semanal', 'Limpeza Semanal'],
]);

async function analisarDistribuicao(client, plano) {
  const { inicio, fim, categoria, compararInicio, compararFim } = plano;
  const periodos = [{ inicio, fim }];
  if (compararInicio || compararFim) periodos.push({ inicio: compararInicio, fim: compararFim });
  if (categoria && !setoresDistribuicao.has(categoria)) return 'Qual setor você quer analisar?';
  for (const intervalo of periodos) {
    const dias = daysBetween(intervalo.inicio, intervalo.fim);
    if (!(dias >= 0 && dias < 63)) return 'Escolha até 63 dias por período, com a data inicial antes da final.';
  }
  let pessoa;
  if (plano.pessoa) {
    const resultado = await encontrarPessoa(client, plano.pessoa);
    if (resultado.mensagem) return resultado.mensagem;
    pessoa = resultado.pessoa;
  }
  const pessoas = new Map();
  const resumos = [];
  const totais = [];
  for (const [indice, intervalo] of periodos.entries()) {
    const registros = await getActiveAssignments(client, { publisherId: pessoa?.id, today: intervalo.inicio, until: intervalo.fim });
    const participantes = new Set();
    let total = 0;
    for (const item of registros) {
      if (!item.publicador_id || (categoria && item.origem !== categoria)) continue;
      const id = String(item.publicador_id);
      if (!pessoas.has(id)) pessoas.set(id, { nome: nomeParaExibir(item), datas: [[], []] });
      pessoas.get(id).datas[indice].push(dateKey(item.data_reuniao));
      participantes.add(id);
      total++;
    }
    totais.push(total);
    const rotulo = periodos.length === 2 ? (indice ? 'B · ' : 'A · ') : '';
    resumos.push('**' + rotulo + periodo(intervalo.inicio, intervalo.fim) + '** — ' +
      total + (total === 1 ? ' designação' : ' designações') +
      (pessoa ? '' : ' · ' + participantes.size + (participantes.size === 1 ? ' publicador' : ' publicadores')));
  }
  const comparando = periodos.length === 2;
  const alvo = comparando ? 1 : 0;
  const lista = [...pessoas.values()].sort((a, b) => b.datas[alvo].length - a.datas[alvo].length ||
    b.datas[0].length - a.datas[0].length || a.nome.localeCompare(b.nome, 'pt-BR'));
  const titulo = '### Distribuição de designações · ' + (setoresDistribuicao.get(categoria) || 'Todos os setores') +
    (pessoa ? ' · ' + textoSeguro(nomeParaExibir(pessoa)) : '');
  const saida = [titulo, ...resumos];
  if (!lista.length) return saida.join('\n\n') + '\n\nNão encontrei designações registradas nesse recorte.' + origem;
  if (comparando) {
    const diferenca = totais[1] - totais[0];
    const valor = Math.abs(diferenca);
    saida.push(diferenca === 0 ? 'Os dois períodos têm o mesmo total de designações.' :
      'O período B tem **' + valor + (valor === 1 ? ' designação' : ' designações') + (diferenca > 0 ? ' a mais' : ' a menos') + '** que o período A.');
  }
  const nomes = new Map();
  for (const item of lista) {
    const chave = normalizar(item.nome);
    if (!nomes.has(chave)) nomes.set(chave, []);
    nomes.get(chave).push(item);
  }
  for (const grupo of nomes.values()) {
    if (grupo.length > 1) grupo.forEach((item, i) => { item.nome += ' (' + (i + 1) + ')'; });
  }
  const linhas = lista.slice(0, limiteLinhas).map(({ nome, datas }) => {
    const a = datas[0].length;
    const b = datas[1].length;
    return comparando ? [nome, a, b, (b > a ? '+' : '') + (b - a)] : [nome, a, new Set(datas[0]).size];
  });
  saida.push(tabela(comparando ? ['Publicador', 'A', 'B', 'B − A'] : ['Publicador', 'Designações', 'Dias distintos'], linhas));
  if (lista.length > limiteLinhas) saida.push('Mostrando 40 de ' + lista.length + ' publicadores. Os totais incluem todos.');
  const revisoes = [];
  for (const { nome, datas } of lista) {
    const dias = datas[alvo].sort();
    const repetida = dias.find((dia, i) => dia === dias[i - 1]);
    const semanas = [...new Set(dias.map(dia => calendarWeekStart(dia)))];
    const consecutiva = semanas.find((semana, i) => i > 0 && daysBetween(semanas[i - 1], semana) === 7);
    if (repetida) revisoes.push('- ' + textoSeguro(nome) + ' tem ' + dias.filter(dia => dia === repetida).length + ' designações em ' + formatDateBR(repetida) + '. Confira se os horários são compatíveis.');
    else if (consecutiva) revisoes.push('- ' + textoSeguro(nome) + ' tem designações em semanas consecutivas, iniciadas em ' +
      formatDateBR(addCalendarDays(consecutiva, -7)) + ' e ' + formatDateBR(consecutiva) + '. Avalie o rodízio.');
    if (revisoes.length === 3) break;
  }
  if (revisoes.length) saida.push((comparando ? '**Pontos para revisar no período B**' : '**Pontos para revisar**') + '\n' + revisoes.join('\n'));
  saida.push('A contagem considera a escala registrada, sem indicar comparecimento. Só aparecem pessoas com designação no intervalo analisado.');
  return saida.join('\n\n') + origem;
}

async function compararPublicadores(client, plano, hoje, opcoes) {
  if (!plano.outraPessoa) return 'Com quem você quer comparar ' + textoSeguro(plano.pessoa) + '? Responda, por exemplo, “E as do Carlos?”.';
  const { inicio, fim } = periodoDaAgenda(plano, hoje);
  const intervalo = daysBetween(inicio, fim);
  if (!(intervalo >= 0 && intervalo <= 62)) return 'Escolha um período de até 63 dias para comparar as designações.';
  const termos = termosDoNome(plano.parte);
  const pessoas = [];
  for (const nome of [plano.outraPessoa, plano.pessoa]) {
    const { pessoa, mensagem } = await encontrarPessoa(client, nome);
    if (!pessoa) return '**' + textoSeguro(nome) + '** · ' + mensagem;
    pessoas.push(pessoa);
  }
  if (String(pessoas[0].id) === String(pessoas[1].id)) return 'Os dois nomes correspondem ao mesmo publicador. Informe outro nome para comparar.';
  const dados = await Promise.all(pessoas.map(async pessoa => {
    const registros = await getActiveAssignments(client, { publisherId: pessoa.id, today: inicio, until: fim });
    const partes = registros.filter(item => (!plano.categoria || item.origem === plano.categoria) &&
      (!termos.length || incluiTermos(item.nome_parte, termos)));
    return { id: pessoa.id, nome: textoSeguro(nomeParaExibir(pessoa)), partes, total: partes.length };
  }));
  if (normalizar(dados[0].nome) === normalizar(dados[1].nome)) {
    dados[0].nome = textoSeguro(plano.outraPessoa);
    dados[1].nome = textoSeguro(plano.pessoa);
  }
  const [menor, maior] = [...dados].sort((a, b) => a.total - b.total);
  const diferenca = maior.total - menor.total;
  const destaque = plano.foco === 'mais' ? maior : menor;
  const resumo = !diferenca ? 'Os dois têm o mesmo número de designações.' :
    '**' + destaque.nome + '** tem ' + diferenca + (diferenca === 1 ? ' designação' : ' designações') +
    (destaque === maior ? ' a mais' : ' a menos') + ' que ' + (destaque === maior ? menor.nome : maior.nome) + '.';
  const saida = ['### Comparação de designações', [periodo(inicio, fim), plano.categoria === 'vida_ministerio' && 'Vida e Ministério',
    plano.parte && textoSeguro(plano.parte)].filter(Boolean).join(' · '), resumo,
    tabela(['Publicador', 'Designações', 'Dias distintos'], dados.map(item =>
      [item.nome, item.total, new Set(item.partes.map(parte => dateKey(parte.data_reuniao))).size]))];
  if (plano.foco === 'redistribuir') {
    if (diferenca < 2) saida.push('Uma troca entre os dois não reduziria a diferença. Recomendo manter a escala.');
    else {
      const futuras = maior.partes.filter(item => item.origem === 'vida_ministerio' && dateKey(item.data_reuniao) >= hoje);
      if (!futuras.length) saida.push('Não encontrei uma parte futura de Vida e Ministério para redistribuir nesse período.');
      else {
        const proposta = await substitutosVidaMinisterio(client, { inicio, fim }, hoje, {
          ...opcoes, redistribuir: { ids: new Set(futuras.map(item => item.id)), maior, menor },
        });
        saida.push(proposta);
      }
    }
  }
  if (inicio < hoje) saida.push('Os totais refletem a escala registrada, sem indicar comparecimento.');
  return saida.join('\n\n') + origem;
}

function periodoDaAgenda(plano, hoje) {
  const confirmacoes = plano.acao === 'confirmacoes';
  const inicio = plano.inicio || plano.fim || hoje;
  const fim = plano.fim || (plano.inicio ? inicio : addCalendarDays(inicio, confirmacoes ? 6 : 13));
  return { inicio, fim };
}

function paginaDaAgenda(itens, pagina, titulo, confirmacoes) {
  const tamanho = 200;
  const paginas = Math.ceil(itens.length / tamanho);
  const inicio = (pagina - 1) * tamanho;
  if (pagina > paginas) return { texto: 'Página indisponível. A consulta tem ' + paginas + ' página(s). Consulte a primeira novamente.' };
  const grupos = new Map();
  for (const item of itens.slice(inicio, inicio + tamanho)) {
    const campos = [formatDateBR(dateKey(item.data_reuniao)), item.categoria, item.nome_parte];
    if (confirmacoes) campos.push(responseLabels[item.resposta]);
    const chave = JSON.stringify(campos);
    if (!grupos.has(chave)) grupos.set(chave, { campos, nomes: [] });
    grupos.get(chave).nomes.push(nomeParaExibir(item));
  }
  const colunas = ['Data', 'Categoria', 'Parte ou função'];
  if (confirmacoes) colunas.push('Situação');
  colunas.push('Publicadores');
  const linhas = Array.from(grupos.values(), ({ campos, nomes }) => [...campos, nomes.join('; ')]);
  const proximaPagina = pagina < paginas ? pagina + 1 : null;
  const pessoas = new Set(itens.map(item => item.publicador_id)).size;
  const limpeza = itens.filter(item => item.origem === 'limpeza_semanal');
  const datasLimpeza = new Map();
  for (const item of limpeza) {
    const dia = formatDateBR(dateKey(item.data_reuniao));
    datasLimpeza.set(dia, (datasLimpeza.get(dia) || 0) + 1);
  }
  const divisao = limpeza.length ? ' Reuniões (' + (itens.length - limpeza.length) + ') e limpeza (' + limpeza.length +
    '). Limpeza por data — ' + [...datasLimpeza].map(([dia, n]) => dia + ' (' + n + ')').join(', ') + '.' : '';
  const resumo = 'Registros no filtro (' + itens.length + ') · Pessoas distintas (' + pessoas + '). ' +
    'Cada pessoa escalada conta por função e por data.' + divisao +
    (paginas > 1 ? '\n\nPágina ' + pagina + ' de ' + paginas + ' · registros ' + (inicio + 1) + ' a ' +
      Math.min(inicio + tamanho, itens.length) + ' de ' + itens.length + '.' : '');
  const continuar = proximaPagina ? '\n\nConsulte a página ' + proximaPagina + ' mantendo os mesmos filtros antes de responder.' : '';
  return {
    texto: [titulo, resumo, tabela(colunas, linhas)].join('\n\n') + continuar,
    paginacao: { pagina, paginas, total: itens.length, proximaPagina },
  };
}

async function consultarAgenda(client, plano, hoje, permissoes, { inicio, fim }, pagina) {
  const confirmacoes = plano.acao === 'confirmacoes';
  const intervalo = daysBetween(inicio, fim);
  if (intervalo < 0 || intervalo > 62) return 'Informe um período de até 63 dias, com a data inicial antes da final.';

  let pessoa;
  const termosParte = termosDoNome(plano.parte);
  if (!confirmacoes && !plano.categoria && !plano.pessoa && !termosParte.length && !plano.inicio && !plano.fim) {
    return 'Informe o apelido do publicador, a parte ou a data que você quer consultar.';
  }
  if (plano.pessoa) {
    const resultado = await encontrarPessoa(client, plano.pessoa);
    if (resultado.mensagem) return resultado.mensagem;
    pessoa = resultado.pessoa;
  }
  const link = isAllowed(permissoes, 'designacoes')
    ? pessoa && !confirmacoes ? `\n\n[Ver na escala](/admin/designacoes?highlight=${pessoa.id})` : origem
    : '';
  const descricao = periodo(inicio, fim);
  const ativoAPartir = inicio < hoje ? hoje : inicio;
  if (confirmacoes && fim < hoje) return 'A consulta de confirmações acompanha designações ativas, a partir de hoje.';
  const registros = await getActiveAssignments(client, { publisherId: pessoa?.id, today: confirmacoes ? ativoAPartir : inicio, until: fim });
  const vidaMinisterio = plano.categoria === 'vida_ministerio';
  const agenda = vidaMinisterio ? registros.filter(item => item.origem === 'vida_ministerio') : registros;

  if (!confirmacoes) {
    const filtrados = termosParte.length ? agenda.filter(item => incluiTermos(item.nome_parte, termosParte)) : agenda;
    const assunto = (vidaMinisterio ? ' de Vida e Ministério' : '') + (pessoa ? ' de ' + textoSeguro(nomeParaExibir(pessoa)) : '');
    if (!filtrados.length) return `Não encontrei designações${assunto} no período de ${descricao}.` + link;
    const total = filtrados.length === 1 ? '1 designação' : filtrados.length + ' designações';
    const datas = descricao + (inicio < hoje ? '. As datas passadas mostram registros da escala, sem indicar comparecimento.' : '.');
    if (pagina) return paginaDaAgenda(filtrados, pagina, '### Escala' + assunto + ' · ' + datas, false);
    const titulo = `### Designações${assunto}\n\n**${total}** · ${datas}`;
    const itens = filtrados.slice(0, limiteLinhas);
    const colunas = pessoa ? ['Data', 'Categoria', 'Parte ou função'] : ['Data', 'Categoria', 'Parte ou função', 'Publicador'];
    const linhas = itens.map(item => [formatDateBR(dateKey(item.data_reuniao)), item.categoria, item.nome_parte]);
    if (!pessoa) linhas.forEach((linha, indice) => linha.push(nomeParaExibir(itens[indice])));
    return titulo + '\n\n' +
      tabela(colunas, linhas) +
      (filtrados.length > limiteLinhas ? '\n\nMostrando as primeiras 40 designações. Reduza o período para refinar a consulta.' : '') + link;
  }

  const respostas = await withAssignmentResponses(client, agenda, { initialize: false });
  const estado = estadoResposta[plano.estado];
  const itens = respostas.filter(item => !estado || item.resposta === estado);
  const totais = ['sem_resposta', 'nao', 'sim'].map(situacao => respostas.filter(item => item.resposta === situacao).length);
  const cabecalho = `### Confirmações de designações\n\n${periodo(ativoAPartir, fim)}${pessoa ? ' · ' + textoSeguro(nomeParaExibir(pessoa)) : ''}\n\n` +
    `**${totais[0]} sem resposta · ${totais[1]} recusadas · ${totais[2]} confirmadas**`;
  if (!itens.length) return cabecalho + '\n\nNenhum registro corresponde ao filtro.' + link;
  if (pagina) return paginaDaAgenda(itens, pagina, cabecalho, true);
  const pendencias = plano.estado === 'todas' && totais[0]
    ? '\n\n**Aguardando resposta** · ' + respostas.filter(item => item.resposta === 'sem_resposta')
      .slice(0, 5).map(item => textoSeguro(nomeParaExibir(item)) + ' (' + formatDateBR(dateKey(item.data_reuniao)) + ')').join(', ') +
      (totais[0] > 5 ? ' e mais ' + (totais[0] - 5) + ' pendências.' : '.') : '';
  return cabecalho + pendencias + '\n\n' +
    tabela(['Data', 'Publicador', 'Parte ou função', 'Situação'], itens.slice(0, limiteLinhas).map(item =>
      [formatDateBR(dateKey(item.data_reuniao)), nomeParaExibir(item), item.nome_parte, responseLabels[item.resposta]])) +
    (itens.length > limiteLinhas ? '\n\nMostrando os primeiros 40 registros. Reduza o período para refinar a consulta.' : '') + link;
}

function ultimasDesignacoesVidaMinisterio(historico, hoje, calendario) {
  const porPublicador = {};
  const recentes = historico.filter(item => item.origem === 'vida_ministerio' && item.publicador_id && !item.reuniao_cancelada &&
    dateKey(item.data_reuniao) <= hoje && item.nome_parte?.trim() && !isChairmanshipPart(item.nome_parte))
    .sort((a, b) => dateKey(b.data_reuniao).localeCompare(dateKey(a.data_reuniao)));
  for (const item of recentes) {
    const partes = porPublicador[item.publicador_id] ??= [];
    if (partes.length === 3) continue;
    const data = dateKey(item.data_reuniao);
    if (withCalendarState({ data, tipo: 'Meio de Semana' }, calendario).cancelado) continue;
    partes.push({ data, parte: item.nome_parte.trim() });
  }
  return porPublicador;
}

function linhaPreviaMuse(vaga, historico) {
  const linha = '🔹 *' + textoSeguro(vaga.parte) + ' — ' + textoSeguro(vaga.nome) + '*';
  if (vaga.situacao !== 'Sugestão') return linha + ' (' + vaga.situacao + ')';
  const anteriores = historico[vaga.publicadorId] ?? [];
  const bloco = linha + '\n\n📋 _Últimas designações_\n\n';
  if (!anteriores.length) return bloco + 'Sem designações anteriores registradas.';
  return bloco + anteriores.map(item =>
    formatDateBR(item.data) + ' · ' + textoSeguro(item.parte)).join('\n');
}

// Funções de referência para o rodízio. A prévia verifica novamente o programa de cada reunião.
const funcoesDoRodizio = [
  ['presidente', 'Presidente'], ['oracao_inicial', 'Oração'], ['tesouro_0', 'Tesouros'],
  ['tesouro_1', 'Joias espirituais'], ['tesouro_2', 'Leitura da Bíblia'],
  ['ministerio_0', 'Discurso'], ['ministerio_1_1', 'Estudante'], ['ministerio_1_2', 'Ajudante'],
  ['vida_0', 'Nossa Vida Cristã'], ['vida_1_1', 'Dirigente do estudo bíblico'], ['vida_1_2', 'Leitor do estudo bíblico'],
];

function idsDasExclusoes(exclusoes) {
  return new Set(exclusoes.map(pessoa => String(pessoa.id)));
}

async function consultarRodizio(client, plano, hoje, responsavelId) {
  const dias = plano.dias ?? 365;
  if (!Number.isInteger(dias) || dias < 1 || dias > 365) return 'Escolha um intervalo de 1 a 365 dias.';
  const inicio = addCalendarDays(hoje, 1 - dias);
  const fim = addCalendarDays(hoje, 28);
  const [pessoas, regras, exclusoes, registros] = await Promise.all([
    publicadoresVidaMinisterio(client),
    lerRegrasVidaMinisterio(client, responsavelId),
    responsavelId ? listarExclusoes(client, responsavelId) : [],
    getActiveAssignments(client, { today: inicio, until: fim, origem: 'vida_ministerio' }),
  ]);
  const excluidos = idsDasExclusoes(exclusoes);
  const historico = new Map();
  for (const item of registros) {
    if (item.origem !== 'vida_ministerio' || !item.nome_parte?.trim() || isChairmanshipPart(item.nome_parte)) continue;
    const data = dateKey(item.data_reuniao);
    if (data < inicio || data > fim) continue;
    const id = String(item.publicador_id);
    const datas = historico.get(id) || {};
    if (data <= hoje && (!datas.ultima || data > datas.ultima)) datas.ultima = data;
    if (data > hoje && (!datas.proxima || data < datas.proxima)) datas.proxima = data;
    historico.set(id, datas);
  }
  const lista = [];
  for (const pessoa of pessoas.rows) {
    const id = String(pessoa.id);
    if (excluidos.has(id)) continue;
    const { ultima, proxima } = historico.get(id) || {};
    if ((plano.semParte && ultima) || (plano.semProxima && proxima)) continue;
    const funcoes = funcoesDoRodizio.filter(([slot, titulo]) => isEligibleForLifeMinistrySlot(pessoa, slot, titulo, regras));
    if (!funcoes.length) continue;
    lista.push({ nome: nomeParaExibir(pessoa), ultima, proxima, exemplos: funcoes.slice(0, 2).map(([, titulo]) => titulo).join(', ') });
  }
  lista.sort((a, b) => (a.ultima || '').localeCompare(b.ultima || '') ||
    Number(Boolean(a.proxima)) - Number(Boolean(b.proxima)) || a.nome.localeCompare(b.nome, 'pt-BR'));
  const semRegistro = lista.filter(item => !item.ultima).length;
  const filtros = [plano.semParte && 'sem parte no período', plano.semProxima && 'sem parte nos próximos 28 dias'].filter(Boolean);
  const saida = ['### Rodízio de Vida e Ministério', periodo(inicio, hoje) + (filtros.length ? ' · ' + filtros.join(' e ') : '')];
  if (!lista.length) return saida.join('\n\n') + '\n\nNenhum publicador elegível corresponde aos filtros.' + origem;
  saida.push('**' + semRegistro + ' de ' + lista.length + '** sem designação registrada no período. A lista começa por quem não tem registro, seguido de quem recebeu uma parte há mais tempo.');
  const linhas = lista.slice(0, limiteLinhas).map(({ nome, ultima, proxima, exemplos }) => [
    nome, ultima ? formatDateBR(ultima) + ' (' + daysBetween(ultima, hoje) + ' d)' : 'Sem registro',
    proxima ? formatDateBR(proxima) : '—', exemplos,
  ]);
  saida.push(tabela(['Publicador', 'Última parte', 'Próximos 28 dias', 'Exemplos de funções'], linhas));
  if (lista.length > limiteLinhas) saida.push('Mostrando os primeiros 40 de ' + lista.length + '.');
  const prioritarios = lista.filter(item => !item.proxima).slice(0, 3);
  if (prioritarios.length) saida.push('**Para avaliar na próxima escala** · ' + prioritarios.map(item => textoSeguro(item.nome)).join(', ') +
    '. Levei em conta a data da última parte e a ausência de outra nos próximos 28 dias.');
  saida.push('As funções seguem as regras cadastradas. A prévia verifica o programa e o intervalo entre partes. A escala não comprova presença.');
  return saida.join('\n\n') + origem;
}

function publicadoresVidaMinisterio(client) {
  return client.query(`SELECT p.id, p.nome_completo, p.nome_chamado, p.sexo, p.privilegios, p.designacoes, g.nome_grupo
      FROM publicadores p LEFT JOIN grupos g ON p.grupo_id = g.id
      WHERE g.id IS NULL OR g.ativo = TRUE ORDER BY p.nome_completo, p.id`);
}

async function simularVidaMinisterio(client, plano, hoje, { bloquearReunioes = false, responsavelId, somenteLeitura = false, proporEscala = false } = {}) {
  const intervalo = plano.inicio && plano.fim && (somenteLeitura || plano.inicio !== plano.fim);
  const inicio = intervalo ? plano.inicio : calendarWeekStart(plano.inicio || plano.fim || hoje);
  const fim = intervalo ? plano.fim : addCalendarDays(inicio, 6);
  const duracao = daysBetween(inicio, fim);
  if (duracao < 0 || duracao > 365) return 'Informe um período de até 366 dias, com a data inicial antes da final.' + origem;
  if (fim < hoje) return 'Escolha um período atual ou futuro para sugerir Vida e Ministério.' + origem;

  const semana = periodo(inicio, fim);
  const [reunioes, calendario, regras] = await Promise.all([
    client.query(`SELECT r.id, r.data, r.tipo, r.cancelada, r.motivo_cancelamento, d.dados_json
      FROM reunioes_registro r
      LEFT JOIN reunioes_dados d ON d.data_reuniao = r.data AND (d.reuniao_id IS NULL OR d.reuniao_id = r.id)
      WHERE r.tipo = 'Meio de Semana' AND r.data BETWEEN $1::date AND $2::date
      ORDER BY r.data, r.id ${bloquearReunioes ? 'FOR UPDATE OF r' : ''}`, [inicio, fim]),
    getCalendarContext(client),
    lerRegrasVidaMinisterio(client, responsavelId, { somenteLeitura }),
  ]);
  const estadoReunioes = reunioes.rows.map(reuniao => withCalendarState(reuniao, calendario))
    .filter(reuniao => reuniao.data >= hoje)
    .sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
  const ativas = estadoReunioes.filter(reuniao => !reuniao.cancelado);
  const cancelamentos = cancelamentosDoPeriodo(estadoReunioes, calendario, inicio, fim, hoje);
  if (!ativas.length) {
    return `Não encontrei reuniões ativas de Vida e Ministério de ${semana}.` +
      (cancelamentos.length ? mostrarCancelamentos(cancelamentos) : '') + origem;
  }
  const programadas = ativas.filter(({ dados_json: dados }) =>
    dados && ['treasures', 'ministry', 'living'].some(secao => Array.isArray(dados[secao]) && dados[secao].length));
  if (!programadas.length) {
    return `O período de ${semana} ainda está sem programação de Vida e Ministério no sistema. Importe o programa na tela de Designações para gerar a simulação.` + origem;
  }

  const [publicadores, gravadas, historico, excluidos, mecanicos] = await Promise.all([
    publicadoresVidaMinisterio(client),
    client.query(`SELECT d.id, d.data_reuniao, d.nome_parte, p.id AS publicador_id, p.nome_completo, p.nome_chamado
      FROM designacoes_reuniao d JOIN publicadores p ON p.id = d.publicador_id
      WHERE d.data_reuniao = ANY($1::date[]) ORDER BY d.id`, [programadas.map(reuniao => reuniao.data)]),
    getPublisherAssignments(client, {
      origem: 'vida_ministerio',
      includeMeetingStatus: somenteLeitura || !bloquearReunioes,
      until: addCalendarDays(calendarWeekStart(fim), regras?.intervalo ? 13 : 6),
    }),
    responsavelId ? listarExclusoes(client, responsavelId) : [],
    somenteLeitura ? client.query(`SELECT rp.reuniao_id, rp.publicador_id FROM reunioes_privilegios rp
      JOIN privilegios_tipos t ON t.id=rp.privilegio_tipo_id AND t.ativo
      WHERE rp.reuniao_id=ANY($1::int[])`, [programadas.map(r => r.id)]) : { rows: [] },
  ]);
  const bloqueados = idsDasExclusoes(excluidos);
  const candidatos = publicadores.rows.filter(pessoa => !bloqueados.has(String(pessoa.id)));
  const porId = new Map(candidatos.map(pessoa => [pessoa.id, pessoa]));
  const simulatedHistory = historico.filter(item => item.origem === 'vida_ministerio');
  const semanasVida = {};
  for (const item of simulatedHistory) {
    const sem = calendarWeekStart(dateKey(item.data_reuniao));
    (semanasVida[sem] ??= new Set()).add(String(item.publicador_id));
  }

  const vagas = [];
  const ocupados = {};
  const elegiveis = {};
  const motivos = {};
  // O histórico exibido vem das atribuições reais, sem incluir a simulação do mês.
  const anteriores = somenteLeitura && !bloquearReunioes
    ? ultimasDesignacoesVidaMinisterio(historico, hoje, calendario) : null;
  const tabelas = programadas.map(reuniao => {
    const schedule = reuniao.dados_json;
    const sem = calendarWeekStart(reuniao.data);
    const gravadasDaReuniao = gravadas.rows.filter(item => dateKey(item.data_reuniao) === reuniao.data);
    const externas = (schedule.participantes_externos || []).map(item => [item.parte_id, item]);
    const salvas = new Map([...externas, ...matchLifeMinistrySlots(schedule, gravadasDaReuniao)]);
    const existing = Object.fromEntries([...salvas].map(([vaga, item]) => [vaga, item.nome_completo]));
    const adjacentUsed = new Set();
    if (regras?.intervalo) {
      for (const dias of [-7, 7]) {
        for (const id of semanasVida[addCalendarDays(sem, dias)] || []) adjacentUsed.add(id);
      }
    }
    const escolhidos = new Map();
    const emPrivilegios = new Set(mecanicos.rows.filter(m => m.reuniao_id === reuniao.id).map(m => m.publicador_id));
    const sugestoes = suggestLifeMinistryAssignments({
      schedule,
      publishers: candidatos.filter(p => !emPrivilegios.has(p.id)),
      history: simulatedHistory,
      existing,
      random: () => 0,
      regras,
      adjacentUsed,
      priorizarPartesRestritas: true,
      aoSugerir: (slot, criterio) => {
        escolhidos.set(slot, criterio.publicadorId);
        if (!bloquearReunioes) motivos[reuniao.id + ':' + slot] = criterio;
      },
    });
    const usadosNaSemana = new Set(gravadasDaReuniao.map(item => String(item.publicador_id)));
    const entradas = Object.entries(getPartTitles(schedule))
      .filter(([vaga, titulo]) => (vaga !== 'ajudante' || sugestoes[vaga]) && titulo && !isChairmanshipPart(titulo));

    const linhas = entradas.map(([vaga, titulo]) => {
      const atual = salvas.get(vaga);
      const candidato = porId.get(escolhidos.get(vaga));
      const pessoaSugerida = candidato && isEligibleForLifeMinistrySlot(candidato, vaga, titulo, regras) ? candidato : null;
      const papel = /^ministerio_\d+_[12]$/.test(vaga) ? (vaga.endsWith('_1') ? ' · Estudante' : ' · Ajudante')
        : /^vida_\d+_[12]$/.test(vaga) ? (vaga.endsWith('_1') ? ' · Dirigente' : ' · Leitor') : '';
      const parte = titulo + papel;
      const situacao = atual ? 'Já na escala' : pessoaSugerida ? 'Sugestão' : 'Sem candidato';
      const nomeExibicao = atual ? nomeParaExibir(atual) : pessoaSugerida ? nomeParaExibir(pessoaSugerida) : '—';

      const registro = {
        reuniaoId: reuniao.id,
        data: reuniao.data,
        slot: vaga,
        parte,
        requisito: requisitoParaParteVidaMinisterio(vaga, titulo, regras),
        publicadorId: atual?.publicador_id ?? pessoaSugerida?.id ?? null,
        nome: nomeExibicao,
        situacao,
      };
      vagas.push(registro);
      if (situacao === 'Sugestão') {
        if (!somenteLeitura) elegiveis[`${reuniao.id}:${vaga}`] = candidatos
          .filter(pessoa => isEligibleForLifeMinistrySlot(pessoa, vaga, titulo, regras))
          .map(pessoa => pessoa.id);
        simulatedHistory.push({
          origem: 'vida_ministerio',
          nome_completo: pessoaSugerida.nome_completo,
          publicador_id: pessoaSugerida.id,
          data_reuniao: reuniao.data,
          nome_parte: titulo,
        });
        (semanasVida[sem] ??= new Set()).add(String(pessoaSugerida.id));
      }
      if (anteriores) return linhaPreviaMuse(registro, anteriores);
      return [parte, nomeExibicao, situacao];
    });
    ocupados[sem] = [...usadosNaSemana];
    const titulo = 'Reunião de ' + formatDateBR(reuniao.data);
    const cabecalho = (anteriores ? '📅 *' + titulo + '*' : '#### ' + titulo) + '\n\n';
    return cabecalho + (anteriores ? linhas.join('\n\n') : tabela(['Parte ou função', 'Publicador', 'Situação'], linhas));
  });

  const semPrograma = ativas.filter(reuniao => !programadas.includes(reuniao));
  const avisoSemPrograma = semPrograma.length
    ? '\n\nReuniões sem programação importada: ' + semPrograma.map(item => formatDateBR(item.data)).join(', ') + '.'
    : '';
  const sugestoes = vagas.filter(vaga => vaga.situacao === 'Sugestão');
  const texto = (anteriores ? '' : '### ') + `Prévia de Vida e Ministério\n\n${semana}\n\n` + tabelas.join('\n\n') +
    mostrarCancelamentos(cancelamentos) + avisoSemPrograma +
    (sugestoes.length
      ? '\n\nAs novas sugestões precisam de confirmação para entrar na escala.'
      : '\n\nNenhuma atribuição nova foi sugerida.') + origem;
  if (somenteLeitura) return {
    texto, datas: programadas.map(r => r.data),
    ...(proporEscala && sugestoes.length && { previa: { inicio, fim, vagas, cancelamentos, avisoSemPrograma } }),
  };
  if (!sugestoes.length) return { texto, previa: null };

  const idsEditaveis = new Set(Object.values(elegiveis).flat());
  const publicadoresParaEdicao = candidatos.filter(pessoa => idsEditaveis.has(pessoa.id)).map(pessoa => ({
    id: pessoa.id,
    nome: nomeParaExibir(pessoa),
    sexo: pessoa.sexo,
    privilegios: pessoa.privilegios || [],
    excluido: false,
  })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.id - b.id);

  return {
    texto,
    previa: { tipo: 'vida_ministerio', inicio, fim, vagas, ...(cancelamentos.length && { cancelamentos }) },
    edicao: {
      ocupados,
      elegiveis,
      publicadores: publicadoresParaEdicao,
      ...(!bloquearReunioes && { motivos, historicoPorPublicador: ultimasDesignacoesVidaMinisterio(historico, hoje, calendario) }),
      ...(regras?.intervalo && {
        semanasVidaMinisterio: Object.fromEntries(Object.entries(semanasVida).map(([sem, ids]) => [sem, [...ids]])),
      }),
    },
  };
}

function responderSubstituicao({ candidatos, vaga, pedido, cabecalho, link, excecao = false, semCandidatos }) {
  const aviso = excecao ? '\n\nA regra de não repetir em semanas consecutivas bloqueia os candidatos livres nesta semana.' : '';
  const rodape = '\n\nConfira a disponibilidade antes de alterar a escala.' + link;
  if (pedido?.tipo === 'alternativas') {
    const idsExibidos = new Set(pedido.candidatosExibidos ?? []);
    const nomesExibidos = new Set((pedido.nomesExibidos ?? []).map(normalizarEscolhaSubstituto));
    const alternativas = candidatos.filter(candidato => !idsExibidos.has(candidato.id) &&
      !nomesExibidos.has(normalizarEscolhaSubstituto(candidato.nome))).slice(0, 5);
    if (!alternativas.length) return cabecalho + '\n\n' + (candidatos.length
      ? 'Todos os candidatos disponíveis já apareceram nesta conversa. Você pode escolher um dos nomes anteriores.'
      : semCandidatos) + link;
    return {
      texto: cabecalho + aviso + '\n\n' + tabela(['Candidato', 'Última designação registrada'],
        alternativas.map(item => [item.nome, item.ultima_designacao ? formatDateBR(item.ultima_designacao) : 'Sem registro anterior'])) +
        '\n\nDigite o nome de um candidato. O primeiro nome basta se identificar uma só pessoa.' + rodape,
      excecao,
      alternativas: alternativas.map(item => item.nome),
      candidatosExibidos: alternativas.map(item => item.id),
    };
  }
  let encontrados = candidatos;
  if (pedido?.publicadorId !== undefined) {
    encontrados = candidatos.filter(candidato => candidato.id === pedido.publicadorId);
  } else if (pedido?.tipo === 'escolher') {
    const nomes = candidato => [candidato.nome, candidato.nome_completo].filter(Boolean).map(normalizarEscolhaSubstituto);
    encontrados = candidatos.filter(candidato => nomes(candidato).includes(pedido.nome));
    if (!encontrados.length) encontrados = candidatos.filter(candidato => nomes(candidato).some(nome => nome.startsWith(pedido.nome + ' ')));
    if (encontrados.length > 1) {
      const alternativas = encontrados.map(candidato => candidato.nome_completo || candidato.nome);
      return { alternativas, texto: cabecalho + '\n\nEncontrei mais de um publicador com esse nome. Informe o nome completo de quem você escolheu.\n\n' +
        alternativas.map(nome => '- ' + textoSeguro(nome)).join('\n') + link };
    }
  }
  const [candidato] = encontrados;
  if (!candidato) {
    const motivo = pedido?.tipo === 'escolher'
      ? 'Esse publicador não está entre os candidatos disponíveis para a designação. Peça outras opções.' : semCandidatos;
    return cabecalho + '\n\n' + motivo + link;
  }
  const escolha = pedido?.tipo === 'escolher' ? 'Publicador escolhido' : 'Sugestão';
  const texto = excecao
    ? `Se você autorizar uma exceção para esta reunião, **${textoSeguro(candidato.nome)}** é ${pedido?.tipo === 'escolher' ? 'o publicador escolhido' : 'a primeira opção'}.`
    : `${escolha}: **${textoSeguro(candidato.nome)}**.`;
  return { texto: cabecalho + aviso + '\n\n' + texto + rodape,
    substituicao: { ...vaga, publicadorId: candidato.id, nome: candidato.nome, excecao } };
}

async function substitutosVidaMinisterio(client, plano, hoje, { responsavelId, designacaoRecusada, pedidoSubstituicao, redistribuir, somenteLeitura }) {
  const inicio = plano.inicio || hoje;
  const fim = plano.fim || (plano.inicio ? plano.inicio : addCalendarDays(inicio, 13));
  const duracao = daysBetween(inicio, fim);
  if (duracao < 0 || duracao > 62) return 'Informe um período de até 63 dias para buscar substitutos.' + origem;
  if (fim < hoje) return 'Escolha uma data atual ou futura para buscar substitutos.' + origem;
  const termosParte = termosDoNome(plano.privilegio || plano.parte);
  if (!redistribuir && !termosParte.length) return 'Qual parte de Vida e Ministério precisa de um substituto?' + origem;

  const [reunioes, calendario, regras] = await Promise.all([
    client.query(`SELECT r.id, r.data, r.tipo, r.cancelada, r.motivo_cancelamento, d.dados_json
      FROM reunioes_registro r
      LEFT JOIN reunioes_dados d ON d.data_reuniao = r.data AND (d.reuniao_id IS NULL OR d.reuniao_id = r.id)
      WHERE r.tipo = 'Meio de Semana' AND r.data BETWEEN $1::date AND $2::date
      ORDER BY r.data, r.id`, [inicio, fim]),
    getCalendarContext(client),
    lerRegrasVidaMinisterio(client, responsavelId, { somenteLeitura }),
  ]);
  const programadas = reunioes.rows
    .map(reuniao => withCalendarState(reuniao, calendario))
    .filter(reuniao => !reuniao.cancelado && reuniao.data >= hoje && reuniao.dados_json &&
      (!designacaoRecusada?.reuniao_id || String(reuniao.id) === String(designacaoRecusada.reuniao_id)));
  if (!programadas.length) {
    return `Não encontrei reuniões de Vida e Ministério com programação importada entre ${periodo(inicio, fim)}.` + origem;
  }

  const [publicadores, gravadas, historico, excluidos, regraDeSubstituicao] = await Promise.all([
    client.query(`SELECT p.id, p.nome_completo, p.nome_chamado, p.sexo, p.privilegios, p.designacoes, g.nome_grupo
      FROM publicadores p LEFT JOIN grupos g ON p.grupo_id = g.id
      WHERE g.id IS NULL OR g.ativo = TRUE ORDER BY p.nome_completo, p.id`),
    client.query(`SELECT d.id, d.data_reuniao, d.nome_parte, d.reuniao_id, p.id AS publicador_id, p.nome_completo, p.nome_chamado
      FROM designacoes_reuniao d JOIN publicadores p ON p.id = d.publicador_id
      WHERE d.data_reuniao = ANY($1::date[]) ORDER BY d.id`, [programadas.map(reuniao => reuniao.data)]),
    getPublisherAssignments(client, {
      origem: 'vida_ministerio',
      until: addCalendarDays(calendarWeekStart(fim), regras?.intervalo ? 13 : 6),
      includeMeetingStatus: true,
    }),
    responsavelId ? listarExclusoes(client, responsavelId) : [],
    responsavelId ? lerRegraDeSubstituicao(client, responsavelId) : null,
  ]);
  const bloqueados = idsDasExclusoes(excluidos);
  const candidatosDisponiveis = publicadores.rows.filter(pessoa => !bloqueados.has(String(pessoa.id)));
  const termosPessoa = termosDoNome(plano.pessoa);

  let vagas = [];
  for (const reuniao of programadas) {
    const schedule = reuniao.dados_json;
    const gravadasDaReuniao = gravadas.rows.filter(item => dateKey(item.data_reuniao) === reuniao.data &&
      (!item.reuniao_id || String(item.reuniao_id) === String(reuniao.id)));
    const externas = (schedule.participantes_externos || []).map(item => [item.parte_id, item]);
    const salvas = new Map([...externas, ...matchLifeMinistrySlots(schedule, gravadasDaReuniao)]);
    for (const [slot, titulo] of Object.entries(getPartTitles(schedule))) {
      if (!titulo || isChairmanshipPart(titulo) || slot === 'ajudante') continue;
      const papel = /^ministerio_\d+_[12]$/.test(slot) ? (slot.endsWith('_1') ? 'estudante' : 'ajudante')
        : /^vida_\d+_[12]$/.test(slot) ? (slot.endsWith('_1') ? 'dirigente' : 'leitor') : '';
      const rotulo = papel ? `${titulo} · ${papel}` : titulo;
      const atual = salvas.get(slot);
      if (redistribuir) {
        if (!atual || !redistribuir.ids.has('vida-' + atual.id) || String(atual.publicador_id) !== String(redistribuir.maior.id)) continue;
      } else if (designacaoRecusada) {
        if (!atual || `vida-${atual.id}` !== designacaoRecusada.id || String(atual.publicador_id) !== String(designacaoRecusada.publicador_id)) continue;
      } else {
        if (!incluiTermos(rotulo, termosParte)) continue;
        if (termosPessoa.length && (!atual || !incluiTermos(`${atual.nome_completo} ${atual.nome_chamado || ''}`, termosPessoa))) continue;
      }
      vagas.push({ reuniao, schedule, salvas, slot, titulo, rotulo, atual });
    }
  }

  let partesRecentes = [];
  if (regraDeSubstituicao?.mesesRecentes) {
    const periodo = periodoRecenteDeSubstituicao(hoje, regraDeSubstituicao.mesesRecentes);
    partesRecentes = await withAssignmentResponses(client, historico.filter(item => {
      const data = dateKey(item.data_reuniao);
      return item.origem === 'vida_ministerio' && !item.reuniao_cancelada && data >= periodo.inicio && data < periodo.ate;
    }), { initialize: false });
  }

  function candidatosDaVaga({ reuniao, salvas, slot, titulo }) {
    const presidente = salvas.get('presidente');
    const escolhaExplicita = pedidoSubstituicao?.tipo === 'escolher' || pedidoSubstituicao?.publicadorId != null;
    // Na escolha e na revalidação, o presidente pode também fazer a oração inicial.
    // Só desconsidere as tarefas da presidência dele. As demais ocupações continuam bloqueando.
    const acumular = slot === 'oracao_inicial' && escolhaExplicita && presidente?.publicador_id != null;
    const tarefasPresidencia = ['presidente', ...chairmanshipSlots];
    const existing = Object.fromEntries([...salvas]
      .filter(([chave, item]) => !(acumular && tarefasPresidencia.includes(chave) &&
        String(item.publicador_id) === String(presidente.publicador_id)))
      .map(([chave, item]) => [chave, item.nome_completo]));
    const sem = calendarWeekStart(reuniao.data);
    const adjacentUsed = new Set();
    if (regras?.intervalo) {
      for (const item of historico) {
        if (item.origem !== 'vida_ministerio') continue;
        const itemSem = calendarWeekStart(dateKey(item.data_reuniao));
        if (itemSem === addCalendarDays(sem, -7) || itemSem === addCalendarDays(sem, 7)) adjacentUsed.add(String(item.publicador_id));
      }
    }
    return ordenarCandidatosDeSubstituicao(rankLifeMinistryCandidates({
      slot, partTitle: titulo, publishers: candidatosDisponiveis,
      history: historico.filter(item => item.origem === 'vida_ministerio' && dateKey(item.data_reuniao) < reuniao.data),
      existing, regras, adjacentUsed,
    }), regraDeSubstituicao, partesRecentes);
  }

  if (redistribuir) {
    const { maior, menor } = redistribuir;
    for (const vaga of vagas) {
      const semana = calendarWeekStart(vaga.reuniao.data);
      if (historico.some(item => String(item.publicador_id) === String(menor.id) &&
        calendarWeekStart(dateKey(item.data_reuniao)) === semana)) continue;
      const candidatos = candidatosDaVaga(vaga);
      if (String(candidatos[0]?.id) !== String(menor.id)) continue;
      return '**Sugestão para revisão** · ' + formatDateBR(vaga.reuniao.data) + ' · ' + textoSeguro(vaga.rotulo) +
        '\n\n' + menor.nome + ' pode assumir a parte de ' + maior.nome + ' pelos critérios do rodízio. ' +
        'Os totais passariam para ' + (menor.total + 1) + ' e ' + (maior.total - 1) +
        ', respectivamente. Confira a disponibilidade antes de alterar a escala. Nenhuma troca foi salva.';
    }
    return 'Não encontrei uma troca entre os dois que respeite as regras, as exclusões e a ordem de prioridade de Vida e Ministério.';
  }
  if (!vagas.length) return 'Não encontrei essa parte de Vida e Ministério para o período informado.' + origem;
  if (vagas.length > 1) {
    return 'Encontrei mais de uma opção. Informe a data da reunião e o nome exato da parte.\n\n' +
      tabela(['Data', 'Parte'], vagas.slice(0, 12).map(item => [formatDateBR(item.reuniao.data), item.rotulo])) + origem;
  }

  const { reuniao, slot, rotulo, titulo } = vagas[0];
  const candidatos = candidatosDaVaga(vagas[0]);
  const requisito = requisitoParaParteVidaMinisterio(slot, titulo, regras);
  const cabecalho = `### Substitutos para ${textoSeguro(rotulo)}\n\n${formatDateBR(reuniao.data)}` +
    (requisito ? '\n\nRequisito da parte — ' + textoSeguro(requisito) + '.' : '');
  const semCandidatos = 'Não encontrei candidatos disponíveis para essa parte com as regras da escala.';
  if (designacaoRecusada) {
    const resultado = responderSubstituicao({ candidatos, vaga: { reuniaoId: reuniao.id, slot }, pedido: pedidoSubstituicao,
      cabecalho, link: origem, semCandidatos });
    const resposta = { ...(typeof resultado === 'string' ? { texto: resultado } : resultado), requisito };
    if (slot === 'presidente' && resposta.substituicao) {
      resposta.texto += '\n\nA troca de presidente também atribui ao substituto os comentários iniciais, os comentários finais e o cântico do meio. As orações permanecem como estão.';
    }
    return resposta;
  }
  if (!candidatos.length) return cabecalho + '\n\n' + semCandidatos + origem;
  return cabecalho + '\n\n' +
    tabela(['Ordem', 'Candidato', 'Última designação registrada'], candidatos.slice(0, 5).map((item, indice) =>
      [indice + 1, item.nome, item.ultima_designacao ? formatDateBR(item.ultima_designacao) : 'Sem registro anterior'])) +
    '\n\nConfira a disponibilidade antes de alterar a escala.' + origem;
}

function cancelamentosDoPeriodo(reunioes, calendario, inicio, fim, hoje) {
  const canceladas = reunioes.filter(reuniao => reuniao.cancelado);
  const datasRegistradas = new Set(reunioes.map(reuniao => reuniao.data));
  const diaDaSemana = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'UTC' });
  if (calendario.configs?.size && calendario.events?.length) {
    for (let data = inicio < hoje ? hoje : inicio; data <= fim; data = addCalendarDays(data, 1)) {
      if (datasRegistradas.has(data)) continue;
      const config = calendario.configs.get(data.slice(0, 4));
      if (!config) continue;
      const dia = normalizar(diaDaSemana.format(new Date(data + 'T12:00:00Z')));
      const tipo = dia === normalizar(config.dia_meio_semana) ? 'Meio de Semana'
        : dia === normalizar(config.dia_fim_semana) ? 'Fim de Semana' : null;
      if (!tipo) continue;
      const estado = withCalendarState({ data, tipo }, calendario);
      if (estado.cancelado) canceladas.push(estado);
    }
  }
  return canceladas.map(reuniao => ({
    data: reuniao.data, tipo: reuniao.tipo, motivo: reuniao.motivo_cancelamento || 'Reunião cancelada.',
  })).sort((a, b) => a.data.localeCompare(b.data) || a.tipo.localeCompare(b.tipo));
}

function mostrarCancelamentos(cancelamentos) {
  if (!cancelamentos.length) return '';
  return '\n\n' + cancelamentos.map(item => `- **${formatDateBR(item.data)} · Sem reunião** — ${textoSeguro(item.motivo)}`).join('\n');
}

async function consultarPrivilegios(client, plano, hoje, permissoes, { bloquearReunioes, responsavelId, designacaoRecusada, pedidoSubstituicao }) {
  const intervalo = plano.inicio && plano.fim && plano.inicio !== plano.fim;
  const individual = plano.acao === 'privilegios' && Boolean(plano.pessoa);
  const inicio = individual ? plano.inicio || plano.fim || hoje : intervalo ? plano.inicio : calendarWeekStart(plano.inicio || plano.fim || hoje);
  const fim = individual ? plano.fim || plano.inicio || addCalendarDays(inicio, 13) : intervalo ? plano.fim : addCalendarDays(inicio, 6);
  const link = isAllowed(permissoes, 'designacoes') ? linkPrivilegios : '';
  const duracao = daysBetween(inicio, fim);
  if (duracao < 0 || duracao > 365) return 'Informe um período de até 366 dias, com a data inicial antes da final.' + link;
  if (individual) return consultarPrivilegiosDaPessoa(client, plano, inicio, fim, link);
  if (fim < hoje) return 'Escolha um período atual ou futuro para sugerir privilégios.' + link;

  const [reunioes, calendario, tipos, regras] = await Promise.all([
    client.query(`SELECT id, data, tipo, cancelada, motivo_cancelamento FROM reunioes_registro
      WHERE data BETWEEN $1::date AND $2::date ORDER BY id ${bloquearReunioes ? 'FOR UPDATE' : ''}`, [inicio, fim]),
    getCalendarContext(client),
    client.query('SELECT id, nome, ativo, ordem FROM privilegios_tipos WHERE ativo = TRUE ORDER BY ordem, id'),
    lerRegrasMecanicas(client, responsavelId),
  ]);
  const estadoReunioes = reunioes.rows.map(item => withCalendarState(item, calendario))
    .filter(item => item.data >= hoje)
    .sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
  const meetings = estadoReunioes.filter(item => !item.cancelado);
  const cancelamentos = cancelamentosDoPeriodo(estadoReunioes, calendario, inicio, fim, hoje);
  if (!meetings.length) {
    const mensagem = `Não encontrei reuniões ativas no calendário entre ${periodo(inicio, fim)}.`;
    return mensagem + (cancelamentos.length ? mostrarCancelamentos(cancelamentos) : ' Confira se as reuniões do período já foram geradas.') + link;
  }
  if (!tipos.rows.length) return 'Não há privilégios mecânicos ativos cadastrados.' + link;

  let slots;
  if (plano.acao === 'substitutos') {
    const termos = termosDoNome(plano.privilegio);
    if (!termos.length) return 'Qual privilégio precisa de um substituto?' + link;
    const exatos = tipos.rows.filter(tipo => normalizar(tipo.nome) === normalizar(plano.privilegio));
    const encontrados = exatos.length ? exatos : tipos.rows.filter(tipo => incluiTermos(tipo.nome, termos));
    if (!encontrados.length) return 'Não encontrei esse privilégio ativo. Informe o nome usado na escala.' + link;
    slots = meetings.filter(reuniao => (!plano.inicio || reuniao.data >= plano.inicio) && (!plano.fim || reuniao.data <= plano.fim)
      && (!designacaoRecusada || String(reuniao.id) === String(designacaoRecusada.reuniao_id)))
      .flatMap(reuniao => encontrados.filter(tipo => isMechanicalTypeApplicable(tipo, reuniao, regras)).map(tipo => ({ reuniao, tipo })));
    if (!slots.length) return 'Esse privilégio não está previsto para as reuniões ativas no período informado.' + link;
  }

  const ids = meetings.map(reuniao => reuniao.id);
  const [publicadores, gravadas, history, excluidos, regraDeSubstituicao] = await Promise.all([
    listarPublicadoresMecanicos(client),
    client.query(`SELECT rp.id, rp.reuniao_id, rp.privilegio_tipo_id AS tipo_id, rp.publicador_id, p.nome_completo, p.nome_chamado
      FROM reunioes_privilegios rp JOIN publicadores p ON p.id = rp.publicador_id
      WHERE rp.reuniao_id = ANY($1::int[])`, [ids]),
    getPublisherAssignments(client, {
      origem: 'privilegios_mecanicos', until: addCalendarDays(calendarWeekStart(fim), regras?.intervalo ? 13 : 6),
    }),
    responsavelId ? listarExclusoes(client, responsavelId) : [],
    slots && responsavelId ? lerRegraDeSubstituicao(client, responsavelId) : null,
  ]);
  const idsExcluidos = idsDasExclusoes(excluidos);
  const candidatosDisponiveis = publicadores.filter(pessoa => !idsExcluidos.has(String(pessoa.id)));
  const gravadaPorVaga = new Map(gravadas.rows.map(item => [`${item.reuniao_id}:${item.tipo_id}`, item]));

  if (slots) {
    const termos = termosDoNome(plano.pessoa);
    if (designacaoRecusada) {
      slots = slots.filter(({ reuniao, tipo }) => {
        const atual = gravadaPorVaga.get(`${reuniao.id}:${tipo.id}`);
        return atual && `mecanico-${atual.id}` === designacaoRecusada.id && String(atual.publicador_id) === String(designacaoRecusada.publicador_id);
      });
    } else if (termos.length) {
      const atuais = slots.map(({ reuniao, tipo }) => gravadaPorVaga.get(`${reuniao.id}:${tipo.id}`))
        .filter(pessoa => pessoa && incluiTermos(`${pessoa.nome_completo} ${pessoa.nome_chamado || ''}`, termos));
      const pessoas = new Set(priorizarApelido(atuais, plano.pessoa).map(pessoa => pessoa.publicador_id));
      slots = slots.filter(({ reuniao, tipo }) => pessoas.has(gravadaPorVaga.get(`${reuniao.id}:${tipo.id}`)?.publicador_id));
    }
    if (!slots.length) return 'Não encontrei essa pessoa designada para o privilégio e período informados.' + link;
    if (slots.length > 1) {
      return 'Encontrei mais de uma opção. Informe a data da reunião e o nome exato do privilégio.' + '\n\n' +
        tabela(['Data', 'Privilégio'], slots.slice(0, 12).map(({ reuniao, tipo }) => [formatDateBR(reuniao.data), tipo.nome])) + link;
    }
    const { reuniao, tipo } = slots[0];
    const criterios = {
      meeting: reuniao, type: tipo, publishers: candidatosDisponiveis, history, assignments: gravadas.rows, regras,
    };
    const candidatos = ordenarCandidatosDeSubstituicao(rankMechanicalCandidates(criterios), regraDeSubstituicao);
    const titulo = `### Substitutos para ${textoSeguro(tipo.nome)}\n\n${formatDateBR(reuniao.data)}`;
    const semCandidatos = 'Não encontrei candidatos disponíveis para esse privilégio com as regras da escala.';
    if (designacaoRecusada) {
      const alternativas = !candidatos.length && regras?.intervalo
        ? ordenarCandidatosDeSubstituicao(rankMechanicalCandidates({ ...criterios, regras: { ...regras, intervalo: false } }), regraDeSubstituicao) : [];
      return responderSubstituicao({ candidatos: candidatos.length ? candidatos : alternativas,
        vaga: { reuniaoId: reuniao.id, tipoId: tipo.id }, pedido: pedidoSubstituicao,
        cabecalho: titulo, link, excecao: alternativas.length > 0, semCandidatos });
    }
    if (!candidatos.length) return titulo + '\n\n' + semCandidatos + link;
    return titulo + '\n\n' +
      tabela(['Ordem', 'Candidato', 'Última designação registrada'], candidatos.slice(0, 5).map((item, indice) =>
        [indice + 1, item.nome, item.ultima_designacao ? formatDateBR(item.ultima_designacao) : 'Sem registro anterior'])) +
      '\n\nConfira a disponibilidade antes de alterar a escala.' + link;
  }

  const atribuicoes = suggestMechanicalAssignmentsByWeek({
    meetings, types: tipos.rows, publishers: candidatosDisponiveis, history, assignments: gravadas.rows, regras,
  });
  const nomes = new Map(publicadores.map(p => [p.id, nomeParaExibir(p)]));
  const propostas = new Map(atribuicoes.map(item => [`${item.reuniao_id}:${item.tipo_id}`, item]));
  const vagas = meetings.flatMap(reuniao => tipos.rows.filter(tipo => isMechanicalTypeApplicable(tipo, reuniao, regras) ||
    gravadaPorVaga.has(`${reuniao.id}:${tipo.id}`)).map(tipo => {
    const chave = `${reuniao.id}:${tipo.id}`;
    const salvo = gravadaPorVaga.get(chave);
    const proposta = propostas.get(chave);
    const publicadorId = salvo?.publicador_id ?? proposta?.publicador_id ?? null;
    return {
      reuniaoId: reuniao.id, tipoId: tipo.id, publicadorId, data: reuniao.data, privilegio: tipo.nome,
      nome: (salvo ? nomeParaExibir(salvo) : nomes.get(publicadorId)) || '—',
      situacao: salvo ? 'Já na escala' : publicadorId ? 'Sugestão' : 'Sem candidato',
    };
  }));
  if (!vagas.length) return 'Não há vagas aplicáveis para as reuniões selecionadas.' + link;
  const sugestoes = vagas.filter(vaga => vaga.situacao === 'Sugestão');
  const mesesDoPeriodo = new Map();
  for (let mes = inicio.slice(0, 7) + '-01'; mes <= fim; ) {
    mesesDoPeriodo.set(mes.slice(0, 7), []);
    const data = new Date(mes + 'T12:00:00Z');
    data.setUTCMonth(data.getUTCMonth() + 1);
    mes = data.toISOString().slice(0, 10);
  }
  for (const vaga of vagas) mesesDoPeriodo.get(vaga.data.slice(0, 7)).push(vaga);
  const formatoMes = new Intl.DateTimeFormat('pt-BR', { month: 'long', year: 'numeric', timeZone: 'UTC' });
  const secoes = [...mesesDoPeriodo].map(([mes, itens]) => {
    const titulo = mesesDoPeriodo.size > 1 ? `#### ${formatoMes.format(new Date(mes + '-01T12:00:00Z'))}\n\n` : '';
    return titulo + (itens.length
      ? tabela(['Data', 'Privilégio', 'Publicador', 'Situação'], itens.map(vaga => [formatDateBR(vaga.data), vaga.privilegio, vaga.nome, vaga.situacao]))
      : 'Sem reuniões ativas no período solicitado.') + mostrarCancelamentos(cancelamentos.filter(item => item.data.startsWith(mes)));
  });
  const texto = `### Prévia dos Privilégios Mecânicos\n\n${periodo(inicio, fim)}\n\n` + secoes.join('\n\n') +
    (regras && vagas.some(vaga => vaga.situacao === 'Sem candidato')
      ? '\n\nAs vagas marcadas como “Sem candidato” ficaram abertas após aplicar a elegibilidade, a disponibilidade e as regras do Assistente.' : '') +
    (sugestoes.length ? '\n\nAs novas sugestões precisam de confirmação para entrar na escala.' : '\n\nNenhuma atribuição nova foi sugerida.') + link;
  if (!sugestoes.length) return { texto, previa: null };

  const reunioesPorSemana = new Map();
  for (const reuniao of meetings) {
    const semana = calendarWeekStart(reuniao.data);
    if (!reunioesPorSemana.has(semana)) reunioesPorSemana.set(semana, []);
    reunioesPorSemana.get(semana).push(reuniao);
  }
  const ocupados = Object.fromEntries([...reunioesPorSemana].map(([semana, reunioesDaSemana]) =>
    [semana, [...weeklyAssignmentState(reunioesDaSemana, history, gravadas.rows).used]]));
  const elegiveis = Object.fromEntries(tipos.rows.map(tipo =>
    [tipo.id, candidatosDisponiveis.filter(pessoa => isEligibleForMechanicalType(pessoa, tipo, regras)).map(pessoa => pessoa.id)]));
  const publicadoresParaEdicao = publicadores.map(pessoa =>
    ({ id: pessoa.id, nome: nomeParaExibir(pessoa), sexo: pessoa.sexo, excluido: idsExcluidos.has(String(pessoa.id)) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.id - b.id);
  return { texto, previa: { inicio, fim, vagas, ...(cancelamentos.length && { cancelamentos }) },
    edicao: { ocupados, elegiveis, publicadores: publicadoresParaEdicao,
      ...(regras?.intervalo && { semanasMecanicas: mechanicalPublishersByWeek(history.filter(item =>
        dateKey(item.data_reuniao) >= addCalendarDays(calendarWeekStart(inicio), -7))) }) } };
}

async function consultarPrivilegiosDaPessoa(client, plano, inicio, fim, link) {
  const { pessoa, mensagem } = await encontrarPessoa(client, plano.pessoa);
  if (mensagem) return { texto: mensagem, periodoPrivilegios: { inicio, fim } };
  const [{ rows }, calendario] = await Promise.all([
    client.query(`SELECT r.id, r.data, r.tipo, r.cancelada, r.motivo_cancelamento, pt.nome AS privilegio
      FROM reunioes_privilegios rp
      JOIN reunioes_registro r ON r.id = rp.reuniao_id
      JOIN privilegios_tipos pt ON pt.id = rp.privilegio_tipo_id
      WHERE rp.publicador_id = $1 AND r.data BETWEEN $2::date AND $3::date
      ORDER BY r.data, pt.nome, rp.id`, [pessoa.id, inicio, fim]),
    getCalendarContext(client),
  ]);
  const termos = termosDoNome(plano.privilegio);
  const designacoes = rows.map(reuniao => withCalendarState(reuniao, calendario))
    .filter(reuniao => !reuniao.cancelado && incluiTermos(reuniao.privilegio, termos));
  const nome = textoSeguro(nomeParaExibir(pessoa));
  const cabecalho = `### Privilégios Mecânicos de ${nome}\n\n${periodo(inicio, fim)}\n\n`;
  const resultado = designacoes.length
    ? tabela(['Data', 'Privilégio'], designacoes.map(item => [formatDateBR(item.data), item.privilegio]))
    : 'Nenhuma designação registrada nesse período para a consulta.';
  return { texto: cabecalho + resultado + link, periodoPrivilegios: { inicio, fim } };
}

export function planoDaSubstituicao(designacao) {
  const data = dateKey(designacao.data_reuniao);
  return { acao: 'substitutos', inicio: data, fim: data, privilegio: designacao.nome_parte,
    ...(designacao.origem === 'vida_ministerio' && { categoria: 'vida_ministerio' }) };
}

export async function executarConsultaAssistente(client, permissoes, plano, hoje, opcoes = {}) {
  const acao = plano.acao === 'substitutos' && plano.categoria === 'vida_ministerio' ? 'vida_ministerio' : plano.acao;
  if (!podeConsultar(permissoes, acao)) return { texto: consultaNaoPermitida, acao: null };
  if (acao === 'horas-servico') {
    let publicador;
    if (plano.pessoa && !plano.falta) {
      const { pessoa, mensagem } = await encontrarPessoa(client, plano.pessoa);
      if (!pessoa) return { acao, pedirNome: true, texto: mensagem };
      publicador = { id: pessoa.id, nome: textoSeguro(nomeParaExibir(pessoa)) };
    }
    return { acao, ...await relatorioDeHoras(client, plano, hoje, publicador) };
  }
  if (acao === 'assistencia' || acao === 'assistencia-grupos') {
    if (plano.pedirNome) return { acao, pedirNome: true, texto: 'De qual publicador? Informe o nome e o sobrenome ou o apelido.' };
    if (plano.pessoa && !plano.erro) {
      const { pessoa, mensagem } = await encontrarPessoa(client, plano.pessoa);
      if (!pessoa) return { acao, pedirNome: true, texto: mensagem };
      return { acao, texto: await relatorioDeAssistencia(client, plano, hoje, {
        id: pessoa.id, nome: textoSeguro(nomeParaExibir(pessoa)),
      }) };
    }
    return { acao, texto: await relatorioDeAssistencia(client, plano, hoje) };
  }
  const sugereNomes = ['rodizio', 'vida_ministerio', 'substitutos'].includes(plano.acao) || plano.foco === 'redistribuir' ||
    (plano.acao === 'privilegios' && !plano.pessoa);
  if ((sugereNomes && opcoes.responsavelId === null) || (plano.foco === 'redistribuir' && !opcoes.responsavelId)) {
    return { texto: 'Não encontrei o responsável pelas regras da congregação. Preciso verificar as exclusões antes de sugerir nomes.', acao };
  }
  if (plano.corrigirPessoa) return { acao, texto: 'Qual é o nome e sobrenome do outro publicador? Vou manter o período e os filtros da consulta.' };
  if (acao === 'grupos-publicadores') {
    const tipos = [...new Set(plano.tipos || [])].filter(tipo => campoDoTipoDeCadastro(tipo));
    const privilegios = tipos.filter(tipo => campoDoTipoDeCadastro(tipo) === 'privilegios');
    const designacoes = tipos.filter(tipo => campoDoTipoDeCadastro(tipo) === 'designacoes');
    if (!tipos.length) return { texto: 'Qual privilégio ou designação do cadastro você quer consultar?', acao };
    const { rows } = await client.query(`SELECT p.nome_completo, p.privilegios, p.designacoes
      FROM publicadores p LEFT JOIN grupos g ON g.id = p.grupo_id
      WHERE (g.id IS NULL OR g.ativo = TRUE)
        AND LOWER(TRIM(COALESCE(g.nome_grupo, ''))) NOT IN ('inativos', 'removidos')
        AND (p.privilegios::text[] && $1::text[] OR p.designacoes::text[] && $2::text[])
      ORDER BY p.nome_completo, p.id`, [privilegios, designacoes]);
    const grupos = tipos.map(tipo => {
      const nome = nomeDoTipoDeCadastro(tipo);
      const pessoas = rows.filter(pessoa => publicadorTemTipoDeCadastro(pessoa, tipo));
      const lista = pessoas.map(pessoa => '- ' + textoSeguro(pessoa.nome_completo)).join('\n');
      return `### ${nome[0].toUpperCase() + nome.slice(1)} (${pessoas.length})\n\n${lista || 'Nenhum publicador ativo com esse registro.'}`;
    });
    return { texto: grupos.join('\n\n'), acao };
  }
  if (acao === 'dados-publicador' || acao === 'cartao-publicador') {
    const tela = acao === 'dados-publicador' || isAllowed(permissoes, 'publicadores')
      ? '[Publicadores](/admin/gerenciar)' : '[Relatórios](/admin/relatorios)';
    return { texto: `Consulte esses dados na tela de ${tela}.`, acao };
  }
  if (plano.acao === 'substitutos' && plano.categoria === 'vida_ministerio') {
    const resultado = await substitutosVidaMinisterio(client, plano, hoje, opcoes);
    return typeof resultado === 'string' ? { texto: resultado, acao } : { ...resultado, acao };
  }
  if (plano.acao === 'vida_ministerio') {
    const resultado = await simularVidaMinisterio(client, plano, hoje, opcoes);
    return typeof resultado === 'string' ? { texto: resultado, acao: plano.acao } : { ...resultado, acao: plano.acao };
  }
  if (acao === 'comparar-pessoas') return { texto: await compararPublicadores(client, plano, hoje, opcoes), acao };
  if (acao === 'rodizio') return { texto: await consultarRodizio(client, plano, hoje, opcoes.responsavelId), acao };
  if (acao === 'distribuicao') return { texto: await analisarDistribuicao(client, plano), acao };
  if (acao === 'confirmacoes' || acao === 'designacoes') {
    const periodoAgenda = periodoDaAgenda(plano, hoje);
    const resultado = await consultarAgenda(client, plano, hoje, permissoes, periodoAgenda, opcoes.paginaAgenda);
    return { ...(typeof resultado === 'string' ? { texto: resultado } : resultado), acao, periodoAgenda };
  }
  if (acao === 'privilegios' || acao === 'substitutos') {
    const resultado = await consultarPrivilegios(client, plano, hoje, permissoes, opcoes);
    return typeof resultado === 'string' ? { texto: resultado, acao } : { ...resultado, acao };
  }
  return { texto: consultaNaoPermitida, acao: null };
}

function distanciaGrafias(a, b) {
  let anterior = Array.from({ length: b.length + 1 }, (_, i) => i);
  let antesDaAnterior;
  for (let i = 1; i <= a.length; i++) {
    const atual = [i];
    for (let j = 1; j <= b.length; j++) {
      const custo = a[i - 1] === b[j - 1] ? 0 : 1;
      atual[j] = Math.min(anterior[j] + 1, atual[j - 1] + 1, anterior[j - 1] + custo);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) {
        atual[j] = Math.min(atual[j], antesDaAnterior[j - 2] + 1);
      }
    }
    antesDaAnterior = anterior;
    anterior = atual;
  }
  return anterior[b.length];
}

function nomesParecidos(pesquisa, publicadores) {
  const palavras = termosDoNome(pesquisa);
  const procurado = palavras.join('');
  if (procurado.length < 4) return [];
  const limite = procurado.length < 7 ? 1 : procurado.length < 16 ? 2 : 3;
  const pontuados = publicadores.flatMap(pessoa => {
    const variantes = [pessoa.nome_completo, pessoa.nome_chamado].flatMap(nome => {
      const termos = termosDoNome(nome);
      return termos.map((_, indice) => termos.slice(indice, indice + palavras.length).join(''));
    });
    const distancia = Math.min(...variantes.filter(nome => Math.abs(nome.length - procurado.length) <= limite)
      .map(nome => distanciaGrafias(procurado, nome)));
    return distancia <= limite ? [{ pessoa, distancia }] : [];
  }).sort((a, b) => a.distancia - b.distancia || a.pessoa.nome_completo.localeCompare(b.pessoa.nome_completo, 'pt-BR'));
  return pontuados.filter(item => item.distancia === pontuados[0]?.distancia).slice(0, 4).map(item => item.pessoa);
}

async function procurarAlvosDeRegra(client, pesquisa) {
  const limparNome = nome => nome.trim().replace(/^(?:o|a)\s+/iu, '').replace(/^["“‘']|["”’']$/gu, '').trim();
  const blocos = pesquisa.split(/[,;\r\n]+/u).map(limparNome).filter(Boolean);
  const nomesSeparados = bloco => bloco.split(/(?:^e\s+|\s+e\s+)/iu).map(limparNome).filter(Boolean);
  const nomes = blocos.flatMap(nomesSeparados);
  if (!nomes.length || nomes.length > 20 || nomes.some(nome => nome.length > 120)) return null;

  const procurados = [];
  for (const bloco of blocos) {
    const partes = nomesSeparados(bloco);
    if (partes.length > 1) {
      const inteiro = await encontrarPessoa(client, bloco, true);
      if (inteiro.pessoa || inteiro.ambiguo) {
        procurados.push({ nome: bloco, ...inteiro });
        continue;
      }
    }
    for (const nome of partes) procurados.push({ nome, ...(await encontrarPessoa(client, nome)) });
  }
  return procurados;
}

function resolverNomesDoBloco(comando, publicadores, operacao, rotuloVazio) {
  const { linhas } = comando;
  if (!linhas.length) {
    return { resposta: { acao: operacao, texto: rotuloVazio } };
  }
  const invalidas = linhas.filter(linha => !linha.regra);
  if (invalidas.length) {
    return {
      resposta: {
        acao: operacao,
        texto: 'Ainda não salvei o bloco. Reformule estas linhas e envie o bloco novamente:\n\n' +
          invalidas.map(linha => '- ' + textoSeguro(linha.texto)).join('\n'),
      },
    };
  }
  const nomes = [...new Set(linhas.flatMap(linha => linha.regra.nomes || []))];
  const ativos = new Set(publicadores.map(pessoa => pessoa.id));
  const confirmados = new Map(comando.confirmados || []);
  if (comando.aceitarUnicos) {
    for (const alvo of comando.pendentes) {
      if (alvo.nome !== comando.resposta?.origem && alvo.opcoes.length === 1) confirmados.set(alvo.nome, alvo.opcoes[0].id);
    }
  }
  const exatosPara = nome => publicadores.filter(pessoa =>
    [pessoa.nome_chamado, pessoa.nome_completo].some(valor => normalizar(valor) === normalizar(nome)));
  const selecao = comando.resposta && exatosPara(comando.resposta.destino);
  if (selecao?.length === 1) confirmados.set(comando.resposta.origem, selecao[0].id);

  const encontrados = new Map();
  const pendentes = [];
  for (const nome of nomes) {
    if (ativos.has(confirmados.get(nome))) {
      encontrados.set(nome, confirmados.get(nome));
      continue;
    }
    const termos = termosDoNome(nome);
    const corresponde = valor => {
      const palavras = termosDoNome(valor);
      return termos.length > 0 && palavras[0] === termos[0] && termos.slice(1).every(termo =>
        palavras.slice(1).some(palavra => termo.length === 1 ? palavra.startsWith(termo) : palavra === termo));
    };
    const exatos = exatosPara(nome);
    const candidatos = exatos.length ? exatos : publicadores.filter(pessoa =>
      corresponde(pessoa.nome_chamado) || corresponde(pessoa.nome_completo));
    if (candidatos.length === 1) {
      encontrados.set(nome, candidatos[0].id);
      continue;
    }
    const parecidos = candidatos.length ? candidatos : nomesParecidos(nome, publicadores);
    pendentes.push({
      nome,
      opcoes: parecidos.slice(0, 5).map(pessoa =>
        ({ id: pessoa.id, nome: pessoa.nome_completo, apelido: pessoa.nome_chamado })),
    });
  }
  if (pendentes.length) {
    const detalhes = pendentes.map(alvo => '- **' + textoSeguro(alvo.nome) + '**' + (alvo.opcoes.length
      ? ' — você quis dizer ' + alvo.opcoes.map(opcao => textoSeguro(opcao.nome)).join(', ') + '?'
      : ' — informe o apelido ou nome completo conforme o cadastro.'));
    const exemplo = pendentes.find(alvo => alvo.opcoes.length !== 1);
    const instrucoes = [
      pendentes.some(alvo => alvo.opcoes.length === 1) && 'Responda **Sim** para confirmar os nomes com uma única opção.',
      exemplo && `Para esclarecer um nome, responda **${textoSeguro(exemplo.nome)} é ${textoSeguro(exemplo.opcoes[0]?.nome || '[nome no cadastro]')}**.`,
    ].filter(Boolean);
    const falha = comando.resposta && selecao.length !== 1
      ? `Não consegui identificar **${textoSeguro(comando.resposta.destino)}** de forma única no cadastro.\n\n` : '';
    return {
      resposta: {
        acao: operacao,
        texto: falha + 'O bloco está pendente. Confirme os nomes nesta conversa.\n\n' +
          detalhes.join('\n') + '\n\n' + instrucoes.join(' '),
        confirmacao: { operacao, linhas, pendentes, confirmados: [...confirmados], ...(comando.substituir && { substituir: true }) },
      },
    };
  }
  return { encontrados };
}

export async function prepararSugestoesRegrasVidaMinisterio(client, permissoes, comando, nome = '') {
  const acao = 'regras-vida-ministerio';
  if (!isAllowed(permissoes, 'designacoes_salvar', 'actions')) {
    return { texto: 'Sua conta precisa da permissão Salvar Designações para sugerir regras de Vida e Ministério.', acao: null };
  }
  if (comando.cancelarCaptura) {
    return { acao, texto: 'Tudo bem. Não criei nem enviei nenhuma sugestão de regra.' };
  }
  if (comando.solicitarNomes) {
    const tratamento = nome ? `Claro, ${nome}. ` : 'Claro! ';
    const repeticao = comando.pedirRepeticao ? 'Não consegui identificar os nomes. ' : '';
    return {
      acao,
      texto: `${repeticao}${tratamento}Quais publicadores você quer excluir das designações de Vida e Ministério? Pode informar os nomes chamados separados por vírgula.`,
      confirmacao: { operacao: acao, etapa: 'nomes-exclusao' },
    };
  }
  if (comando.substituir) {
    return {
      acao,
      texto: 'A substituição completa ainda não pode ser enviada para aprovação regra por regra. Envie as novas regras começando com “Adicione uma regra para Vida e Ministério”.',
    };
  }
  const { rows: publicadores } = await client.query(`
    SELECT p.id, p.nome_completo, p.nome_chamado
    FROM publicadores p LEFT JOIN grupos g ON p.grupo_id = g.id
    WHERE g.id IS NULL OR g.ativo = TRUE ORDER BY p.nome_completo, p.id
  `);
  const resolucao = resolverNomesDoBloco(
    comando,
    publicadores,
    acao,
    'Escreva uma ou mais regras de Vida e Ministério após os dois-pontos.',
  );
  if (resolucao.resposta) return resolucao.resposta;

  const sugestoes = comando.linhas.map(({ texto, regra }) => ({
    texto,
    regra,
    publicadores: Object.fromEntries((regra.nomes || []).map(nome => [nome, resolucao.encontrados.get(nome)])),
  }));
  const continuaExclusao = sugestoes.some(({ regra }) => regra.tipo === 'bloqueio' && regra.grupos?.includes('*'));
  return {
    acao,
    sugestoes,
    texto: `Enviei ${sugestoes.length} ${sugestoes.length === 1 ? 'regra' : 'regras'} de Vida e Ministério para aprovação do super admin. Elas ainda não estão ativas; cada linha será revisada separadamente.`,
    ...(continuaExclusao && { confirmacao: { operacao: acao, etapa: 'adicionar-exclusao' } }),
  };
}

async function executarRegraDeSubstituicao(client, permissoes, responsavelId, comando) {
  const acao = 'regras-substituicao';
  const exemploHistorico = 'Priorize nas substituições quem mais fez partes nos últimos 3 meses';
  if (comando.modo === 'ajuda') {
    return { acao: podeConsultar(permissoes, acao) ? acao : null, texto: 'Digite a regra aqui no chat. Para substituições, você pode usar:\n\n' +
      `- ${exemploHistorico}.\n- Priorize para substituições: Ana, Bia\n- Use apenas para substituições: Ana, Bia\n\n` +
      'Para Vida e Ministério ou Privilégios Mecânicos, comece com “Adicione uma regra para Vida e Ministério:” ou “Adicione uma regra para Privilégios Mecânicos:” e escreva a regra em seguida.' };
  }
  if (!podeConsultar(permissoes, acao)) return { acao: null, texto: consultaNaoPermitida };
  if (comando.modo === 'orientar-historico') {
    return { acao, texto: `Informe um período de 1 a 12 meses. Por exemplo, “${exemploHistorico}”.` };
  }
  if (comando.modo === 'historico') {
    const mesesRecentes = comando.mesesRecentes;
    if (mesesRecentes) await prepararRegraDeSubstituicao(client);
    const atual = await lerRegraDeSubstituicao(client, responsavelId);
    if (!mesesRecentes && !atual?.mesesRecentes) return { acao, texto: 'O Assistente ainda não tem uma prioridade por histórico.' };
    const ids = atual?.ids || [];
    await salvarRegraDeSubstituicao(client, responsavelId, mesesRecentes || ids.length
      ? { exclusiva: atual?.exclusiva ?? false, ids, mesesRecentes } : null);
    const periodo = mesesRecentes === 1 ? '1 mês' : `${mesesRecentes} meses`;
    return { acao, texto: mesesRecentes
      ? `Salvei a regra. Nas substituições de Vida e Ministério, vou dar preferência a quem tem mais partes registradas no histórico dos últimos ${periodo}. A prioridade segue a elegibilidade, a disponibilidade e a lista de nomes, quando configurada.`
      : 'Removi a prioridade por histórico nas substituições.' };
  }
  if (comando.modo === 'limpar') {
    const atual = await lerRegraDeSubstituicao(client, responsavelId);
    await salvarRegraDeSubstituicao(client, responsavelId, atual?.mesesRecentes
      ? { exclusiva: false, ids: [], mesesRecentes: atual.mesesRecentes } : null);
    return { acao, texto: 'Removi a lista compartilhada de substituições.' };
  }
  if (comando.modo === 'listar') {
    const atual = await lerRegraDeSubstituicao(client, responsavelId);
    if (!atual) return { acao, texto: 'O Assistente ainda não tem regras de substituição.' };
    const modo = atual.exclusiva ? 'Lista exclusiva de substituições' : 'Ordem de prioridade nas substituições';
    const nomes = atual.ids.length ? `### ${modo}\n\n${atual.nomes.map(nome => '- ' + textoSeguro(nome)).join('\n') || 'Nenhum dos publicadores da lista está no cadastro.'}` : '';
    const historico = atual.mesesRecentes ? `**Vida e Ministério:** prioridade para quem tem mais partes registradas nos últimos ${atual.mesesRecentes} ${atual.mesesRecentes === 1 ? 'mês' : 'meses'}.` : '';
    return { acao, texto: [nomes, historico].filter(Boolean).join('\n\n') };
  }
  const procurados = await procurarAlvosDeRegra(client, comando.nomes);
  if (!procurados?.length) return { acao, texto: 'Informe de 1 a 20 nomes chamados ou nomes completos, separados por vírgulas.' };
  const pendentes = procurados.filter(item => !item.pessoa);
  if (pendentes.length) {
    return { acao, texto: 'Confira os nomes a seguir e reenvie a lista completa.\n\n' +
      pendentes.map(item => `**${textoSeguro(item.nome)}** — ${item.mensagem}`).join('\n\n') };
  }
  const selecionados = [...new Map(procurados.map(({ pessoa }) => [pessoa.id, pessoa])).values()];
  const exclusiva = comando.modo === 'reservar';
  await prepararRegraDeSubstituicao(client);
  const atual = await lerRegraDeSubstituicao(client, responsavelId);
  await salvarRegraDeSubstituicao(client, responsavelId, { exclusiva, ids: selecionados.map(pessoa => pessoa.id),
    mesesRecentes: atual?.mesesRecentes ?? null });
  return { acao, texto: (exclusiva ? 'Salvei a lista exclusiva de substituições.' : 'Salvei a ordem de prioridade para substituições.') +
    '\n\n' + selecionados.map(pessoa => '- ' + textoSeguro(nomeParaExibir(pessoa))).join('\n') +
    '\n\nA lista vale para candidatos elegíveis e livres para a designação.' };
}

export async function executarRegraPessoal(client, permissoes, responsavelId, comando, autorId = responsavelId) {
  if (comando.operacao === 'regras-substituicao') return executarRegraDeSubstituicao(client, permissoes, responsavelId, comando);
  if (comando.operacao === 'orientar-regras-setoriais') {
    return { texto: 'Envie uma mensagem para cada setor. Comece com “Adicione uma regra para” e o nome do setor.', acao: null };
  }
  if (comando.operacao === 'regras-setoriais') {
    const acao = `regras-setoriais:${comando.setor}`;
    if (!podeConsultar(permissoes, acao)) return { texto: 'Sua conta não tem permissão para cadastrar regras nesse setor.', acao: null };
    const setor = setoresPermitidosParaRegras(permissoes).find(item => item.id === comando.setor);
    if (!comando.textos.length) return { texto: `Escreva a regra de ${setor.nome} após os dois-pontos.`, acao };
    if (setor.id === 'servico_campo' && comando.textos.some(linha =>
      chaveDaRegraDeCampo(linha) === 'prioridade dos territorios' && !limitesDePrioridade(linha))) {
      return { texto: 'Informe três limites em dias, em ordem crescente. Exemplo de regra “Prioridade dos territórios: 30, 60, 90”. Nenhuma alteração foi salva.', acao };
    }
    await guardarRegrasSetoriais(client, responsavelId, setor, comando.textos, comando.substituir);
    return { texto: `Salvei as regras de **${setor.nome}**. Já estão ativas nas orientações e recomendações do Assistente para esse setor.`, acao };
  }
  const podeGerenciar = podeConsultar(permissoes, 'regras-exclusoes');
  const somenteSetoriais = comando.operacao === 'listar' && podeConsultar(permissoes, 'regras-setoriais');
  if (!podeGerenciar && !somenteSetoriais) {
    return { texto: 'Sua conta precisa da permissão Editar Privilégios Mecânicos ou Salvar Designações para gerenciar regras de sugestões.', acao: null };
  }

  if (comando.operacao === 'editar-titulo-regra-mecanica') {
    if (!isAllowed(permissoes, 'privilegios_mecanicos_editar', 'actions')) {
      return { texto: 'Sua conta precisa da permissão Editar Privilégios Mecânicos para alterar essas regras.', acao: null };
    }
    const atual = await lerRegrasMecanicas(client, responsavelId);
    const alteracao = renomearTituloRegraMecanica(atual, comando.de, comando.para);
    if (alteracao.erro) return { acao: 'regras-mecanicas', texto: alteracao.erro };
    await salvarRegrasMecanicas(client, responsavelId, alteracao.politica);
    return { acao: 'regras-mecanicas', texto: `Atualizei o título para **${textoSeguro(comando.para)}**. A lista de publicadores foi preservada.` };
  }

  if (comando.operacao === 'editar-titulo-regra-vida-ministerio') {
    if (!isAllowed(permissoes, 'designacoes_salvar', 'actions')) {
      return { texto: 'Sua conta precisa da permissão Salvar Designações para alterar regras de Vida e Ministério.', acao: null };
    }
    const alteracao = await atualizarTituloRegraVidaMinisterio(client, responsavelId, autorId, comando.de, comando.para);
    if (alteracao.erro) return { acao: 'regras-vida-ministerio', texto: alteracao.erro };
    return { acao: 'regras-vida-ministerio', texto: `Atualizei o título para **${textoSeguro(comando.para)}** nas regras de Vida e Ministério. A lista de publicadores foi preservada.` };
  }

  if (comando.operacao === 'regras-mecanicas') {
    if (!isAllowed(permissoes, 'privilegios_mecanicos_editar', 'actions')) {
      return { texto: 'Sua conta precisa da permissão Editar Privilégios Mecânicos para gerenciar essas regras.', acao: null };
    }
    const publicadores = await listarPublicadoresMecanicos(client);
    const resolucao = resolverNomesDoBloco(
      comando,
      publicadores,
      'regras-mecanicas',
      'Cole o bloco de regras de Privilégios Mecânicos no chat. Ele pode vir em uma ou várias linhas.',
    );
    if (resolucao.resposta) return resolucao.resposta;
    const atual = comando.substituir ? null : await lerRegrasMecanicas(client, responsavelId);
    await salvarRegrasMecanicas(client, responsavelId, compilarRegrasMecanicas(comando.linhas, nome => resolucao.encontrados.get(nome), atual));
    return { acao: 'regras-mecanicas', texto: `Salvei ${comando.linhas.length} regras de Privilégios Mecânicos. Elas valem para as sugestões e substituições de quem tem acesso à área no Assistente.` };
  }

  if (comando.operacao === 'regras-vida-ministerio') {
    if (!isAllowed(permissoes, 'designacoes_salvar', 'actions')) {
      return { texto: 'Sua conta precisa da permissão Salvar Designações para gerenciar regras de Vida e Ministério.', acao: null };
    }
    const { rows: publicadores } = await client.query(`
      SELECT p.id, p.nome_completo, p.nome_chamado
      FROM publicadores p LEFT JOIN grupos g ON p.grupo_id = g.id
      WHERE g.id IS NULL OR g.ativo = TRUE ORDER BY p.nome_completo, p.id
    `);
    const resolucao = resolverNomesDoBloco(
      comando,
      publicadores,
      'regras-vida-ministerio',
      'Cole o bloco de regras de Vida e Ministério no chat. Ele pode vir em uma ou várias linhas.',
    );
    if (resolucao.resposta) return resolucao.resposta;
    const atual = comando.substituir ? null : await lerRegrasVidaMinisterioLegadas(client, responsavelId);
    const politica = compilarRegrasVidaMinisterio(comando.linhas, nome => resolucao.encontrados.get(nome), atual);
    if (politica.erro) return { acao: 'regras-vida-ministerio', texto: politica.erro };
    await salvarRegrasVidaMinisterio(client, responsavelId, politica);
    return { acao: 'regras-vida-ministerio', texto: `Salvei ${comando.linhas.length} regras de Vida e Ministério. Elas ficam ativas para as próximas sugestões e substituições.` };
  }

  if (comando.operacao === 'listar') {
    const podeVerMecanicas = podeConsultar(permissoes, 'regras-mecanicas');
    const podeVerVidaMinisterio = podeConsultar(permissoes, 'regras-vida-ministerio');
    const [regras, mecanicas, vidaMinisterio] = await Promise.all([
      podeGerenciar ? listarExclusoes(client, responsavelId) : [],
      podeVerMecanicas ? lerRegrasMecanicas(client, responsavelId) : null,
      podeVerVidaMinisterio ? lerRegrasVidaMinisterio(client, responsavelId) : null,
    ]);
    const acao = podeVerMecanicas && podeVerVidaMinisterio ? 'regras'
      : podeVerMecanicas ? 'regras-mecanicas'
        : podeVerVidaMinisterio ? 'regras-vida-ministerio' : 'regras-setoriais';
    const texto = regras.length
      ? '### Regras de designação\n\n' + regras.map(pessoa => '- Não sugerir **' +
        textoSeguro(nomeParaExibir(pessoa)) + '**.').join('\n') +
        '\n\nO super admin pode retirar uma exclusão com “Volte a considerar” seguido do apelido.'
      : podeGerenciar ? 'O Assistente ainda não tem regras de exclusão.' : '';
    return {
      texto: texto +
        (mecanicas?.textos.length ? '\n\n### Privilégios Mecânicos\n\n' + mecanicas.textos.map(linha => '- ' + textoSeguro(linha)).join('\n') : '') +
        (vidaMinisterio?.textos.length ? '\n\n### Vida e Ministério\n\n' + vidaMinisterio.textos.map(linha => '- ' + textoSeguro(linha)).join('\n') : '') +
        (somenteSetoriais ? '\n\nO painel **Regras do Assistente** está disponível para o super admin.' : ''),
      acao,
    };
  }
  if (comando.operacao === 'cancelar') {
    return { texto: 'Certo, deixei essa sugestão de nome de lado.', acao: 'regras-exclusoes' };
  }
  if (comando.operacao === 'especificar') {
    return { texto: 'Qual destes nomes você confirma?\n\n' + comando.pendente.opcoes.map(opcao => '- ' + textoSeguro(opcao.nome)).join('\n'),
      acao: 'regras-exclusoes', confirmacao: comando.pendente };
  }

  let procurados;
  if (Number.isSafeInteger(comando.pessoaId) && comando.pessoaId > 0) {
    const { rows } = await client.query('SELECT id, nome_completo, nome_chamado FROM publicadores WHERE id = $1', [comando.pessoaId]);
    if (!rows.length) return { texto: 'O cadastro desse publicador não está mais disponível.', acao: 'regras-exclusoes' };
    procurados = [{ pessoa: rows[0] }];
  } else {
    procurados = await procurarAlvosDeRegra(client, comando.pessoa);
  }
  if (!procurados) {
    return { texto: 'Informe até 20 publicadores por pedido, separados por vírgula ou “e”.', acao: 'regras-exclusoes' };
  }

  const publicadores = procurados.some(item => !item.pessoa && !item.ambiguo)
    ? (await client.query('SELECT id, nome_completo, nome_chamado FROM publicadores')).rows : [];
  const liberacao = comando.operacao === 'liberar';
  const registrados = new Set();
  const palpites = new Map();
  const linhas = [];
  for (const { pessoa, nome, mensagem, ambiguo } of procurados) {
    if (!pessoa) {
      const parecidos = ambiguo ? [] : nomesParecidos(nome, publicadores);
      for (const candidato of parecidos) {
        palpites.set(candidato.id, { id: candidato.id, nome: candidato.nome_completo, apelido: candidato.nome_chamado });
      }
      const sugere = parecidos.map(candidato => '**' + textoSeguro(candidato.nome_completo) + '**').join(', ');
      linhas.push('**' + textoSeguro(nome) + '**\n\n' + (parecidos.length ? 'Grafia parecida no cadastro: ' + sugere + '.' : mensagem));
      continue;
    }
    if (registrados.has(pessoa.id)) continue;
    registrados.add(pessoa.id);
    const mudou = await alterarExclusao(client, responsavelId, pessoa.id, comando.operacao);
    const situacao = liberacao ? (mudou ? 'exclusão removida' : 'já estava disponível') : (mudou ? 'regra salva' : 'já estava na lista');
    linhas.push('**' + textoSeguro(nomeParaExibir(pessoa)) + '** — ' + situacao + '.');
  }
  const opcoes = [...palpites.values()].filter(opcao => !registrados.has(opcao.id));
  const pedido = opcoes.length === 1 ? '\n\nVocê quis dizer **' + textoSeguro(opcoes[0].nome) + '**? Responda **Sim** para confirmar.'
    : opcoes.length ? '\n\nResponda com o nome exato que você quer confirmar.' : '';
  const resumo = registrados.size && !liberacao ? '\n\nEssas exclusões valem para todas as contas nas sugestões de Vida e Ministério, Privilégios Mecânicos e substitutos.' : '';
  return {
    texto: linhas.join('\n\n') + resumo + pedido, acao: 'regras-exclusoes',
    ...(opcoes.length && { confirmacao: { operacao: comando.operacao, opcoes } }),
  };
}
