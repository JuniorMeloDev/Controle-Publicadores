function limparNome(nome) {
  return (nome || '').replace(/[^\p{L}\p{M}\p{N} .'’-]/gu, ' ')
    .replace(/\s+/gu, ' ').trim().slice(0, 80).trim();
}

export function nomeDeExibicao(usuario) {
  const primeiroNome = usuario?.nome_completo?.trim().split(/\s+/u)[0];
  return limparNome(usuario?.nome_chamado) || limparNome(primeiroNome);
}

export function nomeDeTratamento(usuario) {
  return limparNome(usuario?.nome_chamado).split(/\s+/u)[0] || '';
}
