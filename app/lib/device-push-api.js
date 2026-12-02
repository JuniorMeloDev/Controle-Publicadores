import { randomUUID } from 'node:crypto';
import { NextResponse } from 'next/server.js';
import { deliverPushRows, fieldPushVapid } from './field-push.js';
import { disableDevicePush, parsePushSubscription, pushDeviceId, pushEnabledOnLogin, PUSH_DEVICE_COOKIE, PUSH_LOGIN_COOKIE, readDevicePush, saveDevicePush } from './push-subscriptions.js';

function respond(body, status = 200) {
  return NextResponse.json(body, { status, headers: { 'Cache-Control': 'private, no-store' } });
}

export async function handleDevicePush(request, method, { db, userId, general = false, vapid = fieldPushVapid(), send }) {
  if (method !== 'GET' && request.headers.get('origin') !== new URL(request.url).origin) {
    return respond({ message: 'Origem da solicitação inválida.' }, 403);
  }
  const deviceId = pushDeviceId(request);
  try {
    if (method === 'GET') {
      const device = await readDevicePush(db, deviceId, userId);
      return respond({ userId, publicKey: vapid?.publicKey || null, endpoint: device?.endpoint || null,
        subscriptionKey: device?.chave_vapid || null, enabled: (general ? device?.avisos_gerais : device?.campo) === true,
        generalEnabled: device?.avisos_gerais === true, personalizedEnabled: device?.campo === true,
        enabledOnLogin: pushEnabledOnLogin(request, deviceId) });
    }
    const body = await request.json();
    if (body?.userId !== userId) return respond({ message: 'Sua conta mudou. Atualize a página e tente novamente.' }, 409);
    if (method === 'POST') {
      if (general || userId === null) return respond({ message: 'Entre na sua conta para testar o envio.' }, 403);
      if (!vapid) return respond({ message: 'As notificações no aparelho ainda não foram configuradas.' }, 503);
      if (!deviceId || typeof body.endpoint !== 'string' || body.endpoint.length > 1800) {
        return respond({ message: 'Ative as notificações personalizadas neste aparelho antes de testar.' }, 409);
      }
      const { rows } = await db.query(`SELECT aparelho_id, endpoint, chaves FROM web_push_inscricoes
        WHERE aparelho_id = $1 AND publicador_id = $2 AND endpoint = $3 AND chave_vapid = $4
          AND (expira_em IS NULL OR expira_em > NOW())`, [deviceId, userId, body.endpoint, vapid.publicKey]);
      if (!rows.length) return respond({ message: 'Ative novamente as notificações neste aparelho antes de testar.' }, 409);
      const result = await deliverPushRows(db, rows, () => ({ payload: { deviceTest: true }, topic: 'teste-aparelho' }), vapid, send);
      if (result.sent) return respond({ message: 'Teste aceito pelo serviço de notificações. Confira a central de notificações do aparelho.' });
      if (result.skipped) return respond({ message: 'A inscrição venceu. Ative novamente as notificações neste aparelho.' }, 409);
      return respond({ message: 'O serviço de notificações recusou o teste ou não respondeu. Tente novamente.' }, 502);
    }
    const includeGeneral = !general && userId !== null && body.includeGeneral === true;
    const enableOnLogin = general && userId === null && body.enableOnLogin === true;
    if (method === 'DELETE') {
      await disableDevicePush(db, deviceId, userId, general, includeGeneral || enableOnLogin);
      const response = respond({ enabled: false });
      if (pushEnabledOnLogin(request, deviceId)) response.cookies.delete(PUSH_LOGIN_COOKIE);
      return response;
    }
    if (!vapid) return respond({ message: 'As notificações no aparelho ainda não foram configuradas.' }, 503);
    if (body.publicKey !== vapid.publicKey) return respond({ message: 'A configuração mudou. Atualize a página e tente novamente.' }, 409);
    const subscription = parsePushSubscription(body.subscription);
    if (!subscription) return respond({ message: 'A inscrição deste aparelho é inválida ou incompatível.' }, 400);
    const id = deviceId || randomUUID();
    await saveDevicePush(db, id, userId, general, subscription, vapid.publicKey, includeGeneral);
    const response = respond({ enabled: true });
    const cookieOptions = { httpOnly: true, sameSite: 'strict',
      secure: process.env.NODE_ENV === 'production', path: '/', maxAge: 60 * 60 * 24 * 365 };
    response.cookies.set(PUSH_DEVICE_COOKIE, id, cookieOptions);
    if (enableOnLogin || includeGeneral) response.cookies.set(PUSH_LOGIN_COOKIE, id, cookieOptions);
    return response;
  } catch (error) {
    if (error instanceof SyntaxError) return respond({ message: 'Inscrição inválida.' }, 400);
    if (error.code === '42P01' || error.code === '42703') return respond({ message: 'As notificações no aparelho ainda não foram configuradas.' }, 503);
    if (error.code === '23505') return respond({ message: 'Inscrição já vinculada. Atualize a página e tente ativar novamente.' }, 409);
    console.error('Falha na inscrição Web Push:', error.code || error.name);
    return respond({ message: 'Não foi possível atualizar as notificações neste aparelho.' }, 500);
  }
}
