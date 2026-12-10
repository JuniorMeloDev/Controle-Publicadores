export function nomeDeTratamento(usuario) {
  const limpar = nome => (nome || '').replace(/[^\p{L}\p{M}\p{N} .'’-]/gu, ' ')
    .replace(/\s+/gu, ' ').trim().slice(0, 80).trim();
  const primeiroNome = usuario?.nome_completo?.trim().split(/\s+/u)[0];
  return limpar(usuario?.nome_chamado) || limpar(primeiroNome);
}
