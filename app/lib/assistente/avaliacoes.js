export const motivosAvaliacao = {
  interpretacao: 'Não entendeu a pergunta',
  incorreta: 'Resposta incorreta',
  regra: 'Não respeitou uma regra',
  publicador: 'Sugeriu um publicador indevido',
  incompleta: 'Resposta incompleta',
  outro: 'Outro motivo',
};

export function validarDetalhesAvaliacao(dados) {
  if (!dados || typeof dados !== 'object' || Array.isArray(dados)) return null;
  const { motivo, correcao = '', compartilhar = false } = dados;
  if (typeof motivo !== 'string' || !Object.hasOwn(motivosAvaliacao, motivo) ||
    typeof correcao !== 'string' || correcao.length > 1000 || correcao.includes('\0') ||
    typeof compartilhar !== 'boolean') return null;
  return { motivo, correcao: correcao.trim(), compartilhar };
}
