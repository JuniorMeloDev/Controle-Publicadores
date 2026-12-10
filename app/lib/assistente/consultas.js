import { getActiveAssignments } from '../alert-service.js';
import { dateKey, daysBetween } from '../alerts.js';
import { withAssignmentResponses, responseLabels } from '../assignment-response.js';
import { formatDateBR } from '../date-format.js';
import { isAllowed } from '../access-control.js';
import { getCalendarContext, withCalendarState } from '../meeting-calendar-service.js';
import { addCalendarDays, calendarWeekStart } from '../meeting-calendar.js';
import { isMechanicalTypeApplicable, rankMechanicalCandidates, suggestMechanicalAssignments } from '../mechanical-assignments.js';
import { getPublisherAssignments } from '../publisher-assignments.js';
import { podeConsultar } from './politica.js';
import { alterarExclusao, listarExclusoes } from './regras.js';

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

async function encontrarPessoa(client, pesquisa) {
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
  const encontrados = priorizarApelido(rows, pesquisa);
  if (encontrados.length === 1) return { pessoa: encontrados[0] };
  if (!encontrados.length) return { mensagem: 'Não encontrei um publicador com esse nome. Confira o apelido ou acrescente o sobrenome.' };
  const opcoes = encontrados.slice(0, 8).map(row => {
    const apelido = nomeParaExibir(row);
    return '- ' + textoSeguro(apelido === row.nome_completo ? apelido : `${apelido} (${row.nome_completo})`);
  }).join('\n');
  return {
    mensagem: 'Encontrei mais de um publicador. Acrescente o sobrenome ao apelido para identificar a pessoa.' +
      (encontrados.length <= 8 ? '\n\n' + opcoes : ''),
  };
}

