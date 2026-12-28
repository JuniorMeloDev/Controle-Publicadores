const extensoes = /\b(?:pdf|xlsx|excel)\b/gi;

export function formatosRelatorio(texto) {
  const encontrados = (texto || '').match(extensoes) || [];
  return [...new Set(encontrados.map(f => f.toLowerCase() === 'pdf' ? 'pdf' : 'xlsx'))];
}

export function removerFormato(texto) {
  return texto.replace(/[.,?!:]+$/g, '')
    .replace(/\b(?:em |no |como |para |formato )?(?:pdf|xlsx|excel)(?:\s*(?:(?:e|ou|e em|ou em)\s+|[/,]\s*)(?:pdf|xlsx|excel))?\b/g, ' ')
    .replace(/[,:]/g, ' ').replace(/\s+/g, ' ').trim()
    .replace(/^(?:(?:por favor|voce|pode|consegue|me|quero|preciso|gere|gerar|faca|fazer|exporte|exportar|crie|criar|baixe|baixar|envie|enviar|mande|salve|salvar|um|uma|o|a|esse|este|essa|esta|arquivo|relatorio|planilha|tabela|resultado|em|no|formato|e)(?: |$))+/, '')
    .replace(/(?:\s+|^)(?:por favor|em|no formato|em formato|nos formatos)$/, '').trim();
}
