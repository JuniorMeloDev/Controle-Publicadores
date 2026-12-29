import { Pool } from '@neondatabase/serverless';
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server.js';

export const poolMuse = new Pool({ connectionString: process.env.POSTGRES_URL });

export const hashMuse = chave => createHash('sha256').update(chave).digest('hex');
export const respostaMuse = (body, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});

export async function auditarMuse(db, evento, status) {
  await db.query('INSERT INTO muse_auditoria (evento, status) VALUES ($1, $2)', [evento, status]);
}

export async function lerPedidoMuse(request) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = Buffer.alloc(4096);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, size);
      size += value.length;
    }
    return JSON.parse(bytes.toString('utf8', 0, size));
  } catch { return null; }
}
