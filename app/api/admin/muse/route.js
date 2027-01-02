import { randomBytes } from 'node:crypto';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserIdFromRequest } from '@/app/lib/server-access';
import { escoposValidos } from '@/app/lib/muse';
import { auditarMuse, hashMuse, lerPedidoMuse, poolMuse, respostaMuse } from '@/app/lib/muse-server';

const estadoChave = `escopos, CASE WHEN isfinite(expira_em) THEN expira_em END AS expira_em,
  encode(sha256(convert_to(chave_hash, 'UTF8')), 'hex') AS versao_chave,
  chave_hash IS NOT NULL AND expira_em > now() AS ativa`;

async function gerenciar(request, metodo) {
  const negado = await authorizeRequest(request, metodo);
  if (negado) return negado;
  if (metodo !== 'GET' && request.headers.get('x-muse-config') !== '1') return respostaMuse({ erro: 'Acesso negado.' }, 403);
  const editar = metodo === 'PATCH';
  const dados = editar || metodo === 'POST' ? await lerPedidoMuse(request) : { escopos: [] };
  const escopos = dados?.escopos;
  if ((editar || metodo === 'POST') && !escoposValidos(escopos)) return respostaMuse({ erro: 'Escolha as consultas permitidas.' }, 400);
  const titular = getUserIdFromRequest(request);
  let db;
  try {
    db = await poolMuse.connect();
    await db.query('BEGIN');
    const { rows: [piloto] } = await db.query(`SELECT ${estadoChave}
      FROM muse_piloto p JOIN acessos_app a USING (publicador_id)
      WHERE p.publicador_id = $1 AND a.super_admin IS TRUE FOR UPDATE OF p`, [titular]);
    if (!piloto || (metodo === 'POST' && piloto.ativa)) {
      await db.query('ROLLBACK');
      return piloto ? respostaMuse({ erro: 'Revogue a chave atual antes de gerar outra.' }, 409)
        : respostaMuse({ erro: 'Piloto indisponível para esta conta.' }, 403);
    }
    let chave;
    if (editar) {
      const mesmaChave = piloto.ativa && piloto.versao_chave === dados.versao_chave;
      const mesmosEscopos = JSON.stringify(piloto.escopos) === JSON.stringify(dados.anteriores);
      const jaSalvo = JSON.stringify(piloto.escopos) === JSON.stringify(escopos);
      if (!mesmaChave || (!mesmosEscopos && !jaSalvo)) {
        await db.query('ROLLBACK');
        return respostaMuse({ erro: 'A chave ou as permissões mudaram. As alterações não foram salvas.' }, 409);
      }
      if (!jaSalvo) {
        const { rows: [salvo] } = await db.query('UPDATE muse_piloto SET escopos = $1::text[], proposta = NULL WHERE publicador_id = $2 RETURNING escopos', [escopos, titular]);
        piloto.escopos = salvo.escopos;
        await auditarMuse(db, 'permissoes', 200);
      }
    } else if (metodo !== 'GET') {
      if (metodo === 'POST') chave = 'muse_' + randomBytes(32).toString('hex');
      const { rows: [estado] } = await db.query(`UPDATE muse_piloto SET chave_hash = $1, escopos = $2,
        expira_em = CASE WHEN $1::text IS NULL THEN NULL ELSE 'infinity'::timestamptz END,
        minuto = NULL, consultas = 0, proposta = NULL RETURNING ${estadoChave}`,
      [chave ? hashMuse(chave) : null, escopos]);
      Object.assign(piloto, estado);
      await auditarMuse(db, chave ? 'ativacao' : 'revogacao', 200);
    }
    const { rows: historico } = await db.query('SELECT evento, status, criado_em FROM muse_auditoria ORDER BY id DESC LIMIT 10');
    await db.query('COMMIT');
    return respostaMuse({ ...piloto, historico, chave });
  } catch (error) {
    console.error('Falha na configuração do Muse', metodo, error.code || error.name);
    await db?.query('ROLLBACK').catch(() => {});
    return respostaMuse({ erro: 'Não foi possível acessar a configuração do Muse.' }, 503);
  } finally { db?.release(); }
}

export async function GET(request) { return gerenciar(request, 'GET'); }
export async function POST(request) { return gerenciar(request, 'POST'); }
export async function PATCH(request) { return gerenciar(request, 'PATCH'); }
export async function DELETE(request) { return gerenciar(request, 'DELETE'); }
