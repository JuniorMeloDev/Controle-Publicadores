import { apresentarAcesso } from './muse-apresentacao.js';
import { planoMuse, visoesTerritorio } from './muse.js';
import { dateKey, todayInBrazil } from './alerts.js';
import { addCalendarDays } from './meeting-calendar.js';
import { consultasPessoais } from './muse-acessos.js';
import { getActiveAssignments } from './alert-service.js';
import { withAssignmentResponses } from './assignment-response.js';
import { personalTerritories } from './personal-territories.js';
import { campoFimDeSemana } from './field-notifications.js';
import { overviewCalendar } from './overview-calendar.js';
import { getVisiblePosts } from './congregation-board-server.js';
import { getRefusalUpdates } from './assignment-refusals.js';
import { consultarTerritorios } from './assistente/territorios.js';
import { executarConsultaAssistente } from './assistente/consultas.js';
import { consultarPresencasMuse } from './muse-consulta-presencas.js';
import { agendaCampoMuse, mapasTerritoriosMuse, mensagemSaidaMuse } from './muse-campo.js';
import { acessoSetorial, autenticar } from './muse-oauth.js';
import { registerAuditLog } from './audit-log.js';

const texto = { type: 'string' };
const inteiro = { type: 'integer', minimum: 1 };
const data = { type: 'string', format: 'date' };
const periodo = { inicio: data, fim: data };
const campos = {
  acesso: {},
  visao_geral: { secao: { type: 'string', enum: ['tudo', 'reunioes', 'eventos', 'mural'] } },
  meu_cadastro: {},
  minhas_designacoes: periodo,
  meus_relatorios: { ano_servico: inteiro },
  meus_territorios: {},
  campo_fim_de_semana: periodo,
  designacoes: { ...periodo, pessoa: texto, parte: texto, pagina: inteiro },
  confirmacoes: { ...periodo, pessoa: texto, estado: { type: 'string', enum: ['todas','pendentes','recusadas','confirmadas'] }, pagina: inteiro },
  assistencia: { ...periodo, tipo: texto },
  consultar_presencas: { data, tipo: texto },
  horas: { ...periodo, grupo: { type: 'string', enum: ['todos','regular','especial','auxiliar','anciao','servo_ministerial'] },
    modo: { type: 'string', enum: ['total','mensal'] } },
  agenda_campo: { ...periodo, dirigente: texto, pagina: inteiro, incluirDistribuicao: { type: 'boolean' } },
  territorios_campo: { ...periodo, visao: { type: 'string', enum: visoesTerritorio }, numero: inteiro, responsavel: texto, pagina: inteiro },
  mapas_territorios: { numeros: { type: 'array', items: inteiro }, saidaId: inteiro },
  avisos_recusas: { apos: texto },
};
const descricoes = {
  ...consultasPessoais,
  visao_geral: 'Visão Geral do publicador. Consulte reuniões, resumo das partes, duração, leitura bíblica, discurso, cancelamentos, datas especiais, assembleias, congressos, visitas e mural. Sem seção, retorna tudo. Não deduza a programação pelas designações pessoais.',
  campo_fim_de_semana: 'Para “vai ter campo?”, “quem dirige sábado?” ou “qual o território de domingo?”, consulte esta ferramenta. Sem datas, retorna o fim de semana atual ou mais próximo. Para um dia específico, use inicio e fim iguais. Mostre os mapas disponíveis.',
  minhas_designacoes: 'Somente minhas designações e respostas. Informe início e fim em até 63 dias ou omita ambos para os próximos 30 dias.',
  meus_relatorios: 'Meus relatórios mensais. Informe o ano de serviço ou omita para os dois anos de serviço mais recentes.',
  acesso: 'Teste a conexão e obtenha a apresentação das consultas disponíveis com exemplos. Use também quando a pessoa perguntar o que você pode fazer por ela.',
  designacoes: 'Consulte designações preenchidas por período de até 63 dias. Não use para sugerir substitutos.',
  confirmacoes: 'Consulte confirmações, pendências e recusas de hoje em diante.',
  assistencia: 'Consulte os totais de assistência das reuniões no período.',
  consultar_presencas: 'Consulte os nomes dos presentes em uma data.',
  horas: 'Consulte horas por grupo em meses completos.',
  agenda_campo: 'Consulte saídas, dirigentes e territórios em até 63 dias.',
  territorios_campo: 'Consulte territórios. Para histórico informe o número.',
  mapas_territorios: 'Informe números ou o ID de uma saída da agenda. Preserve os links em bloco de código.',
  avisos_recusas: 'Consulte recusas desta conta com o cursor anterior. Sem cursor inicia o acompanhamento.',
};
export function ferramentas(ops) {
  return ['acesso', ...ops].map(name => ({
    name, description: descricoes[name], annotations: { readOnlyHint: true },
    inputSchema: { type: 'object', properties: campos[name], additionalProperties: false,
      required: Object.hasOwn(consultasPessoais, name) ? [] : name === 'territorios_campo' ? ['visao'] : name === 'consultar_presencas' ? ['data']
        : name === 'horas' ? ['inicio','fim','grupo','modo'] : campos[name].inicio ? ['inicio','fim'] : [] },
  }));
}

