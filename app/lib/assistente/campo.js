import { prepararTerritorio, consultarTerritorios } from './territorios.js';
import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { addCalendarDays, isCalendarDate } from '../meeting-calendar.js';
import { formatDateBR } from '../date-format.js';
import { FIELD_MODES, fieldOutingTerritorySummary } from '../field-service.js';
import { generateFieldSchedule } from '../field-planner.js';
import { readFieldService } from '../field-service-server.js';
import { extrairPeriodoMensal } from './planejamento.js';
import { chaveDaRegraDeCampo, lerRegrasSetoriais, limitesDePrioridade, setoresComRegras } from './regras-setoriais.js';
import { consultaNaoPermitida, podeConsultar, ultimaConsulta } from './politica.js';
import { formatosRelatorio, removerFormato } from './formato-relatorio.js';
import { consultarMetricas, inicioDaCobertura, pedidoDeMetricas, situacaoDoTerritorio } from './metricas-campo.js';

const setor = setoresComRegras.find(item => item.id === 'servico_campo');
const audience = 'assistente:confirmar-campo';
const dias = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
const padrao = { terca: 'Paulo César', quarta: 'Fabrício', quinta: 'Ives', sabado: '' };
const quantidades = { um: 1, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const horaValida = /^(?:[01]\d|2[0-3]):[0-5]\d$/;
const assuntoDeCampo = /\b(?:servico de campo|considerac(?:ao|oes) de campo|(?:programacao|agenda|escala|saida)s? de campo)\b/;
const outroAssuntoDeEscala = /\b(?:privilegios?|vida e ministerio|discursos? publicos?|limpeza(?: semanal)?|reunioes?)\b/;
const mudancaDeCampo = /\b(?:roteiro|esboco|tema|versiculo|texto biblico|transfer\w*|cancel\w*|alter\w*|troc\w*|edite|editar)\b/;
const numeroDeTerritorio = /\bterritorio\s+(?:(?:n[º°.]|numero)\s*)?(\d{1,9})\b/;
const continuacaoDeHistorico = /^(?:e\s+)?(?:(?:a ultima|as (?:(?:3|tres) )?ultimas)(?: (?:datas?|conclusoes?))?(?: (?:do|de|para o) )?(?:territorio\s+\d{1,9})?|(?:(?:o|do)\s+)?(?:territorio\s+)?\d{1,9})(?:\s+(?:por favor|tambem))?[.!?]*$/;
const verbosDePrevia = 'monte|montar|gere|gerar|planeje|planejar|prepare|preparar|crie|criar|cadastre|cadastrar|agende|agendar|sugira|sugerir|sugestao|simule|simular|previa';
const pedidoDePrevia = new RegExp(`\\b(?:${verbosDePrevia})\\b`);
const previaNegada = new RegExp(`\\b(?:nao|sem)\\s+(?:(?:quero|preciso de)\\s+)?(?:${verbosDePrevia})\\b`);
const normalizar = texto => texto.normalize('NFD').replace(/\p{M}/gu, '').trim().toLowerCase();
const diaDaSemana = data => new Date(`${data}T12:00:00Z`).getUTCDay();
const assinatura = previa => createHash('sha256').update(JSON.stringify(previa)).digest('hex');
const aviso = texto => ({ texto });

function periodoDoPedido(texto, hoje) {
  const dataBr = /\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(texto);
  const dataIso = /\b20\d{2}-\d{2}-\d{2}\b/.exec(texto)?.[0];
  const data = dataBr ? `${dataBr[3]}-${dataBr[2].padStart(2, '0')}-${dataBr[1].padStart(2, '0')}` : dataIso;
  if (data) return isCalendarDate(data) ? { inicio: data, fim: data } : {};
  const proximoDia = /\bproxim[oa]\s+(domingo|segunda|terca|quarta|quinta|sexta|sabado)\b/.exec(texto);
  if (proximoDia) {
    const distancia = (dias.indexOf(proximoDia[1]) - diaDaSemana(hoje) + 7) % 7 || 7;
    const escolhido = addCalendarDays(hoje, distancia);
    return { inicio: escolhido, fim: escolhido };
  }
  if (/\b(?:hoje|amanha)\b/.test(texto)) {
    const escolhido = /\bamanha\b/.test(texto) ? addCalendarDays(hoje, 1) : hoje;
    return { inicio: escolhido, fim: escolhido };
  }
  const mes = extrairPeriodoMensal(texto, hoje);
  if (mes) return mes;
  const proximo = /\b(?:proximo mes|mes que vem)\b/.test(texto);
  if (!proximo && !/\b(?:(?:este|esse|deste|desse|neste|nesse) mes|mes atual)\b/.test(texto)) return {};
  const ano = Number(hoje.slice(0, 4)), numero = Number(hoje.slice(5, 7)) + Number(proximo);
  return { inicio: new Date(Date.UTC(ano, numero - 1, 1)).toISOString().slice(0, 10),
    fim: new Date(Date.UTC(ano, numero, 0)).toISOString().slice(0, 10) };
}

function pedidoDeHistorico(texto, anterior = null) {
  if (mudancaDeCampo.test(texto)) return null;
  const numero = numeroDeTerritorio.exec(texto)?.[1];
  const historico = /\bhistorico\b/.test(texto);
  const perguntaSobreConclusao = /\b(?:ultima[s]?|quando|em que (?:dia|data)|qual foi a data)\b/.test(texto)
    && /\b(?:trabalhad[oa]s?|trabalharam|conclu\w*|feit[oa]s?|ultima (?:vez|data))\b/.test(texto);
  if (/\bterritorio\b/.test(texto) && (historico || perguntaSobreConclusao)) {
    const variasDatas = /\b(?:ultimas|(?:as )?(?:3|tres) (?:datas|conclusoes))\b/.test(texto);
    return { acao: 'historico-campo', ...(numero && { numero: Number(numero) }),
      limite: variasDatas || (historico && !perguntaSobreConclusao) ? 3 : 1 };
  }
  if (!continuacaoDeHistorico.test(texto)) return null;
  const limite = /\bultimas\b/.test(texto) ? 3 : /\bultima\b/.test(texto) ? 1 : anterior?.limite;
  if (!anterior && !(limite && numero)) return null;
  const numeroCurto = /^(?:e\s+)?(?:o\s+|do\s+)?(\d{1,9})(?:\s+(?:por favor|tambem))?[.!?]*$/.exec(texto)?.[1];
  return { acao: 'historico-campo', numero: numero || numeroCurto ? Number(numero || numeroCurto) : anterior?.numero, limite };
}

function acompanharTerritorio(texto, original, hoje) {
  if (!/\b(?:territorios?|pendencias? de campo|resultados? de campo)\b/.test(texto) || /\b(?:pdf|excel|relatorio|quadras? pendentes)\b/.test(texto)) return null;
  const numero = Number(numeroDeTerritorio.exec(texto)?.[1]) || undefined;
  const consulta = (visao, filtros = {}) => ({ acao: 'territorios-campo', visao, ...(numero && { numero }), ...filtros });
  const acao = comando => ({ acao: 'atualizar-territorio-campo', comando });
  const dia = texto.match(/\bdia (\d{1,2})\b(?!\/)/);
  const data = periodoDoPedido(texto, hoje).inicio || (dia && hoje.slice(0,8) + dia[1].padStart(2,'0')) || (/\bontem\b/.test(texto) ? addCalendarDays(hoje,-1) : hoje);
  if (!/\b(?:nao quero|nao envie|nao transfira|nao registre|nao marque|como faco|como posso)\b/.test(texto)) {
    if (/\b(?:marque|registre|transfira|informe|marcar|registrar|transferir)\b/.test(texto) &&
        /\b\d{1,2}\/\d{1,2}\b|\b20\d{2}-\d{2}-\d{2}\b/.test(texto) && !periodoDoPedido(texto, hoje).inicio)
      return { acao: 'atualizar-territorio-campo', erro: 'Informe a data completa no formato DD/MM/AAAA.' };
    if (/\b(?:envie|enviar|envia|mande|mandar|manda)\b.*\blembretes?\b/.test(texto)) {
      if (numero && !/\bterritorios\b/.test(texto)) return acao({ acao: 'lembrar', numero });
      if (!numero && /\btodos\b/.test(texto) && /\batrasados\b/.test(texto) && !/\b(?:grupo|exceto|menos|apenas|somente|do|da|para o|para a)\b|\d/.test(texto)) return acao({ acao: 'lembrar', todos: true });
      return { acao: 'atualizar-territorio-campo', erro: 'Informe um território ou peça explicitamente todos os lembretes de resultados atrasados.' };
    }
    const transferir = texto.match(/\b(?:transfira|transferir|transfere|passe|passar)\b.*\bpara (?:o |a )?(.+?)(?: no dia \d+| hoje| ontem)?[.!?]*$/);
    if (numero && transferir) return acao({ acao: 'transferir', numero, responsavel: transferir[1], data });
    const resultado = /\bnao (?:foi )?trabalhado\b/.test(texto) ? 'nao_trabalhado' : /\bparcial\b/.test(texto) ? 'parcial' : /\bconcluid[oa]\b/.test(texto) ? 'concluido' : null;
    if (numero && resultado && !texto.includes('?') && /\b(?:marque|marca|marcar|registre|registrar|informe|ficou parcial|nao foi trabalhado)\b/.test(texto)) {
      const obs = original.split(/(?:porque |motivo[: ]+|parcial[.,: ]+|trabalhado[.,:] +)/i).slice(1).join(' ').trim();
      return acao({ acao: 'resultado', numero, resultado, data, ...(obs && { observacoes: obs }) });
    }
  }
  if (numero && /\bhistorico completo\b/.test(texto)) return consulta('historico');
  if (numero && /\b(?:situacao|status|como esta)\b/.test(texto)) return consulta('situacao');
  if (/\b(?:revisao|revisar)\b/.test(texto)) return consulta('revisao');
  if (/\b(?:reservados?|programados?)\b/.test(texto) && !pedidoDePrevia.test(texto)) return consulta('reservados', periodoDoPedido(texto, hoje));
  if (/\b(?:disponiveis|livres|ha mais tempo sem trabalhar)\b/.test(texto) && !pedidoDePrevia.test(texto)) return consulta('disponiveis');
  if (!/\b(?:mes|ano|semana|periodo|grupo|sem conclusao|dias|comparar|quadras)\b/.test(texto)) {
    const visao = /\batrasad[oa]s?\b/.test(texto) ? 'atrasados' : /\bparciais\b/.test(texto) ? 'parciais' :
      /\b(?:pendencias?|pendentes?|sem resultado)\b/.test(texto) ? 'pendencias' : null;
    if (visao) {
      const responsavel = /(?:pendencias de campo|territorios pendentes) (?:do|da|de) (.+?)[?.!]*$/.exec(texto)?.[1];
      return consulta(visao, responsavel ? { responsavel } : {});
    }
  }
  return null;
}

export function pedidoDeCampo(pergunta, hoje, mensagens = []) {
  const texto = normalizar(pergunta);
  const acompanhamento = acompanharTerritorio(texto, pergunta, hoje);
  if (acompanhamento) return acompanhamento;
  if (mudancaDeCampo.test(texto) || /\bprevisao do tempo\b/.test(texto)) return null;
  const formatos = formatosRelatorio(texto);
  if (formatos.length && !/\b(?:importe|importar|anexo|anexado|extrair|ler|leia|converter|analise o arquivo)\b/.test(texto)) {
    const anterior = ultimaConsulta(mensagens.at(-1));
    const consulta = removerFormato(texto);
    const repetir = !consulta || /^(?:(?:disso|isso|tudo|desses dados|com esses dados|da resposta|anterior|acima|completo|da tabela|dos dados|da consulta|do resultado|de campo) ?)+$/.test(consulta);
    if (repetir && ['agenda-campo', 'historico-campo', 'metricas-campo'].includes(anterior?.acao)) {
      return { ...anterior, pagina: 0, formatos };
    }
    if (/^(?:d[eo] )?(?:servico de )?campo$/.test(consulta)) {
      return { ...pedidoDeMetricas('cobertura dos territorios', hoje, []), formatos };
    }
    if (/\b(?:territorios?|cobertura|alertas? de campo|agenda de campo|servico de campo|relatorio .*grupo)\b/.test(texto) ||
      (anterior?.acao === 'metricas-campo' && /\b(?:grupo|conclusao|trabalhados|pendentes)\b/.test(consulta))) {
      const perguntaRelatorio = /^(?:do |dos |por )?grupos?\b/.test(consulta) ? 'territorios ' + consulta : consulta;
      const pedido = pedidoDeMetricas(perguntaRelatorio, hoje, mensagens) || pedidoDeHistorico(perguntaRelatorio);
      if (pedido) return { ...pedido, formatos };
      if (/\bagenda de campo\b/.test(consulta)) return { acao: 'agenda-campo', ...periodoDoPedido(consulta, hoje), formatos };
      if (/\bterritorios?\b/.test(consulta)) {
        const geral = pedidoDeMetricas('relatorio de ' + consulta, hoje, mensagens);
        if (geral) return { ...geral, formatos };
      }
    }
  }
  const metricas = pedidoDeMetricas(texto, hoje, mensagens);
  if (metricas) return metricas;
  const consultaHistorico = pedidoDeHistorico(texto);
  if (consultaHistorico) return consultaHistorico;
  if (continuacaoDeHistorico.test(texto)) {
    const anterior = mensagens.reduce((consulta, msg) => msg.role === 'user'
      ? pedidoDeHistorico(normalizar(msg.content), consulta)
      : consulta, null);
    if (anterior) return pedidoDeHistorico(texto, anterior);
  }
  if (/^(?:e|agora)\s+(?:em|no|na|para)\s+/.test(texto) && !outroAssuntoDeEscala.test(texto)) {
    const periodo = periodoDoPedido(texto, hoje);
    if (periodo.inicio) {
      const indice = mensagens.findLastIndex(msg => msg.role === 'user');
      const anterior = indice >= 0 && pedidoDeCampo(mensagens[indice].content, hoje, mensagens.slice(0, indice));
      if (['agenda-campo', 'planejar-campo'].includes(anterior?.acao)) return { ...anterior, ...periodo };
    }
  }
  if (/\bhistorico\b/.test(texto)) return null;
  if (!assuntoDeCampo.test(texto)) {
    if (!/\b(?:programacao|agenda|escala|saidas)\b/.test(texto) || outroAssuntoDeEscala.test(texto)) return null;
    const anterior = mensagens.findLast(msg => {
      if (msg.role !== 'user') return false;
      const conteudo = normalizar(msg.content);
      return assuntoDeCampo.test(conteudo) || outroAssuntoDeEscala.test(conteudo);
    });
    if (!anterior) return null;
    const assunto = normalizar(anterior.content);
    if (!assuntoDeCampo.test(assunto) || outroAssuntoDeEscala.test(assunto)) return null;
  }
  const montar = pedidoDePrevia.test(texto);
  if (montar && previaNegada.test(texto)) return null;
  if (!montar && !/\b(?:consulte|consultar|mostre|listar|liste|ver|qual|quais|quem|agenda|programacao)\b/.test(texto)) return null;
  const horario = /\bas\s+(\d{1,2}:\d{2})\b/.exec(texto)?.[1].padStart(5, '0');
  const quantidade = /\b(\d{1,3}|um|dois|tres|quatro|cinco|seis|sete|oito|nove|dez)\s+territorios?\b/.exec(texto)?.[1];
  const numero = numeroDeTerritorio.exec(texto)?.[1];
  const periodo = periodoDoPedido(texto, hoje);
  const dirigente = periodo.inicio && periodo.inicio === periodo.fim
    ? /\b(?:dirigente\s+|com\s+)(?!\d|(?:um|dois|tres|quatro|cinco|seis|sete|oito|nove|dez|territorios?)\b)([\p{L}][\p{L} '-]{0,119}?)(?=\s+(?:as\s+\d|e\s+|no\s+|na\s+|em\s+|com\s+)|[,.!?]|$)/u.exec(texto)?.[1].trim()
    : null;
  return { acao: montar ? 'planejar-campo' : 'agenda-campo', ...periodo,
    ...(horario && { horario }), ...(quantidade && { quantidade: quantidades[quantidade] ?? Number(quantidade) }),
    ...(numero && { numero: Number(numero) }), ...(dirigente && { dirigente }) };
}

function lerConfiguracao(linhas) {
  const valores = new Map();
  for (const linha of linhas) {
    const chave = chaveDaRegraDeCampo(linha);
    if (chave) valores.set(chave, linha.slice(linha.indexOf(':') + 1).trim());
  }
  return valores;
}

function regrasDoPeriodo(pedido, config, dados, inicio) {
  const grupos = dados.grupos.filter(grupo => grupo.ativo);
  const gruposAtivos = grupos.map(grupo => grupo.id);
  const superintendentes = new Set(grupos.map(grupo => grupo.superintendente_id).filter(Boolean));
  const regras = [], avisos = [], faltamHorarios = [];
  for (const dia of [2, 3, 4, 5, 6]) {
    const primeiraData = addCalendarDays(inicio, (dia - diaDaSemana(inicio) + 7) % 7);
    if (primeiraData > pedido.fim) continue;
    const chave = dias[dia], valor = config.get(chave);
    if ((!valor && dia === 5) || /^inativ[oa]$/iu.test(valor || '')) continue;
    const [horarioSalvo, nomeSalvo, qtdSalva, ...extras] = (valor || '').split('|').map(parte => parte.trim());
    const horario = pedido.horario || (/^pos reuniao$/.test(normalizar(horarioSalvo)) ? 'Pós reunião' : horarioSalvo);
    const quantidade = pedido.quantidade ?? (qtdSalva ? Number(qtdSalva) : 1);
    if (!horario) {
      faltamHorarios.push(chave);
      continue;
    }
    const sabado = dia === 6;
    if ((!horaValida.test(horario) && horario !== 'Pós reunião') || !Number.isInteger(quantidade)
      || quantidade < 1 || quantidade * (sabado ? Math.max(1, grupos.length) : 1) > 100 || extras.length) {
      return { erro: `Confira a regra de ${chave}. Use “${chave}: 09:00 | nome do dirigente | 1”.` };
    }
    if (sabado && !grupos.length) {
      avisos.push('Sábado ficou fora da prévia porque não há grupos ativos cadastrados.');
      continue;
    }
    const porDia = dados.publicadores.filter(pessoa => !sabado || superintendentes.has(pessoa.id));
    const nome = pedido.dirigente || nomeSalvo || padrao[chave];
    const nomeNormalizado = nome ? normalizar(nome) : '';
    const exatos = porDia.filter(pessoa => normalizar(pessoa.nome) === nomeNormalizado);
    const encontrados = exatos.length || !nomeNormalizado ? exatos
      : porDia.filter(pessoa => normalizar(pessoa.nome).startsWith(nomeNormalizado + ' '));
    if (nome && encontrados.length !== 1) avisos.push(`Confira o dirigente de ${chave}. “${nome}” não foi identificado de forma única entre os nomes permitidos.`);
    if (sabado && !porDia.length) avisos.push('Cadastre os superintendentes dos grupos ativos para escolher quem dirige no sábado.');
    regras.push({ dia, horario, quantidade, dirigente_publicador_id: encontrados.length === 1 ? encontrados[0].id : null,
      grupos: sabado ? gruposAtivos : [], reservarPorGrupo: sabado, modalidade: dia === 5 ? 'cartas' : 'territorio' });
  }
  if (faltamHorarios.length) return { erro: `Informe o horário de ${faltamHorarios.join(', ')} nas regras do chat ou indique um horário para esta prévia, como “Monte a programação de campo do próximo mês às 09:00”.` };
  return { regras, avisos, superintendentes };
}

async function prioridadeDosTerritorios(db, dados, hoje, fim, limites) {
  const inicio = inicioDaCobertura(hoje);
  const historico = new Map(dados.territorios.map(t => [t.id, { ultima: null, total: 0 }]));
  for (const { territorio_id, data_conclusao } of dados.designacoes) {
    const item = historico.get(territorio_id);
    if (!item || !data_conclusao || data_conclusao > hoje) continue;
    if (!item.ultima || item.ultima < data_conclusao) item.ultima = data_conclusao;
    if (data_conclusao >= inicio) item.total++;
  }
  const { rows } = await db.query(`SELECT territorio_id, max(data)::text AS data
    FROM campo_saida_resultados WHERE resultado = 'nao_trabalhado' AND data BETWEEN $1::date AND $2::date
    GROUP BY territorio_id`, [inicio, hoje]);
  for (const { territorio_id, data } of rows) {
    const item = historico.get(territorio_id);
    if (item && (!item.ultima || data > item.ultima)) item.semTrabalho = data;
  }
  const faixas = ['Sem histórico', 'Urgente', 'Prioritário', 'Atenção', 'Recente'];
  const indicadores = new Map();
  for (const [id, item] of historico) {
    const { faixa } = situacaoDoTerritorio(item, hoje, limites);
    indicadores.set(id, { ...item, faixa });
  }
  // A ordem das datas pode variar na distribuição mensal. Conte também as
  // reservas posteriores já feitas na prévia, sem tratá-las como conclusões.
  function ordenarTerritorios(candidatos, agenda) {
    const reservas = new Map();
    for (const saida of agenda) {
      if (saida.data < hoje || saida.data > fim) continue;
      for (const id of saida.territorios) reservas.set(id, (reservas.get(id) || 0) + 1);
    }
    candidatos.sort((a, b) => {
      const x = indicadores.get(a.id), y = indicadores.get(b.id);
      return (reservas.get(a.id) || 0) - (reservas.get(b.id) || 0)
        || faixas.indexOf(x.faixa) - faixas.indexOf(y.faixa)
        || x.total - y.total
        || Number(Boolean(y.semTrabalho)) - Number(Boolean(x.semTrabalho))
        || (x.ultima || '').localeCompare(y.ultima || '')
        || a.numero - b.numero;
    });
  }
  return { ordenarTerritorios, indicadores, inicio };
}

export async function executarPedidoDeCampo(db, permissoes, pedido, publicadorId, hoje) {
  if (!podeConsultar(permissoes, pedido.acao)) return aviso(consultaNaoPermitida);
  const { inicio, fim, acao } = pedido;
  if (acao === 'territorios-campo') return { acao, ...await consultarTerritorios(db, pedido, hoje) };
  if (acao === 'atualizar-territorio-campo') {
    if (pedido.erro) return aviso(pedido.erro);
    try {
      const plano = await prepararTerritorio(db, pedido.comando, hoje);
      return { acao, texto: 'Confira a prévia antes de confirmar.\n' + plano.texto,
        previa: { tipo: 'territorio', texto: plano.texto, assinatura: plano.assinatura } };
    } catch (error) {
      if (error.status === 422) return aviso(error.message);
      throw error;
    }
  }
  if (acao === 'metricas-campo') return consultarMetricas(db, pedido, publicadorId, hoje);
  if (acao === 'historico-campo') {
    const { numero } = pedido;
    if (!Number.isInteger(numero) || numero < 1) return aviso('Informe o número do território. Por exemplo, “Quando o território 21 foi trabalhado pela última vez?”.');
    const { rows: [territorio] } = await db.query(`SELECT t.numero, ARRAY(
      SELECT DISTINCT d.data_conclusao::text AS data FROM campo_designacoes d
      WHERE d.territorio_id = t.id AND d.data_conclusao <= $2::date
      ORDER BY data DESC LIMIT $3
    ) AS conclusoes FROM campo_territorios t WHERE t.numero = $1`, [numero, hoje, pedido.limite === 3 ? 3 : 1]);
    if (!territorio) return { acao, texto: `O território ${numero} não foi encontrado no cadastro.` };
    const datas = territorio.conclusoes.map(data => formatDateBR(data));
    if (!datas.length) return { acao, texto: `O território ${numero} ainda não tem uma conclusão registrada.` };
    return { acao, texto: pedido.limite === 3
      ? `### Conclusões recentes do território ${numero}\n\n- ${datas.join('\n- ')}`
      : `A última conclusão registrada do **território ${numero}** foi em **${datas[0]}**.` };
  }
  if (!isCalendarDate(inicio) || !isCalendarDate(fim) || fim < inicio || (Date.parse(fim) - Date.parse(inicio)) / 86400000 > 92) {
    return aviso('Informe uma data ou um mês para a agenda de campo. Por exemplo, “Consulte a agenda de campo do próximo mês”.');
  }
  const dados = await readFieldService(db, { planejamento: true });
  if (acao === 'agenda-campo') {
    const periodo = inicio === fim ? formatDateBR(inicio) : `${formatDateBR(inicio)} a ${formatDateBR(fim)}`;
    const linhas = dados.saidas.filter(saida => saida.data >= inicio && saida.data <= fim).map(saida => {
      const dirigente = dados.publicadores.find(pessoa => pessoa.id === saida.dirigente_publicador_id)?.nome || 'A definir';
      const local = dados.locais.find(item => item.id === saida.local_id)?.nome;
      const detalhe = saida.modalidade === 'territorio' ? fieldOutingTerritorySummary(saida, dados).replaceAll('\n', ' · ') : '';
      return `- ${formatDateBR(saida.data)} · ${saida.horario} · ${FIELD_MODES[saida.modalidade]} · ${dirigente}${local ? ' · ' + local : ''}${detalhe ? ' · ' + detalhe : ''}`;
    });
    return { acao, texto: linhas.length ? `### Agenda de campo\n\n${periodo}\n\n${linhas.join('\n')}` : `Nenhuma saída cadastrada no período de ${periodo}.` };
  }
  if (fim < hoje) return aviso('Escolha uma data de hoje em diante para planejar novas saídas.');
  if (pedido.numero && inicio !== fim) return aviso('Informe uma data específica para sugerir um território pelo número.');
  const aPartir = inicio < hoje ? hoje : inicio;
  const [salvas] = await lerRegrasSetoriais(db, publicadorId, [setor]);
  const config = lerConfiguracao(salvas?.textos || []);
  const intervalo = Number(config.get('intervalo minimo')?.replace(/\s+dias?$/iu, '') ?? 10);
  if (!Number.isInteger(intervalo) || intervalo < 10 || intervalo > 365) return aviso('Cadastre um intervalo mínimo de 10 a 365 dias, por exemplo “Intervalo mínimo: 10”.');
  const parametros = regrasDoPeriodo(pedido, config, dados, aPartir);
  if (parametros.erro) return aviso(parametros.erro);
  if (!parametros.regras.length) return aviso(parametros.avisos[0] || 'Nenhum dia está ativo no período escolhido.');
  const limites = limitesDePrioridade(salvas?.textos.find(l => chaveDaRegraDeCampo(l) === 'prioridade dos territorios'));
  if (!limites) return aviso('Confira a regra de prioridade dos territórios. Use três limites crescentes em dias.');
  const prioridade = await prioridadeDosTerritorios(db, dados, hoje, fim, limites);
  const configuracao = { inicio: aPartir, fim, intervalo, ordenarTerritorios: prioridade.ordenarTerritorios,
    regras: parametros.regras,
    aceitarSemSugestoes: true, numeroSolicitado: pedido.numero };
  const cronologica = generateFieldSchedule(dados, configuracao);
  const distribuida = aPartir === fim ? cronologica : generateFieldSchedule(dados, { ...configuracao, distribuirNoMes: true });
  const totalSugerido = previa => previa.rows.reduce((total, row) => total + row.territorios.length, 0);
  const distintos = previa => new Set(previa.rows.flatMap(row => row.territorios)).size;
  const ganho = totalSugerido(distribuida) - totalSugerido(cronologica);
  const { rows, warnings } = ganho > 0 || (ganho === 0 && distintos(distribuida) >= distintos(cronologica)) ? distribuida : cronologica;
  if (!rows.length) return { acao, texto: ['A agenda já tem saída nos horários solicitados.', ...warnings].join('\n\n') };
  if (pedido.numero && !rows.some(row => row.territorios.length)) return aviso(`O território ${pedido.numero} está indisponível para essa data ou grupo.`);
  return {
    acao, texto: `Preparei ${rows.length} saída(s) de ${formatDateBR(aPartir)} a ${formatDateBR(fim)}. Confira as datas, os territórios e os dirigentes antes de salvar. Os dirigentes poderão receber avisos conforme as regras da congregação.`,
    previa: { tipo: 'campo', intervalo, rows, avisos: [...parametros.avisos, ...warnings],
      inicioCobertura: prioridade.inicio, fimCobertura: hoje, limites,
      publicadores: dados.publicadores, superintendentes: [...parametros.superintendentes].sort((a, b) => a - b),
      grupos: dados.grupos.filter(grupo => grupo.ativo).map(({ id, nome }) => ({ id, nome })),
      territorios: dados.territorios.filter(t => rows.some(row => row.territorios.includes(t.id)))
        .map(({ id, numero }) => ({ id, numero, ...prioridade.indicadores.get(id) })) },
  };
}

export function validarPreviaTerritorio(plano, token) {
  return assinatura({ tipo: 'territorio', texto: plano.texto, assinatura: plano.assinatura }) === token.assinatura;
}

export function comprovanteDeCampo(pedido, previa, publicadorId) {
  return jwt.sign({ pedido, assinatura: assinatura(previa) }, process.env.JWT_SECRET, {
    algorithm: 'HS256', subject: String(publicadorId), audience, expiresIn: '15m',
  });
}

export function verificarComprovanteDeCampo(token, publicadorId) {
  if (typeof token !== 'string' || token.length > 8192) return null;
  try {
    const dados = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'], audience, subject: String(publicadorId) });
    return ['planejar-campo','atualizar-territorio-campo'].includes(dados.pedido?.acao) && /^[a-f0-9]{64}$/.test(dados.assinatura) ? dados : null;
  } catch {
    return null;
  }
}

export function prepararGravacaoDeCampo(previa, comprovante, selecao) {
  if (!previa || assinatura(previa) !== comprovante.assinatura) return { erro: 'A agenda ou as regras mudaram. Peça uma nova prévia antes de salvar.', status: 409 };
  if (selecao.length < 1 || selecao.length > previa.rows.length) return { erro: 'Selecione pelo menos uma saída válida.', status: 422 };
  const escolhidas = new Set(), records = [];
  for (const item of selecao) {
    const { indice, dirigente } = item || {};
    const row = previa.rows[indice];
    if (!Number.isInteger(indice) || !row || escolhidas.has(indice)
      || !previa.publicadores.some(pessoa => pessoa.id === dirigente)
      || (diaDaSemana(row.data) === 6 && !previa.superintendentes.includes(dirigente))) {
      return { erro: 'Confira as saídas e escolha um dirigente autorizado para cada data selecionada.', status: 422 };
    }
    escolhidas.add(indice);
    records.push({ ...row, dirigente_publicador_id: dirigente });
  }
  return { records };
}
