import { isAllowed } from '../access-control.js';
import { isCalendarDate } from '../meeting-calendar.js';
import { setoresPermitidosParaRegras } from './regras-setoriais.js';

const prefixoConsulta = 'assistente:mensagem:v1\n';

export function podeConsultar(permissoes, acao) {
  if (!isAllowed(permissoes, 'assistente')) return false;
  if (['designacoes', 'vida_ministerio', 'historico-campo'].includes(acao)) return isAllowed(permissoes, 'designacoes');
  if (acao === 'agenda-campo' || acao === 'planejar-campo') {
    return isAllowed(permissoes, 'designacoes') && (acao === 'agenda-campo' || isAllowed(permissoes, 'servico_campo_editar', 'actions'));
  }
  if (acao === 'confirmacoes') return isAllowed(permissoes, 'designacoes_confirmacoes', 'actions');
  if (acao === 'privilegios' || acao === 'substitutos') return isAllowed(permissoes, 'privilegios_mecanicos_editar', 'actions');
  if (acao === 'regras') {
    return isAllowed(permissoes, 'privilegios_mecanicos_editar', 'actions') || isAllowed(permissoes, 'designacoes_salvar', 'actions');
  }
  if (acao === 'regras-setoriais') return setoresPermitidosParaRegras(permissoes).length > 0;
  if (typeof acao === 'string' && acao.startsWith('regras-setoriais:')) {
    return setoresPermitidosParaRegras(permissoes).some(setor => acao === `regras-setoriais:${setor.id}`);
  }
  return false;
}

export function codificarResposta(texto, acao, confirmacao, periodoPrivilegios, pedido) {
  return acao || texto.startsWith(prefixoConsulta)
    ? prefixoConsulta + JSON.stringify({ acao, texto, confirmacao, periodoPrivilegios, pedido })
    : texto;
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

export function confirmacaoRegraPendente(mensagem) {
  if (mensagem?.role !== 'assistant') return null;
  const resposta = lerRespostaProtegida(mensagem.content);
  const confirmacao = resposta?.confirmacao;
  if (resposta?.acao !== 'regras') return null;
  if (['regras-mecanicas', 'regras-vida-ministerio'].includes(confirmacao?.operacao) && Array.isArray(confirmacao.linhas)
    && Array.isArray(confirmacao.pendentes) && confirmacao.pendentes.length) return confirmacao;
  if (!['excluir', 'liberar'].includes(confirmacao?.operacao)
    || !Array.isArray(confirmacao.opcoes) || !confirmacao.opcoes.length) return null;
  return confirmacao;
}

export function textoDaResposta(content, permissoes, paraModelo = false) {
  if (!content.startsWith(prefixoConsulta)) return content;
  const { acao, texto, pedido } = lerRespostaProtegida(content) || {};
  if (typeof texto === 'string') {
    if (acao === null) return texto;
    if (paraModelo) {
      const contexto = pedido?.acao === acao && podeConsultar(permissoes, acao)
        ? ` Consulta feita com estes parâmetros: ${JSON.stringify(pedido)}.`
        : '';
      return `O aplicativo já apresentou uma consulta. Consulte novamente para obter o dado atualizado.${contexto}`;
    }
    if (podeConsultar(permissoes, acao)) return texto;
  }
  return 'Resultado oculto porque seu acesso a essa consulta mudou.';
}
