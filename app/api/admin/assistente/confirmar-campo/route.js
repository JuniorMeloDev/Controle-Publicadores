import { Pool } from 'pg';
import { prepararTerritorio, aplicarTerritorio } from '@/app/lib/assistente/territorios';
import { deliverBellPushes } from '@/app/lib/bell-push';
import { after, NextResponse } from 'next/server';
import { authorizeRequest } from '@/app/lib/request-authorization';
import { getUserAccess, getUserIdFromRequest } from '@/app/lib/server-access';
import { registerAuditLog } from '@/app/lib/audit-log';
import { todayInBrazil } from '@/app/lib/alerts';
import { validarPreviaTerritorio, executarPedidoDeCampo, prepararGravacaoDeCampo, verificarComprovanteDeCampo } from '@/app/lib/assistente/campo';
import { podeConsultar } from '@/app/lib/assistente/politica';
import { bloquearRegrasDoResponsavel, responsavelDasRegrasDoAssistente } from '@/app/lib/assistente/regras';
import { mutateFieldService } from '@/app/lib/field-service-server';

export const runtime = 'nodejs';
const pool = new Pool({ connectionString: process.env.POSTGRES_URL });

function retornar(message, status, extras = {}) {
  return NextResponse.json({ message, ...extras }, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function POST(request) {
  const negado = await authorizeRequest(request, 'POST');
  if (negado) return negado;
  if (Number(request.headers.get('content-length')) > 32_768) return retornar('Prévia inválida.', 400);
  const corpo = await request.json().catch(() => null);
  if (!Array.isArray(corpo?.alteracoes) || corpo.alteracoes.length > 200) return retornar('Seleção inválida.', 400);
  const userId = getUserIdFromRequest(request);
  const comprovante = verificarComprovanteDeCampo(corpo.comprovante, userId);
  if (!comprovante) return retornar('Esta prévia é inválida ou expirou. Peça uma nova prévia no Assistente.', 409);

  let client, transacao = false;
  try {
    client = await pool.connect();
    await client.query('BEGIN');
    transacao = true;
    const acesso = await getUserAccess(client, userId);
    if (!podeConsultar(acesso?.permissions, comprovante.pedido.acao)) return retornar('Acesso negado para confirmar a programação.', 403);
    if (comprovante.pedido.acao === 'atualizar-territorio-campo') {
      await client.query('SELECT pg_advisory_xact_lock(73428191)');
      const plano = await prepararTerritorio(client, comprovante.pedido.comando, todayInBrazil());
      if (!validarPreviaTerritorio(plano, comprovante)) return retornar('A entrega mudou. Peça uma nova prévia.', 409);
      const avisos = await aplicarTerritorio(client, plano, userId, 'assistente');
      await client.query('COMMIT');
      transacao = false;
      if (avisos.length) after(() => deliverBellPushes(pool, { today: todayInBrazil(), fieldOnly: avisos }));
      return retornar(avisos.length ? 'Lembretes registrados no aplicativo.' : 'Território atualizado.', 200);
    }
    const regrasId = await responsavelDasRegrasDoAssistente(client);
    if (regrasId) await bloquearRegrasDoResponsavel(client, regrasId);
    await client.query('SELECT pg_advisory_xact_lock(73428191)');
    await client.query('SELECT id FROM grupos ORDER BY id FOR SHARE');
    const { previa } = await executarPedidoDeCampo(client, acesso.permissions, comprovante.pedido, regrasId, todayInBrazil());
    const { records, erro, status } = prepararGravacaoDeCampo(previa, comprovante, corpo.alteracoes);
    if (erro) return retornar(erro, status);

    const { id, ids } = await mutateFieldService(client, { entity: 'saidas', action: 'batch', records,
      intervalo: previa.intervalo, aceitarADefinir: true });
    await registerAuditLog(client, { userId, action: 'campo_saidas_batch', entity: 'campo_saidas', entityId: id,
      details: { origem: 'assistente', ids, records, intervalo: previa.intervalo } });
    await client.query('COMMIT');
    transacao = false;
    if (ids.length) after(() => deliverBellPushes(pool, { today: todayInBrazil(), leaderOutings: ids }));
    return retornar(ids.length === 1 ? 'Saída salva na agenda de campo.' : `${ids.length} saídas salvas na agenda de campo.`, 200, { ids });
  } catch (error) {
    if (error.status) return retornar(error.message, error.status);
    if (['40001', '23505', '23503'].includes(error.code)) return retornar('Os cadastros mudaram. Gere outra prévia e confira a programação.', 409);
    console.error('Falha ao confirmar programação de campo:', error.code || error.name);
    return retornar('Não foi possível salvar a programação de campo. Tente novamente.', 500);
  } finally {
    if (transacao) await client.query('ROLLBACK').catch(() => {});
    client?.release();
  }
}
