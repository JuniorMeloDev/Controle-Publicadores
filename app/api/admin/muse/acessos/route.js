import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserIdFromRequest } from '@/app/lib/server-access';
import { listarPerfisMuse, selecaoValida } from '@/app/lib/muse-acessos';
import { lerPedidoMuse, poolMuse, respostaMuse } from '@/app/lib/muse-server';
import { registerAuditLog } from '@/app/lib/audit-log';

async function gerenciar(request, metodo) {
  const negado = await authorizeRequest(request, metodo);
  if (negado) return negado;
  const titular = getUserIdFromRequest(request);
  const salvar = metodo === 'PUT';
  if (salvar && request.headers.get('x-muse-config') !== '1') return respostaMuse({ erro: 'Acesso negado.' }, 403);
  const dados = salvar ? await lerPedidoMuse(request) : null;
  if (salvar && (!Number.isSafeInteger(dados?.id) || dados.id < 1 || dados.id > 2147483647 ||
      dados.id === titular || !Number.isSafeInteger(dados.revisao) || dados.revisao < 0))
    return respostaMuse({ erro: 'Selecione outro publicador para planejar o acesso.' }, 400);
  let db;
  try {
    db = await poolMuse.connect();
    await db.query('BEGIN');
    const { rows } = await db.query(`SELECT 1 FROM muse_piloto p JOIN acessos_app a USING(publicador_id)
      WHERE p.publicador_id=$1 AND a.super_admin IS TRUE FOR SHARE OF a, p`, [titular]);
    if (!rows.length) {
      await db.query('ROLLBACK');
      return respostaMuse({ erro: 'Acesso exclusivo do titular do piloto.' }, 403);
    }
    if (!salvar) {
      const perfis = (await listarPerfisMuse(db)).filter(p => p.id !== titular);
      await db.query('COMMIT');
      return respostaMuse({ perfis });
    }
    await db.query('SELECT id FROM publicadores WHERE id=$1 FOR UPDATE', [dados.id]);
    const [perfil] = await listarPerfisMuse(db, dados.id);
    if (!perfil || !selecaoValida(dados.recursos, perfil.disponiveis)) {
      await db.query('ROLLBACK');
      return respostaMuse({ erro: 'Confira as permissões e as responsabilidades atuais da conta.' }, 400);
    }
    if (dados.revisao !== perfil.revisao) {
      await db.query('ROLLBACK');
      return respostaMuse({ erro: 'Outra edição foi salva. Recarregue a lista antes de editar.' }, 409);
    }
    const { rows: [registro] } = await db.query(`INSERT INTO muse_acessos_planejados(publicador_id, recursos)
      VALUES ($1, $2::text[]) ON CONFLICT(publicador_id) DO UPDATE SET recursos=EXCLUDED.recursos,
      revisao=muse_acessos_planejados.revisao+1, atualizado_em=now() RETURNING revisao, recursos AS salvos`,
    [dados.id, dados.recursos]);
    await registerAuditLog(db, { userId: titular, action: 'muse_acessos_planejados', entity: 'publicador',
      entityId: String(dados.id), details: { antes: perfil.salvos, depois: registro.salvos } });
    await db.query('COMMIT');
    return respostaMuse({ perfil: { ...perfil, ...registro } });
  } catch {
    await db?.query('ROLLBACK').catch(() => {});
    return respostaMuse({ erro: 'Não foi possível acessar as permissões planejadas.' }, 503);
  } finally { db?.release(); }
}

export async function GET(request) { return gerenciar(request, 'GET'); }
export async function PUT(request) { return gerenciar(request, 'PUT'); }
