import { isAllowed } from '../access-control.js';
import { isCalendarDate } from '../meeting-calendar.js';
import { setoresPermitidosParaRegras } from './regras-setoriais.js';
import { interpretarRegraDeSubstituicao } from './regras-substituicao.js';

const prefixoConsulta = 'assistente:mensagem:v1\n';
export const consultaNaoPermitida = 'Você não tem permissão para essa consulta';

export function acaoParaSubstituirRecusa(origem) {
  if (origem === 'vida_ministerio') return 'vida_ministerio';
  if (origem === 'privilegios_mecanicos') return 'substitutos';
  return null;
}

export function podeConsultar(permissoes, acao) {
  if (!isAllowed(permissoes, 'assistente')) return false;
  if (acao === 'conversar-regra') return true;
  if (acao === 'assistencia') return isAllowed(permissoes, 'relatorios');
  if (acao === 'horas-servico') return isAllowed(permissoes, 'relatorios') && isAllowed(permissoes, 's21_visualizar', 'actions');
  if (acao === 'assistencia-grupos') return podeConsultar(permissoes, 'assistencia') && podeConsultar(permissoes, 'grupos-publicadores');
  if (Array.isArray(acao)) {
    return acao.length > 0 && acao.every(item => typeof item === 'string' && podeConsultar(permissoes, item));
  }
  if (acao === 'dados-publicador') return isAllowed(permissoes, 'publicadores');
  if (acao === 'grupos-publicadores') return isAllowed(permissoes, 'publicadores') || isAllowed(permissoes, 'designacoes');
  if (acao === 'cartao-publicador') {
    return isAllowed(permissoes, 's21_visualizar', 'actions') &&
      (isAllowed(permissoes, 'publicadores') || isAllowed(permissoes, 'relatorios'));
  }
  const designacoes = isAllowed(permissoes, 'designacoes');
  if (['designacoes', 'comparar-pessoas', 'distribuicao', 'rodizio', 'vida_ministerio', 'historico-campo', 'metricas-campo', 'territorios-campo'].includes(acao)) return designacoes;
  if (acao === 'agenda-campo' || acao === 'planejar-campo' || acao === 'atualizar-territorio-campo') {
    return designacoes && (acao === 'agenda-campo' || isAllowed(permissoes, 'servico_campo_editar', 'actions'));
  }
  if (acao === 'confirmacoes') return designacoes && isAllowed(permissoes, 'designacoes_confirmacoes', 'actions');
  if (acao === 'privilegios' || acao === 'substitutos') return designacoes && isAllowed(permissoes, 'privilegios_mecanicos_editar', 'actions');
  if (acao === 'regras-substituicao') {
    return podeConfirmarSubstituicao(permissoes, 'substitutos') || podeConfirmarSubstituicao(permissoes, 'vida_ministerio');
  }
  if (['regras', 'regras-mecanicas', 'regras-vida-ministerio', 'regras-exclusoes'].includes(acao)) {
    const mecanicas = designacoes && isAllowed(permissoes, 'privilegios_mecanicos_editar', 'actions');
    const vidaMinisterio = designacoes && isAllowed(permissoes, 'designacoes_salvar', 'actions');
    if (acao === 'regras-mecanicas') return mecanicas;
    if (acao === 'regras-vida-ministerio') return vidaMinisterio;
    if (acao === 'regras-exclusoes') return mecanicas || vidaMinisterio;
    return mecanicas && vidaMinisterio;
  }
  if (acao === 'regras-setoriais') return setoresPermitidosParaRegras(permissoes).length > 0;
  if (typeof acao === 'string' && acao.startsWith('regras-setoriais:')) {
    return setoresPermitidosParaRegras(permissoes).some(setor => acao === `regras-setoriais:${setor.id}`);
  }
  return false;
}

export function podeConfirmarSubstituicao(permissoes, acao) {
  if (acao === 'substitutos') return podeConsultar(permissoes, acao);
  return acao === 'vida_ministerio' && podeConsultar(permissoes, acao) &&
    isAllowed(permissoes, 'designacoes_salvar', 'actions');
}

export function codificarResposta(texto, acao, confirmacao, periodoPrivilegios, pedido) {
  return acao || texto.startsWith(prefixoConsulta)
    ? prefixoConsulta + JSON.stringify({ acao, texto, confirmacao, periodoPrivilegios, pedido })
    : texto;
}

