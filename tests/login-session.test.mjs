import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import bcrypt from 'bcryptjs';
import jwt from 'jsonwebtoken';
import { serialize, parse } from 'cookie';
import { loadRoute } from './helpers/load-source.mjs';
import { linkLoginDevicePush, pushDeviceId, pushEnabledOnLogin, revokePushDevice, PUSH_DEVICE_COOKIE, PUSH_LOGIN_COOKIE } from '../app/lib/push-subscriptions.js';

const secret = 'fictional-login-session-test-secret';
const password = 'fictional-password';
const passwordHash = await bcrypt.hash(password, 4);
const source = readFileSync(new URL('../app/api/login/route.js', import.meta.url), 'utf8')
  .replace(/^import .*\r?\n/gm, '').replace(/export /g, '');

function loginRoute(onRevoke = async () => ({ rowCount: 0 })) {
  const context = vm.createContext({
    process: { env: { JWT_SECRET: secret, NODE_ENV: 'production', VAPID_PUBLIC_KEY: 'test-key' } },
    console, bcrypt, jwt, serialize, linkLoginDevicePush, pushDeviceId, pushEnabledOnLogin, revokePushDevice,
    Pool: class {
      async connect() {
        return {
          query: async (sql, params) => sql.startsWith('UPDATE web_push_inscricoes') ? onRevoke(sql, params)
            : { rows: [{ id: 990001, nome_completo: 'Publicador fictício', senha: passwordHash }] },
          release() {},
        };
      }
    },
    NextResponse: { json: (body, options) => ({ body, ...options }) },
  });
  vm.runInContext(source + '\nglobalThis.handler = POST;', context);
  return context.handler;
}

test('login uses matching JWT and cookie lifetimes and extends only explicit remember-device requests', async () => {
  const login = loginRoute();
  for (const value of [undefined, false, true, 'true', 'false', 1]) {
    const response = await login({ cookies: { get: () => undefined }, json: async () => ({ email: 'ficticio@example.com', senha: password, manterConectado: value }) });
    assert.equal(response.status, 200);
    const cookie = response.headers['Set-Cookie'];
    const claims = jwt.verify(parse(cookie).auth_token, secret);
    const expected = value === true ? 30 * 24 * 60 * 60 : 8 * 60 * 60;
    assert.equal(claims.exp - claims.iat, expected);
    assert.match(cookie, new RegExp(`Max-Age=${expected}(;|$)`));
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) assert.ok(cookie.includes(flag));
    if (value === true) assert.equal(jwt.verify(parse(cookie).auth_token, secret, { clockTimestamp: claims.iat + 7 * 86400 }).userId, 990001);
    assert.throws(() => jwt.verify(parse(cookie).auth_token, secret, { clockTimestamp: claims.exp }), /expired/);
  }
});

test('session profile distinguishes invalid credentials from temporary database failures', async () => {
  let authenticatedId = null, fail = true, missing = false, connections = 0, releases = 0;
  const { GET } = loadRoute('../../app/api/usuario-atual/route.js', {
    getUserIdFromRequest: () => authenticatedId,
    getUserAccess: async () => {
      if (fail) throw new Error('Database unavailable');
      if (missing) return null;
      return { user: { nome_completo: 'Publicador fictício', privilegios: ['anciao'] }, permissions: {} };
    },
    NextResponse: { json: (body, options) => ({ body, ...options }) },
    Pool: class { async connect() { connections++; return { release() { releases++; } }; } },
  });
  assert.equal((await GET({})).status, 401);
  assert.equal(connections, 0);
  authenticatedId = 990001;
  const unavailable = await GET({});
  assert.equal(unavailable.status, 503);
  assert.equal(unavailable.headers['Cache-Control'], 'private, no-store');
  assert.equal(releases, 1);
  fail = false;
  const recovered = await GET({});
  assert.equal(recovered.status, 200);
  assert.equal(recovered.body.id, '990001');
  assert.equal(recovered.body.isAnciao, true);
  missing = true;
  assert.equal((await GET({})).status, 404);
});

test('installed app loads its entry point from the network and never falls back to cached login', async () => {
  const listeners = {};
  const origin = 'https://pwa.example.test';
  const request = { url: origin + '/', method: 'GET', mode: 'navigate', headers: new Headers() };
  const redirect = Response.redirect(origin + '/admin/dashboard', 307);
  let offline = false;
  vm.runInNewContext(readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8'), {
    URL, Response,
    fetch: async received => {
      assert.equal(received, request);
      if (offline) throw new Error('Offline');
      return redirect;
    },
    caches: { match: async () => new Response('Stale login page') },
    self: { location: { origin }, addEventListener: (type, callback) => { listeners[type] = callback; } },
  });
  function openApp() {
    let response;
    listeners.fetch({ request, respondWith: promise => { response = promise; } });
    return response;
  }
  assert.equal(await openApp(), redirect);
  offline = true;
  const unavailable = await openApp();
  assert.equal(unavailable.status, 503);
  assert.match(await unavailable.text(), /Sem conexão/);
});

test('remember-device option does not allow login with an incorrect password', async () => {
  const response = await loginRoute()({ json: async () => ({ email: 'ficticio@example.com', senha: 'wrong-password', manterConectado: true }) });
  assert.equal(response.status, 401);
  assert.equal(response.headers, undefined);
});

test('login revokes the current device only if it belongs to a different publisher', async () => {
  const deviceId = 'f80c2365-2ceb-45c5-ac79-cf22b8607cbf';
  const login = loginRoute(async (sql, params) => {
    assert.match(sql, /^UPDATE web_push_inscricoes SET publicador_id = NULL/);
    assert.match(sql, /WHERE aparelho_id = \$1[\s\S]+publicador_id <> \$2/);
    assert.deepEqual(params, [deviceId, 990001]);
    return { rowCount: 1 };
  });
  const response = await login({
    cookies: { get: key => key === PUSH_DEVICE_COOKIE ? { value: deviceId } : undefined },
    json: async () => ({ email: 'ficticio@example.com', senha: password }),
  });
  assert.equal(response.status, 200);
  assert.equal(response.body.pushRevoked, true);
});

test('login links an opted-in device only to the successfully authenticated account', async () => {
  const deviceId = 'f80c2365-2ceb-45c5-ac79-cf22b8607cbf';
  const updates = [];
  const login = loginRoute(async (sql, params) => { updates.push({ sql, params }); return { rowCount: 1 }; });
  const submit = (choice, senha = password) => login({
    cookies: { get: key => ({ value: key === PUSH_DEVICE_COOKIE ? deviceId : key === PUSH_LOGIN_COOKIE ? choice : undefined }) },
    json: async () => ({ email: 'ficticio@example.com', senha, userId: 456 }),
  });
  assert.equal((await submit(deviceId, 'incorrect')).status, 401);
  assert.equal(updates.length, 0);
  assert.equal((await submit('another-device')).status, 200);
  assert.equal(updates.length, 1);
  assert.equal((await submit(deviceId)).status, 200);
  assert.equal(updates.length, 3);
  assert.deepEqual(updates[2].params, [deviceId, 990001, 'test-key']);
  assert.match(updates[2].sql, /AND avisos_gerais AND chave_vapid = \$3[\s\S]+expira_em > NOW\(\)/);
});
