import { atenderSetores } from '@/app/lib/muse-setores-route';
import { administrarSetores } from '@/app/lib/muse-setores';
import { registerAuditLog } from '@/app/lib/audit-log';

function atender(request) {
  return atenderSetores(request, async (db, id, dados) => {
    const revogar = dados?.acao === 'desconectar';
    const resultado = await administrarSetores(db, id, revogar ? null : dados);
    if (revogar) {
      if (!Number.isSafeInteger(dados.id) || dados.id < 1 || dados.id > 2147483647)
        throw Object.assign(new Error('Conta inválida.'), { statusMuse: 400 });
      const removida = await db.query('DELETE FROM muse_mcp WHERE publicador_id=$1', [dados.id]);
      if (removida.rowCount) await registerAuditLog(db, {
        userId: id, action: 'muse_mcp_revogar_admin', entity: 'publicador', entityId: dados.id,
      });
    }
    if (new URL(request.url).searchParams.has('diagnostico')) {
      const { rows } = await db.query(`SELECT instante,etapa,resultado,origem FROM muse_mcp_diagnostico
        WHERE instante > now()-interval '1 day' ORDER BY instante DESC LIMIT 30`);
      return { eventos: rows };
    }
    const { rows: conexoes } = await db.query(`SELECT p.id,p.nome_completo AS nome
      FROM muse_mcp m JOIN publicadores p ON p.id=m.publicador_id
      WHERE m.expira_em>now() AND m.token_hash IS NOT NULL ORDER BY p.nome_completo,p.id`);
    return { ...resultado, conexoes };
  });
}

export { atender as GET, atender as POST };
