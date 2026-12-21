import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';
import jwt from 'jsonwebtoken';
import { loadModule, loadRoute } from './helpers/load-source.mjs';

const { requestNotifications } = await loadModule('../../app/lib/notification-client.js');

test('notification client includes the session cookie and sends all selected IDs', async () => {
    let options;
    const response = await requestNotifications({ ids: ['ficticio-alfa', 'ficticio-beta'], fetcher: async (url, input) => {
        assert.equal(url, '/api/admin/notificacoes'); options = input;
        return { ok: true, json: async () => ({ notifications: [], unread: 0 }) };
    } });
    assert.equal(options.credentials, 'same-origin');
    assert.equal(options.cache, 'no-store');
    assert.equal(options.method, 'POST');
    assert.deepEqual(JSON.parse(options.body), { ids: ['ficticio-alfa', 'ficticio-beta'] });
    assert.equal(response.unread, 0);
});

test('expired session produces an actionable error instead of treating read marking as successful', async () => {
    await assert.rejects(requestNotifications({ ids: ['ficticio-alfa'], fetcher: async () => ({
        ok: false, status: 401, json: async () => ({ message: 'Não autorizado' }),
    }) }), error => error.status === 401 && /sessão expirou/.test(error.message) && /Entre novamente/.test(error.message));
});

test('the notification client sends deletions with the current session', async () => {
    await requestNotifications({ ids: ['ficticio-alfa'], remove: true, fetcher: async (url, options) => {
        assert.equal(url, '/api/admin/notificacoes');
        assert.equal(options.method, 'DELETE');
        assert.equal(options.credentials, 'same-origin');
        assert.deepEqual(JSON.parse(options.body), { ids: ['ficticio-alfa'] });
        return { ok: true, json: async () => ({ notifications: [], unread: 0 }) };
    } });
});

test('mark all read persists across reloads and cannot mark another user notifications', async () => {
    const ledger = new Map();
    let userId = 990001;
    const fixture = ['ficticio-alfa', 'ficticio-beta'];
    const route = loadRoute('../../app/api/admin/notificacoes/route.js', {
        getUserIdFromRequest: () => userId,
        todayInBrazil: () => '2030-01-07',
        getBellNotifications: async (_client, id, _today, options) => {
            assert.equal(options.includeBoard, true);
            return fixture.map(key => ({ id: `${key}:${id}`, read: ledger.get(id)?.has(`${key}:${id}`) || false }));
        },
        Pool: class { connect() { return { query: async (sql, params) => {
            assert.match(sql, /INSERT INTO alertas_lidos/);
            const [id, ids] = params;
            if (!ledger.has(id)) ledger.set(id, new Set());
            ids.forEach(key => ledger.get(id).add(key));
            return { rows: [] };
        }, release() {} }; } },
    });
    const initial = await route.GET({});
    assert.equal(initial.body.unread, 2);
    const read = await route.POST({ json: async () => ({ ids: [...initial.body.notifications.map(n => n.id), 'ficticio-alfa:990002'] }) });
    assert.equal(read.status, 200); assert.equal(read.body.unread, 0);
    assert.equal((await route.GET({})).body.unread, 0);
    assert.equal(ledger.get(990001).size, 2);
    userId = 990002;
    assert.equal((await route.GET({})).body.unread, 2);
    userId = null;
    assert.equal((await route.POST({ json: async () => ({ ids: fixture }) })).status, 401);
});

test('deleting unread and read notifications persists for their owner only', async () => {
    const removed = new Set();
    const queries = [];
    let userId = 990001;
    const notices = [{ id: 'unread', read: false }, { id: 'read', read: true }];
    const route = loadRoute('../../app/api/admin/notificacoes/route.js', {
        getUserIdFromRequest: () => userId,
        getBellNotifications: async (_client, owner) => notices.filter(n => !removed.has(`${owner}:${n.id}`)),
        Pool: class { connect() { return { query: async (sql, [owner, ids]) => {
            queries.push({ sql, owner, ids: Array.from(ids) });
            assert.match(sql, /INSERT INTO alertas_lidos \(publicador_id, notificacao_id, excluida_em\)/);
            for (const id of ids) removed.add(`${owner}:${id}`);
        }, release() {} }; } },
    });
    const del = ids => route.DELETE({ json: async () => ({ ids, publicador_id: 990002 }) });
    const invalid = await del('unread');
    assert.equal(invalid.status, 400);
    const first = await del(['unread', 'foreign']);
    assert.equal(first.status, 200);
    assert.equal(first.body.unread, 0);
    assert.deepEqual(Array.from(first.body.notifications, n => n.id), ['read']);
    assert.deepEqual(queries.map(({ owner, ids }) => [owner, ids]), [[990001, ['unread']]]);
    assert.equal((await del(['read'])).body.notifications.length, 0);
    assert.equal((await route.GET({})).body.notifications.length, 0);
    assert.equal((await del(['read'])).status, 200);
    assert.equal(queries.length, 2);
    userId = 990002;
    assert.equal((await route.GET({})).body.notifications.length, 2);
    userId = null;
    assert.equal((await del(['unread'])).status, 401);
});

test('middleware authorizes notification and programme POSTs and rejects expired sessions', async () => {
    const secret = 'fictional-notification-test-secret';
    let accessReads = 0;
    const source = readFileSync(new URL('../middleware.js', import.meta.url), 'utf8')
        .replace(/^import .*;\r?\n/gm, '').replace(/export /g, '');
    const context = vm.createContext({ process: { env: { JWT_SECRET: secret } }, verify: jwt.verify,
        Pool: class { async connect() { return { release() {} }; } },
        getUserAccess: async () => { accessReads++; return { isSuperAdmin: true, permissions: {} }; },
        canAccessRoute: () => true,
        NextResponse: { next: () => ({ status: 200, headers: { set() {} } }), json: (body, options) => ({ body, ...options }) } });
    vm.runInContext(source + '\nglobalThis.handler = middleware;', context);
    const request = (token, pathname) => ({ method: 'POST', nextUrl: { pathname },
        cookies: { get: () => token ? { value: token } : undefined } });
    const valid = jwt.sign({ userId: 990001 }, secret, { expiresIn: '1h' });
    const expired = jwt.sign({ userId: 990001, exp: 1 }, secret);
    for (const token of [null, expired, valid]) {
        assert.equal((await context.handler(request(token, '/atualizacao-cadastral'))).status, 200, 'Public registration link does not require a login session');
    }
    for (const pathname of ['/api/admin/notificacoes', '/api/admin/reunioes/importar-programacao']) {
        assert.equal((await context.handler(request(valid, pathname))).status, 200);
        assert.equal((await context.handler(request(expired, pathname))).status, 401);
        assert.equal((await context.handler(request(null, pathname))).status, 401);
    }
    for (const pathname of ['/admin/dashboard', '/admin/meus-dados', '/admin/minhas-designacoes', '/admin/meu-s21']) {
        assert.equal((await context.handler(request(valid, pathname))).status, 200);
    }
    assert.equal(accessReads, 0, 'APIs authorize in their handlers; personal page navigation needs no duplicate database check');
    assert.equal((await context.handler(request(valid, '/admin/gerenciar'))).status, 200);
    assert.equal(accessReads, 1, 'Administrative pages still check current database permissions');
});
