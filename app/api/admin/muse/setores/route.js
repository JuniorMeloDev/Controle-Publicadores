import { atenderSetores } from '@/app/lib/muse-setores-route';
import { administrarSetores } from '@/app/lib/muse-setores';

function atender(request) {
  return atenderSetores(request, async (db, id, dados) => {
    const resultado = await administrarSetores(db, id, dados);
    if (new URL(request.url).searchParams.has('diagnostico')) {
      const { rows } = await db.query(`SELECT instante,etapa,resultado,origem FROM muse_mcp_diagnostico
        WHERE instante > now()-interval '1 day' ORDER BY instante DESC LIMIT 30`);
      return { eventos: rows };
    }
    return resultado;
  });
}

export { atender as GET, atender as POST };
