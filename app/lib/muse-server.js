import { Pool } from '@neondatabase/serverless';
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server.js';
import { REFUSAL_ASSIGNMENT_TYPES, refusalRecipientCondition } from './assignment-refusal-responsibles.js';
import { escoposMuse } from './muse.js';

export const poolMuse = new Pool({ connectionString: process.env.POSTGRES_URL });

// Recebe somente o titular autenticado pelo banco. A chave pode restringir o acesso, nunca ampliá-lo.
export async function acessoMuse(db, titular) {
  const consultas = Object.keys(escoposMuse).filter(op => op !== 'substituir' && titular.escopos.includes(op) &&
    (titular.super_admin === true || op === 'avisos_recusas'));
  if (titular.super_admin === true) return {
    consultas, areasRecusas: consultas.includes('avisos_recusas') ? Object.values(REFUSAL_ASSIGNMENT_TYPES) : [],
    ...(titular.escopos.includes('substituir') && { acoes: ['prepararSubstituicao', 'confirmarSubstituicao'] }),
  };
  if (!consultas.includes('avisos_recusas')) return { consultas, areasRecusas: [] };
  const origens = Object.keys(REFUSAL_ASSIGNMENT_TYPES);
  const { rows } = await db.query(`SELECT tipo.origem FROM publicadores p
    LEFT JOIN acessos_app a ON a.publicador_id=p.id
    LEFT JOIN grupos g ON g.id=p.grupo_id
    CROSS JOIN unnest($2::text[]) AS tipo(origem)
    WHERE p.id=$1 AND ${refusalRecipientCondition('tipo.origem')}`, [titular.publicador_id, origens]);
  return { consultas: rows.length ? consultas : [], areasRecusas: rows.map(row => REFUSAL_ASSIGNMENT_TYPES[row.origem]) };
}

export const hashMuse = chave => createHash('sha256').update(chave).digest('hex');

export async function autenticarMuse(db, hash) {
  const { rows: [piloto] } = await db.query(
    `UPDATE muse_piloto p SET minuto = date_trunc('minute', now()),
      consultas = CASE WHEN minuto = date_trunc('minute', now()) THEN consultas + 1 ELSE 1 END
     FROM acessos_app a WHERE a.publicador_id = p.publicador_id AND a.super_admin IS TRUE
     AND p.chave_hash = $1 AND p.expira_em > now() RETURNING p.escopos, p.consultas, p.publicador_id, a.super_admin`, [hash]);
  return piloto;
}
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