export function ultimaConsulta(mensagem) {
  if (mensagem?.role !== 'assistant') return null;
  const resposta = lerRespostaProtegida(mensagem.content);
  if (!resposta?.pedido || resposta.pedido.acao !== resposta.acao) return null;
  const pedido = resposta.pedido;
  // Consultas antigas podiam ter um intervalo padrão só no texto gerado pelo servidor.
  if (['designacoes', 'confirmacoes'].includes(pedido.acao) && !pedido.inicio && !pedido.fim) {
    const datas = /(?:\*\*\d+ designaç(?:ão|ões)\*\* · |no período de |^### (?:Confirmações de designações|Designações[^\n]*)\n\n)(\d{2}\/\d{2}\/\d{4}) a (\d{2}\/\d{2}\/\d{4})/m.exec(resposta.texto);
    if (datas) {
      const inicio = datas[1].split('/').reverse().join('-');
      const fim = datas[2].split('/').reverse().join('-');
      if (isCalendarDate(inicio) && isCalendarDate(fim) && inicio <= fim) return { ...pedido, inicio, fim };
    }
  }
  return pedido;
}

export function agendaParaConferencia(content, permissoes) {
  if (!content || !podeConsultar(permissoes, 'designacoes')) return null;
  const pedido = ultimaConsulta({ role: 'assistant', content });
  if (pedido?.acao !== 'designacoes' || pedido.corrigirPessoa ||
    !isCalendarDate(pedido.inicio) || !isCalendarDate(pedido.fim) || pedido.inicio > pedido.fim) return null;
  const { inicio, fim, pessoa, parte, categoria } = pedido;
  return { acao: 'designacoes', inicio, fim, pessoa, parte, categoria };
}

export function periodoDaConsultaDePrivilegios(mensagem) {
  if (mensagem?.role !== 'assistant') return null;
  const resposta = lerRespostaProtegida(mensagem.content);
  if (resposta?.acao !== 'privilegios') return null;
  const estruturado = resposta.periodoPrivilegios;
  if (isCalendarDate(estruturado?.inicio) && isCalendarDate(estruturado?.fim)) return { ...estruturado, salvo: true };

  const periodo = /^### Privilégios Mecânicos de [^\n]+\n\n(\d{2}\/\d{2}\/\d{4})(?: a (\d{2}\/\d{2}\/\d{4}))?\n/m.exec(resposta.texto);
  if (!periodo) return null;
  const iso = valor => valor.split('/').reverse().join('-');
  const inicio = iso(periodo[1]);
  const fim = iso(periodo[2] || periodo[1]);
  return isCalendarDate(inicio) && isCalendarDate(fim) ? { inicio, fim } : null;
}

function lerRespostaProtegida(content) {
  if (!content.startsWith(prefixoConsulta)) return null;
  try {
    return JSON.parse(content.slice(prefixoConsulta.length));
  } catch {
    return null;
  }
}

export function ofertaDeSubstituicao(mensagem, permissoes) {
  if (mensagem?.role !== 'assistant') return null;
  const resposta = lerRespostaProtegida(mensagem.content);
  return podeConfirmarSubstituicao(permissoes, resposta?.acao) ? resposta.pedido?.oferta ?? null : null;
}

export function exibirOfertaDeSubstituicao(oferta) {
  if (!oferta) return undefined;
  const { id, nome, excecao, confirmada } = oferta;
  return { id, nome, excecao, confirmada };
}

export function marcarSubstituicaoConfirmada(content) {
  const resposta = lerRespostaProtegida(content);
  resposta.pedido.oferta.confirmada = true;
  return prefixoConsulta + JSON.stringify(resposta);
}

export function normalizarEscolhaSubstituto(texto) {
  return texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
}

function lerPedidoSubstituto(pergunta) {
  const texto = normalizarEscolhaSubstituto(pergunta);
  if (/^(?:pode |me )?(?:(?:sugira|sugerir|tente|tentar|busque|buscar)(?: um substituto)? (?:de novo|novamente)|repita(?: a sugestao)?)(?: por favor)?$/u.test(texto)) {
    return { tipo: 'repetir' };
  }
  if (/^(?:(?:me |pode )?(?:sugira|sugerir|mostre|mostrar|liste|listar) )?(?:outr[oa](?:s (?:opcoes|nomes|pessoas)| (?:opcao|nome|pessoa|substituto))?|mais (?:opcoes|nomes))(?: por favor)?$/u.test(texto)) {
    return { tipo: 'alternativas' };
  }
  const nome = /^(?:por favor )?(?:coloque|ponha|escolha|escolhi|prefiro|selecione|selecionei|pode ser|use|troque por|substitua por|vou de) (?:(?:o|a) )?(.+?)(?: por favor)?$/u.exec(texto)?.[1];
  return nome && nome.length <= 120 ? { tipo: 'escolher', nome } : null;
}

function escolherAlternativa(pergunta, alternativas) {
  const nome = normalizarEscolhaSubstituto(pergunta);
  if (!nome || nome.length > 120) return null;
  return alternativas?.some(opcao => {
    const exibido = normalizarEscolhaSubstituto(opcao);
    return exibido === nome || exibido.startsWith(nome + ' ');
  }) ? { tipo: 'escolher', nome } : null;
}

export function pedidoDeSubstituicaoEmConversa(mensagens, pergunta, { somenteCandidatosExibidos = false } = {}) {
  // Conversas anteriores podiam exibir uma lista sem guardar o vínculo com a recusa.
  for (let i = mensagens.length - 1; i >= 0; i -= 2) {
    const mensagem = mensagens[i];
    if (mensagem?.role !== 'assistant') return null;
    const resposta = lerRespostaProtegida(mensagem.content);
    const anterior = resposta?.pedido;
    if (anterior?.recusaId) {
      const pedido = pergunta === anterior.pergunta ? { tipo: 'repetir' }
        : lerPedidoSubstituto(pergunta) || escolherAlternativa(pergunta, anterior.alternativas);
      if (somenteCandidatosExibidos && pedido?.tipo === 'escolher') {
        const nomes = [...(anterior.alternativas || []), anterior.oferta?.nome].filter(Boolean);
        if (!escolherAlternativa(pedido.nome, nomes)) return null;
      }
      return pedido && { ...pedido, recusaId: anterior.recusaId,
        ...(pedido.tipo !== 'repetir' && {
          candidatosExibidos: anterior.candidatosExibidos ?? [anterior.ultimoCandidatoId ?? anterior.oferta?.publicadorId].filter(Boolean),
          nomesExibidos: anterior.nomesExibidos ?? (anterior.candidatosExibidos ? [] : anterior.alternativas ?? []),
          alternativas: anterior.alternativas,
        }) };
    }
    const entrada = mensagens[i - 1];
    if (entrada?.role === 'user' && (resposta?.acao === 'regras-substituicao' || interpretarRegraDeSubstituicao(entrada.content))) continue;
    if (!['vida_ministerio', 'substitutos'].includes(resposta?.acao) || !resposta.texto?.startsWith('### Substitutos para ')
        || entrada?.role !== 'user') return null;
    if (!lerPedidoSubstituto(entrada.content)) {
      const lista = mensagens[i - 2];
      const anterior = lista?.role === 'assistant' && lerRespostaProtegida(lista.content);
      if (!anterior?.pedido?.recusaId || anterior.acao !== resposta.acao ||
          anterior.texto.split('\n\n', 2).join('\n\n') !== resposta.texto.split('\n\n', 2).join('\n\n') ||
          !escolherAlternativa(entrada.content, anterior.pedido.alternativas)) return null;
    }
  }
  return null;
}

export function confirmacaoRegraPendente(mensagem) {
  if (mensagem?.role !== 'assistant') return null;
  const resposta = lerRespostaProtegida(mensagem.content);
  const confirmacao = resposta?.confirmacao;
  if (['conversar-regra', 'grupos-publicadores'].includes(resposta?.acao) && confirmacao?.operacao === 'conversar-regra') return confirmacao;
  if (!['regras', 'regras-mecanicas', 'regras-vida-ministerio', 'regras-exclusoes', 'grupos-publicadores'].includes(resposta?.acao)) return null;
  if (confirmacao?.operacao === 'regras-vida-ministerio' &&
      ['nomes-exclusao', 'adicionar-exclusao'].includes(confirmacao.etapa)) return confirmacao;
  if (['regras-mecanicas', 'regras-vida-ministerio'].includes(confirmacao?.operacao) && Array.isArray(confirmacao.linhas)
    && Array.isArray(confirmacao.pendentes) && confirmacao.pendentes.length) return confirmacao;
  if (!['excluir', 'liberar'].includes(confirmacao?.operacao)
    || !Array.isArray(confirmacao.opcoes) || !confirmacao.opcoes.length) return null;
  return confirmacao;
}

export function podeCompartilharResposta(content, permissoes) {
  if (!content.startsWith(prefixoConsulta)) return true;
  const resposta = lerRespostaProtegida(content);
  return typeof resposta?.texto === 'string' && (resposta.acao === null || podeConsultar(permissoes, resposta.acao));
}

export function textoDaResposta(content, permissoes, paraModelo = false) {
  if (!content.startsWith(prefixoConsulta)) return content;
  const { acao, texto, pedido } = lerRespostaProtegida(content) || {};
  if (typeof texto === 'string') {
    if (acao === null) return texto;
    if (paraModelo) {
      const contexto = pedido?.acao === acao && podeConsultar(permissoes, acao)
        ? ` Consulta feita com estes parâmetros: ${JSON.stringify(pedido, (chave, valor) => ['idsRanking', 'ranking'].includes(chave) ? undefined : valor)}.`
        : '';
      return `O aplicativo já apresentou uma consulta. Consulte novamente para obter o dado atualizado.${contexto}`;
    }
    if (podeConsultar(permissoes, acao)) return texto;
  }
  return 'Resultado oculto porque seu acesso a essa consulta mudou.';
}