async function consultarAgenda(client, plano, hoje, permissoes) {
  const confirmacoes = plano.acao === 'confirmacoes';
  const inicio = plano.inicio || plano.fim || hoje;
  const fim = plano.fim || (plano.inicio ? inicio : addCalendarDays(inicio, confirmacoes ? 6 : 13));
  const intervalo = daysBetween(inicio, fim);
  if (intervalo < 0 || intervalo > 62) return 'Informe um período de até 63 dias, com a data inicial antes da final.';

  let pessoa;
  const termosParte = termosDoNome(plano.parte);
  if (!confirmacoes && !plano.pessoa && !termosParte.length && !plano.inicio && !plano.fim) {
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
  const agenda = await getActiveAssignments(client, { publisherId: pessoa?.id, today: confirmacoes ? ativoAPartir : inicio, until: fim });

  if (!confirmacoes) {
    const filtrados = termosParte.length ? agenda.filter(item => incluiTermos(item.nome_parte, termosParte)) : agenda;
    const itens = filtrados.slice(0, limiteLinhas);
    const assunto = pessoa ? ' de ' + textoSeguro(nomeParaExibir(pessoa)) : '';
    if (!itens.length) return `Não encontrei designações${assunto} no período de ${descricao}.` + link;
    const colunas = pessoa ? ['Data', 'Categoria', 'Parte ou função'] : ['Data', 'Categoria', 'Parte ou função', 'Publicador'];
    const linhas = itens.map(item => [formatDateBR(dateKey(item.data_reuniao)), item.categoria, item.nome_parte]);
    if (!pessoa) linhas.forEach((linha, indice) => linha.push(nomeParaExibir(itens[indice])));
    return `### Designações${assunto}\n\n${descricao}` +
      (inicio < hoje ? '. As datas passadas mostram registros da escala, sem indicar comparecimento.' : '.') + '\n\n' +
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
  return cabecalho + '\n\n' +
    tabela(['Data', 'Publicador', 'Parte ou função', 'Situação'], itens.slice(0, limiteLinhas).map(item =>
      [formatDateBR(dateKey(item.data_reuniao)), nomeParaExibir(item), item.nome_parte, responseLabels[item.resposta]])) +
    (itens.length > limiteLinhas ? '\n\nMostrando os primeiros 40 registros. Reduza o período para refinar a consulta.' : '') + link;
}

async function consultarPrivilegios(client, plano, hoje, permissoes, { bloquearReunioes, responsavelId }) {
  const inicio = calendarWeekStart(plano.inicio || plano.fim || hoje);
  const fim = addCalendarDays(inicio, 6);
  const link = isAllowed(permissoes, 'designacoes') ? linkPrivilegios : '';
  if (fim < hoje) return 'Escolha uma semana atual ou futura para sugerir privilégios.' + link;

  const [reunioes, calendario, tipos] = await Promise.all([
    client.query(`SELECT id, data, tipo, cancelada, motivo_cancelamento FROM reunioes_registro
      WHERE data BETWEEN $1::date AND $2::date ORDER BY id ${bloquearReunioes ? 'FOR UPDATE' : ''}`, [inicio, fim]),
    getCalendarContext(client),
    client.query('SELECT id, nome, ativo, ordem FROM privilegios_tipos WHERE ativo = TRUE ORDER BY ordem, id'),
  ]);
  const meetings = reunioes.rows.map(item => withCalendarState(item, calendario))
    .filter(item => !item.cancelado && item.data >= hoje)
    .sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id);
  if (!meetings.length) return `Não há reuniões ativas na semana de ${periodo(inicio, fim)}.` + link;
  if (!tipos.rows.length) return 'Não há privilégios mecânicos ativos cadastrados.' + link;

  let slots;
  if (plano.acao === 'substitutos') {
    const termos = termosDoNome(plano.privilegio);
    if (!termos.length) return 'Qual privilégio precisa de um substituto?' + link;
    const exatos = tipos.rows.filter(tipo => normalizar(tipo.nome) === normalizar(plano.privilegio));
    const encontrados = exatos.length ? exatos : tipos.rows.filter(tipo => incluiTermos(tipo.nome, termos));
    if (!encontrados.length) return 'Não encontrei esse privilégio ativo. Informe o nome usado na escala.' + link;
    slots = meetings.filter(reuniao => (!plano.inicio || reuniao.data >= plano.inicio) && (!plano.fim || reuniao.data <= plano.fim))
      .flatMap(reuniao => encontrados.filter(tipo => isMechanicalTypeApplicable(tipo, reuniao)).map(tipo => ({ reuniao, tipo })));
    if (!slots.length) return 'Esse privilégio não está previsto para as reuniões ativas no período informado.' + link;
  }

  const ids = meetings.map(reuniao => reuniao.id);
  const [publicadores, gravadas, history, excluidos] = await Promise.all([
    client.query(`SELECT p.id, p.nome_completo, p.nome_chamado, p.sexo, p.data_batismo, p.privilegios
      FROM publicadores p LEFT JOIN grupos g ON p.grupo_id = g.id
      WHERE g.id IS NULL OR g.ativo = TRUE`),
    client.query(`SELECT rp.reuniao_id, rp.privilegio_tipo_id AS tipo_id, rp.publicador_id, p.nome_completo, p.nome_chamado
      FROM reunioes_privilegios rp JOIN publicadores p ON p.id = rp.publicador_id
      WHERE rp.reuniao_id = ANY($1::int[])`, [ids]),
    getPublisherAssignments(client, { until: fim }),
    responsavelId ? listarExclusoes(client, responsavelId) : [],
  ]);
  const idsExcluidos = new Set(excluidos.map(pessoa => pessoa.id));
  const candidatosDisponiveis = publicadores.rows.filter(pessoa => !idsExcluidos.has(pessoa.id));
  const gravadaPorVaga = new Map(gravadas.rows.map(item => [`${item.reuniao_id}:${item.tipo_id}`, item]));

  if (slots) {
    const termos = termosDoNome(plano.pessoa);
    if (termos.length) {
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
    const candidatos = rankMechanicalCandidates({
      meeting: reuniao, type: tipo, publishers: candidatosDisponiveis, history, assignments: gravadas.rows,
    }).slice(0, 5);
    const titulo = `### Substitutos para ${textoSeguro(tipo.nome)}\n\n${formatDateBR(reuniao.data)}`;
    if (!candidatos.length) return titulo + '\n\nNão encontrei candidatos elegíveis sem outra designação nessa semana.' + link;
    return titulo + '\n\n' +
      tabela(['Ordem', 'Candidato', 'Última designação registrada'], candidatos.map((item, indice) =>
        [indice + 1, item.nome, item.ultima_designacao ? formatDateBR(item.ultima_designacao) : 'Sem registro anterior'])) +
      '\n\nA ordem prioriza quem está há mais tempo sem designação. Confira a disponibilidade antes de alterar a escala.' + link;
  }

  const resultado = suggestMechanicalAssignments({
    meetings, types: tipos.rows, publishers: candidatosDisponiveis, history, assignments: gravadas.rows,
  });
  const nomes = new Map(publicadores.rows.map(p => [p.id, nomeParaExibir(p)]));
  const propostas = new Map(resultado.assignments.map(item => [`${item.reuniao_id}:${item.tipo_id}`, item]));
  const vagas = meetings.flatMap(reuniao => tipos.rows.filter(tipo => isMechanicalTypeApplicable(tipo, reuniao)).map(tipo => {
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
  const texto = `### Prévia dos Privilégios Mecânicos\n\n${periodo(inicio, fim)}\n\n` +
    tabela(['Data', 'Privilégio', 'Publicador', 'Situação'], vagas.slice(0, limiteLinhas).map(vaga =>
      [formatDateBR(vaga.data), vaga.privilegio, vaga.nome, vaga.situacao])) +
    (vagas.length > limiteLinhas ? '\n\nMostrando as primeiras 40 vagas no chat.' : '') +
    (sugestoes.length ? '\n\nAs novas sugestões precisam de confirmação para entrar na escala.' : '\n\nNenhuma atribuição nova foi sugerida.') + link;
  return { texto, previa: sugestoes.length ? { inicio, fim, vagas } : null };
}

export async function executarConsultaAssistente(client, permissoes, plano, hoje, opcoes = {}) {
  if (!podeConsultar(permissoes, plano.acao)) {
    return { texto: 'Sua conta não tem permissão para essa consulta. A liberação é feita em Gestão de Acessos.', acao: null };
  }
  const resultado = plano.acao === 'confirmacoes' || plano.acao === 'designacoes'
    ? await consultarAgenda(client, plano, hoje, permissoes)
    : await consultarPrivilegios(client, plano, hoje, permissoes, opcoes);
  return typeof resultado === 'string' ? { texto: resultado, acao: plano.acao } : { ...resultado, acao: plano.acao };
}

export async function executarRegraPessoal(client, permissoes, responsavelId, comando) {
  if (!podeConsultar(permissoes, 'regras')) {
    return { texto: 'Sua conta precisa da permissão Editar Privilégios Mecânicos para gerenciar regras de sugestões.', acao: null };
  }

  if (comando.operacao === 'listar') {
    const regras = await listarExclusoes(client, responsavelId);
    const texto = regras.length
      ? '### Minhas regras de designação\n\n' + regras.map(pessoa => '- Não sugerir **' +
        textoSeguro(nomeParaExibir(pessoa)) + '**.').join('\n') +
        '\n\nPara retirar uma regra, diga “Volte a considerar” seguido do apelido.'
      : 'Você ainda não tem regras de exclusão. Diga “Não considere [apelido] para nenhuma designação” para salvar uma.';
    return { texto, acao: 'regras' };
  }

  const { pessoa, mensagem } = await encontrarPessoa(client, comando.pessoa);
  if (mensagem) return { texto: mensagem + '\n\nRepita a instrução com o apelido corrigido ou acrescente o sobrenome.', acao: 'regras' };
  const alterada = await alterarExclusao(client, responsavelId, pessoa.id, comando.operacao);
  const nome = textoSeguro(nomeParaExibir(pessoa));
  const texto = comando.operacao === 'liberar'
    ? alterada ? `Regra removida. **${nome}** volta a aparecer nas suas sugestões quando for elegível.`
      : `**${nome}** já estava disponível para as suas sugestões, conforme a elegibilidade.`
    : `Regra ${alterada ? 'salva' : 'já cadastrada'}. Vou deixar **${nome}** fora das suas sugestões de Privilégios Mecânicos e de substitutos. A escala atual segue válida.`;
  return { texto, acao: 'regras' };
}