async function consultar(db, id, op, plano, hoje, args) {
  if (op === 'visao_geral') {
    const secao = args.secao ?? 'tudo';
    const painel = { hoje };
    if (secao !== 'mural') {
      const { meetings, cancelled, events } = await overviewCalendar(db, hoje);
      if (secao !== 'eventos') {
        painel.proximasReunioes = meetings.map(({ data, tipo, tema, programacao }) => ({ data, tipo, tema, programacao }));
        painel.cancelamentosDaSemana = cancelled.map(({ data, tipo, motivo_cancelamento }) => ({ data, tipo, motivo_cancelamento }));
      }
      if (secao !== 'reunioes') painel.eventosEspeciais = events.map(({ data, tipo, nome }) => ({ data, tipo, nome }));
    }
    if (secao === 'tudo' || secao === 'mural') {
      const posts = await getVisiblePosts(db, id);
      painel.mural = posts.filter(post => post.publico === 'todos').map(post => ({
        tipo: post.tipo, titulo: post.titulo, mensagem: post.mensagem, data: post.data,
        horario: post.horario, local: post.local, link: post.link, anexo: post.anexo_nome,
      }));
    }
    return painel;
  }
  if (op === 'campo_fim_de_semana') {
    const saidas = await campoFimDeSemana(db, id, plano.inicio, plano.fim);
    for (const saida of saidas) {
      for (const mapa of saida.mapas) mapa.href = new URL(mapa.href, process.env.APP_URL).href;
    }
    return { hoje, inicio: plano.inicio, fim: plano.fim, saidas,
      ...(!saidas.length && { aviso: 'Nenhuma saída de fim de semana cadastrada para seu grupo ou para toda a congregação nesse período.' }) };
  }
  if (op === 'meu_cadastro') {
    const { rows } = await db.query(`SELECT p.nome_completo,p.nome_chamado,g.nome_grupo FROM publicadores p
      LEFT JOIN grupos g ON g.id=p.grupo_id WHERE p.id=$1`, [id]);
    return { cadastro: rows[0] };
  }
  if (op === 'minhas_designacoes') {
    const itens = await getActiveAssignments(db, { publisherId: id, today: plano.inicio, until: plano.fim });
    const proprias = itens.filter(item => Number(item.publicador_id) === id);
    const lista = await withAssignmentResponses(db, proprias, { initialize: false });
    return { inicio: plano.inicio, fim: plano.fim, designacoes: lista.map(item => ({
      data: dateKey(item.data_reuniao), categoria: item.categoria, parte: item.nome_parte, resposta: item.resposta,
    })) };
  }
  if (op === 'meus_relatorios') {
    const { rows } = await db.query(`SELECT mes,ano_servico,participou_ministerio,pioneiro_auxiliar,estudos_biblicos,horas
      FROM relatorios_mensais WHERE publicador_id=$1 AND ano_servico IN (
        SELECT DISTINCT ano_servico FROM relatorios_mensais WHERE publicador_id=$1
          AND ($2::int IS NULL OR ano_servico::int=$2) ORDER BY ano_servico DESC LIMIT 2
      ) ORDER BY ano_servico DESC,mes`, [id, args.ano_servico ?? null]);
    return { relatorios: rows };
  }
  if (op === 'meus_territorios') {
    const lista = await personalTerritories(db, id, hoje);
    return { territorios: lista.map(({ numero, data, status }) => ({ numero, data, status })) };
  }
  if (op === 'avisos_recusas') {
    const { cursor, temMais, avisos } = await getRefusalUpdates(db, id, hoje, plano.apos);
    return { cursor, temMais, avisos };
  }
  if (op === 'mapas_territorios') {
    const resultado = plano.saidaId ? await mensagemSaidaMuse(db, plano.saidaId) : await mapasTerritoriosMuse(db, plano.numeros);
    return { texto: resultado.texto };
  }
  if (op === 'agenda_campo') {
    const { texto, saidas, distribuicao, paginacao } = await agendaCampoMuse(db, plano, args.pagina ?? 1);
    return { texto, saidas, distribuicao, paginacao };
  }
  const agenda = ['designacoes','confirmacoes'].includes(op);
  const permissoes = { pages: { assistente: true, designacoes: agenda, relatorios: !agenda },
    actions: { designacoes_confirmacoes: op === 'confirmacoes', s21_visualizar: op === 'horas' } };
  const resultado = op === 'territorios_campo' ? await consultarTerritorios(db, plano, hoje)
    : op === 'consultar_presencas' ? await consultarPresencasMuse(db, plano)
    : await executarConsultaAssistente(db, permissoes, plano, hoje, agenda ? { paginaAgenda: args.pagina ?? 1 } : {});
  return { texto: resultado.texto.replace(/\[.*?\]\(\/admin\/[^)]*\)/g, '').trim(), paginacao: resultado.paginacao };
}

