import { isAllowed } from '../access-control.js';

const prefixoConsulta = 'assistente:mensagem:v1\n';

export function podeConsultar(permissoes, acao) {
  if (!isAllowed(permissoes, 'assistente')) return false;
  if (acao === 'designacoes' || acao === 'vida_ministerio') return isAllowed(permissoes, 'designacoes');
  if (acao === 'confirmacoes') return isAllowed(permissoes, 'designacoes_confirmacoes', 'actions');
  if (acao === 'privilegios' || acao === 'substitutos' || acao === 'regras') return isAllowed(permissoes, 'privilegios_mecanicos_editar', 'actions');
  return false;
}

export function codificarResposta(texto, acao, confirmacao) {
  return acao || texto.startsWith(prefixoConsulta)
    ? prefixoConsulta + JSON.stringify({ acao, texto, confirmacao })
    : texto;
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
  if (confirmacao?.operacao === 'regras-mecanicas' && Array.isArray(confirmacao.linhas)
    && Array.isArray(confirmacao.pendentes) && confirmacao.pendentes.length) return confirmacao;
  if (!['excluir', 'liberar'].includes(confirmacao?.operacao)
    || !Array.isArray(confirmacao.opcoes) || !confirmacao.opcoes.length) return null;
  return confirmacao;
}

export function textoDaResposta(content, permissoes, paraModelo = false) {
  if (!content.startsWith(prefixoConsulta)) return content;
  const { acao, texto } = lerRespostaProtegida(content) || {};
  if (typeof texto === 'string') {
    if (acao === null) return texto;
    if (paraModelo) return 'O aplicativo já apresentou uma consulta. Consulte novamente para obter o dado atualizado.';
    if (podeConsultar(permissoes, acao)) return texto;
  }
  return 'Resultado oculto porque seu acesso a essa consulta mudou.';
}
