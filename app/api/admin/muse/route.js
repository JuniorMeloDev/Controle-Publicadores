import { randomBytes } from 'node:crypto';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserIdFromRequest } from '@/app/lib/server-access';
import { escoposValidos } from '@/app/lib/muse';
import { auditarMuse, hashMuse, lerPedidoMuse, poolMuse, respostaMuse } from '@/app/lib/muse-server';

async function gerenciar(request, metodo) {
  const negado = await authorizeRequest(request, metodo);
  if (negado) return negado;
  if (metodo !== 'GET' && request.headers.get('x-muse-config') !== '1') return respostaMuse({ erro: 'Acesso negado.' }, 403);
  const escopos = metodo === 'POST' ? (await lerPedidoMuse(request))?.escopos : [];
  if (metodo === 'POST' && !escoposValidos(escopos)) return respostaMuse({ erro: 'Escolha as consultas permitidas.' }, 400);
  let db;
  try {
    db = await poolMuse.connect();
    await db.query('BEGIN');
    const { rows: [piloto] } = await db.query(`SELECT p.escopos, p.expira_em, p.chave_hash IS NOT NULL AND p.expira_em > now() AS ativa
      FROM muse_piloto p JOIN acessos_app a USING (publicador_id)
      WHERE p.publicador_id = $1 AND a.super_admin IS TRUE FOR UPDATE OF p`, [getUserIdFromRequest(request)]);
    if (!piloto || (metodo === 'POST' && piloto.ativa)) {
      await db.query('ROLLBACK');
      return piloto ? respostaMuse({ erro: 'Revogue a chave atual antes de gerar outra.' }, 409)
        : respostaMuse({ erro: 'Piloto indisponível para esta conta.' }, 403);
    }
    let chave;
    if (metodo !== 'GET') {
      if (metodo === 'POST') chave = 'muse_' + randomBytes(32).toString('hex');
      const { rows: [estado] } = await db.query(`UPDATE muse_piloto SET chave_hash = $1, escopos = $2,
        expira_em = CASE WHEN $1::text IS NULL THEN NULL ELSE now() + interval '30 days' END,
        minuto = NULL, consultas = 0 RETURNING escopos, expira_em, chave_hash IS NOT NULL AS ativa`,
      [chave ? hashMuse(chave) : null, escopos]);
      Object.assign(piloto, estado);
      await auditarMuse(db, chave ? 'ativacao' : 'revogacao', 200);
    }
    const { rows: historico } = await db.query('SELECT evento, status, criado_em FROM muse_auditoria ORDER BY id DESC LIMIT 10');
    await db.query('COMMIT');
    return respostaMuse({ ...piloto, historico, chave });
  } catch {
    await db?.query('ROLLBACK').catch(() => {});
    return respostaMuse({ erro: 'Não foi possível acessar a configuração do Muse.' }, 503);
  } finally { db?.release(); }
}

export async function GET(request) { return gerenciar(request, 'GET'); }
export async function POST(request) { return gerenciar(request, 'POST'); }
export async function DELETE(request) { return gerenciar(request, 'DELETE'); }
