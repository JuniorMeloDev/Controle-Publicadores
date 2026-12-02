export const MAX_FIELD_MAP_BYTES = 10 * 1024 * 1024;

export async function prepareFieldMap(file) {
  if (!file || typeof file.arrayBuffer !== 'function' || !file.size) throw Object.assign(new Error('Selecione um PDF com conteúdo.'), { status: 400 });
  if (file.size > MAX_FIELD_MAP_BYTES) throw Object.assign(new Error('O arquivo ultrapassa 10 MB.'), { status: 400 });
  const originalName = String(file.name || '').split(/[\\/]/).pop().replace(/[\u0000-\u001f\u007f]/g, '').trim();
  if (!/\.pdf$/i.test(originalName)) throw Object.assign(new Error('O mapa deve ter extensão .pdf.'), { status: 400 });
  const name = Array.from(originalName.slice(0, -4)).slice(0, 176).join('') + originalName.slice(-4);
  const buffer = Buffer.from(await file.arrayBuffer());
  if (buffer.length > MAX_FIELD_MAP_BYTES) throw Object.assign(new Error('O arquivo ultrapassa 10 MB.'), { status: 400 });
  if (buffer.subarray(0, 5).toString() !== '%PDF-' || !buffer.subarray(-2048).includes(Buffer.from('%%EOF'))) throw Object.assign(new Error('O conteúdo do arquivo não é um PDF válido. Abra o arquivo e exporte uma nova cópia em PDF.'), { status: 400 });
  return { name, buffer };
}

export async function saveFieldMap(client, territoryId, file) {
  const key = territoryId ? `territorio-${territoryId}` : 'geral';
  const { rows } = await client.query(`INSERT INTO campo_mapas (chave, territorio_id, nome, conteudo, tamanho) VALUES ($1, $2, $3, $4, $5)
    ON CONFLICT (chave) DO UPDATE SET nome = EXCLUDED.nome, conteudo = EXCLUDED.conteudo, tamanho = EXCLUDED.tamanho, atualizado_em = NOW()
    RETURNING chave, territorio_id, nome, tamanho, atualizado_em`, [key, territoryId || null, file.name, file.buffer, file.buffer.length]);
  return rows[0];
}