export async function chamar(db, id, token, ops, op, args = {}) {
  const permitido = lista => lista.includes(op) && (op !== 'mapas_territorios' || !args.saidaId || lista.includes('agenda_campo'));
  if (!args || typeof args !== 'object' || Array.isArray(args)) return { erro: 'Parâmetros inválidos.' };
  if (op === 'acesso' && !Object.keys(args).length) return {
    mensagem: apresentarAcesso(ops),
    consultas: ops, somenteLeitura: true,
  };
  if (!permitido(ops)) return { erro: 'Consulta não autorizada.' };
  const hoje = todayInBrazil();
  if (Object.keys(args).some(k => !Object.hasOwn(campos[op], k))) return { erro: 'Filtro inválido.' };
  if (op === 'visao_geral' && 'secao' in args && !campos.visao_geral.secao.enum.includes(args.secao))
    return { erro: 'Escolha reuniões, eventos, mural ou tudo.' };
  if (Object.hasOwn(consultasPessoais, op) && (!Number.isSafeInteger(id) || id < 1))
    return { erro: 'Conta inválida.' };
  if (op === 'meus_relatorios' && 'ano_servico' in args &&
      (!Number.isInteger(args.ano_servico) || args.ano_servico < 1900 || args.ano_servico > 9999))
    return { erro: 'Informe o ano de serviço com quatro dígitos.' };
  let plano;
  if (op === 'campo_fim_de_semana') {
    const dia = new Date(hoje + 'T12:00:00Z').getUTCDay();
    const sabado = addCalendarDays(hoje, dia === 0 ? -1 : 6 - dia);
    const inicio = args.inicio ?? args.fim ?? sabado;
    const fim = args.fim ?? args.inicio ?? addCalendarDays(sabado, 1);
    plano = planoMuse({ operacao: 'agenda_campo', inicio, fim }, hoje);
  } else plano = op === 'minhas_designacoes'
    ? planoMuse({ operacao: 'designacoes', ...(Object.keys(args).length ? args : { inicio: hoje, fim: addCalendarDays(hoje, 29) }) }, hoje)
    : Object.hasOwn(consultasPessoais, op) ? {} : planoMuse({ ...args, operacao: op }, hoje);
  if (plano.erro) return plano;
  await db.query('BEGIN READ ONLY');
  await db.query("SET LOCAL statement_timeout = '8s'");
  const resultado = await consultar(db, id, op, plano, hoje, args);
  await db.query('COMMIT');
  if ((await autenticar(db, token, false))?.publicador_id !== id || !permitido(await acessoSetorial(db, id)))
    return { erro: 'Acesso alterado durante a consulta.' };
  await registerAuditLog(db, { userId: id, action: 'muse_mcp_consulta', entity: 'muse_mcp', details: { op } });
  return resultado;
}
