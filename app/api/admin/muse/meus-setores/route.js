import { atenderSetores } from '@/app/lib/muse-setores-route';
import { setoresPessoais } from '@/app/lib/muse-setores';
import { leituras, recurso } from '@/app/lib/muse-oauth';
import { registerAuditLog } from '@/app/lib/audit-log';

function atender(request) {
  return atenderSetores(request, async (db, id, dados) => {
    const revogar = dados?.acao === 'desconectar';
    if (revogar) {
      await db.query('DELETE FROM muse_mcp WHERE publicador_id=$1', [id]);
      await registerAuditLog(db, { userId: id, action: 'muse_mcp_revogar', entity: 'muse_mcp' });
    }
    const perfil = await setoresPessoais(db, id, revogar ? null : dados);
    const { rows: [conexao] } = await db.query(`SELECT CASE WHEN isfinite(expira_em) THEN expira_em END AS expira_em,
      token_hash IS NULL AS pendente, verificado_em FROM muse_mcp
      WHERE publicador_id=$1 AND expira_em>now()`, [id]);
    const consultas = perfil.recursos.filter(op => leituras.includes(op));
    const endereco = process.env.APP_URL?.startsWith('https://') ? recurso() : null;
    return { ...perfil, consultas, endereco, conexao };
  });
}

export { atender as GET, atender as POST };
