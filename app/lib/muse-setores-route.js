import { authorizeRequest } from './request-authorization.js';
import { getUserIdFromRequest } from './server-access.js';
import { lerPedidoMuse, poolMuse, respostaMuse } from './muse-server.js';

export async function atenderSetores(request, executar) {
  const negado = await authorizeRequest(request, request.method);
  if (negado) return negado;
  const salvar = request.method === 'POST';
  if (salvar && request.headers.get('x-muse-config') !== '1') return respostaMuse({ erro: 'Acesso negado.' }, 403);
  const dados = salvar ? await lerPedidoMuse(request, 32768) : null;
  if (salvar && !dados) return respostaMuse({ erro: 'Dados inválidos.' }, 400);
  let db;
  try {
    db = await poolMuse.connect();
    await db.query('BEGIN');
    const resultado = await executar(db, getUserIdFromRequest(request), dados);
    await db.query('COMMIT');
    return respostaMuse(resultado);
  } catch (e) {
    await db?.query('ROLLBACK').catch(() => {});
    if (e.statusMuse) return respostaMuse({ erro: e.message }, e.statusMuse);
    if (e.code === '23505') return respostaMuse({ erro: 'Já existe um perfil com esse nome.' }, 409);
    return respostaMuse({ erro: 'Perfis do Muse indisponíveis. Tente novamente mais tarde.' }, 503);
  } finally { db?.release(); }
}
