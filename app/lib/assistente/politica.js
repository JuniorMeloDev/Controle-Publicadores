import { isAllowed } from '../access-control.js';

const prefixoConsulta = 'assistente:mensagem:v1\n';

export function podeConsultar(permissoes, acao) {
  if (!isAllowed(permissoes, 'assistente')) return false;
  if (acao === 'designacoes') return isAllowed(permissoes, 'designacoes');
  if (acao === 'confirmacoes') return isAllowed(permissoes, 'designacoes_confirmacoes', 'actions');
  if (acao === 'privilegios' || acao === 'substitutos' || acao === 'regras') return isAllowed(permissoes, 'privilegios_mecanicos_editar', 'actions');
  return false;
}

export function codificarResposta(texto, acao) {
  return acao || texto.startsWith(prefixoConsulta)
    ? prefixoConsulta + JSON.stringify({ acao, texto })
    : texto;
}

export function textoDaResposta(content, permissoes, paraModelo = false) {
  if (!content.startsWith(prefixoConsulta)) return content;
  try {
    const { acao, texto } = JSON.parse(content.slice(prefixoConsulta.length));
    if (typeof texto === 'string') {
      if (acao === null) return texto;
      if (paraModelo) return 'O aplicativo já apresentou uma consulta. Consulte novamente para obter o dado atualizado.';
      if (podeConsultar(permissoes, acao)) return texto;
    }
  } catch {
    // Conteúdo contextual inválido fica oculto.
  }
  return 'Resultado oculto porque seu acesso a essa consulta mudou.';
}
