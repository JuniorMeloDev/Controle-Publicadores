import { acessoMuse, auditarMuse, autenticarMuse, hashMuse, lerPedidoMuse, poolMuse, respostaMuse } from './muse-server.js';

const camposConfirmacao = (item, permitidos) => item && typeof item === 'object' && !Array.isArray(item) &&
  Object.keys(item).length === permitidos.length && permitidos.every(k => Object.hasOwn(item, k));

export async function processarAcaoMuse(request, { confirmar, evento, acao, executar, conflito, negado, falha, aposGravar }) {
  const auth = request.headers.get('authorization') || '';
  if (!/^Bearer muse_[0-9a-f]{64}$/.test(auth)) return respostaMuse({ erro: 'Chave inválida.' }, 401);
  const hash = hashMuse(auth.slice(7));
  const pedido = await lerPedidoMuse(request, confirmar ? 4096 : 131072);
  if (!pedido || (confirmar && (!camposConfirmacao(pedido, ['propostaId', 'confirmar']) || pedido.confirmar !== true ||
      typeof pedido.propostaId !== 'string'))) return respostaMuse({ erro: 'Pedido inválido. Confira os dados da prévia.' }, 400);
  let db;
  try {
    db = await poolMuse.connect();
    const piloto = await autenticarMuse(db, hash);
    if (!piloto) return respostaMuse({ erro: 'Chave inválida ou expirada.' }, 401);
    if (piloto.consultas > 30) return respostaMuse({ erro: 'Aguarde o próximo minuto.' }, 429);
    await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await db.query("SET LOCAL statement_timeout = '10s'");
    const { rows: [atual] } = await db.query(`SELECT p.proposta,p.publicador_id,p.escopos,a.super_admin
      FROM muse_piloto p JOIN acessos_app a USING(publicador_id)
      WHERE p.publicador_id=$1 AND p.chave_hash=$2 AND p.expira_em>clock_timestamp()
      AND a.super_admin IS TRUE FOR UPDATE OF p FOR SHARE OF a`, [piloto.publicador_id, hash]);
    const acesso = atual && await acessoMuse(db, atual);
    let [status, body, avisos] = acesso?.acoes?.includes(acao)
      ? await executar(db, piloto.publicador_id, pedido, atual.proposta, confirmar, acesso.registros, acesso)
      : [403, { erro: negado }];
    if (status === 200 && !(await db.query('SELECT 1 FROM muse_piloto WHERE publicador_id=$1 AND expira_em>clock_timestamp()', [piloto.publicador_id])).rows.length) {
      status = 401;
      body = { erro: 'Chave expirada.' };
    }
    if (status !== 200) await db.query('ROLLBACK');
    await auditarMuse(db, evento, status);
    if (status === 200) await db.query('COMMIT');
    if (status === 200 && avisos?.length) aposGravar?.(avisos);
    return respostaMuse(body, status);
  } catch (e) {
    await db?.query('ROLLBACK').catch(() => {});
    const conhecido = [400, 404, 409, 422].includes(e.status);
    const status = conhecido ? e.status : ['40001', '23505', '23503', '40P01'].includes(e.code) ? 409 : 503;
    if (db) await auditarMuse(db, evento, status).catch(() => {});
    return respostaMuse({ erro: conhecido ? e.message : status === 409 ? conflito : falha }, status);
  } finally { db?.release(); }
}
