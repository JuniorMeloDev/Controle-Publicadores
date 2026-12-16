export const formatosAnexo = Object.freeze({
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  webp: 'image/webp',
  pdf: 'application/pdf',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  ods: 'application/vnd.oasis.opendocument.spreadsheet',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  csv: 'text/csv',
  txt: 'text/plain',
  md: 'text/markdown',
});

export const limiteAnexos = 5;
export const limiteBytesAnexos = 4_000_000;
export const limiteBytesTexto = 100_000;
export const ajudaAnexos = 'Até 5 arquivos e 4 MB no total. Imagens JPG, PNG ou WebP, PDF, Excel, ODS, DOCX, PPTX, CSV, TXT e Markdown.';

export function tipoAnexo(nome) {
  const extensao = /\.([a-z0-9]+)$/i.exec(nome)?.[1].toLowerCase();
  return Object.hasOwn(formatosAnexo, extensao) ? formatosAnexo[extensao] : null;
}

export function validarAnexos(arquivos) {
  if (arquivos.length > limiteAnexos) return 'Anexe até 5 arquivos por mensagem.';
  let total = 0;
  for (const { name, size } of arquivos) {
    const tipo = tipoAnexo(name);
    if (!tipo) return `Formato de arquivo não suportado: ${name}.`;
    if (name.length > 255 || /\p{Cc}/u.test(name)) return 'Um dos arquivos tem um nome inválido.';
    if (!size) return `O arquivo ${name} está vazio.`;
    if (tipo.startsWith('text/') && size > limiteBytesTexto) return `O arquivo ${name} excede o limite de 100 KB para CSV, TXT e Markdown.`;
    total += size;
  }
  return total > limiteBytesAnexos ? 'Os anexos devem somar até 4 MB.' : null;
}
