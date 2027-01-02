import { acessoSetorial, autorizar, origem, pedidoValido, clientePara } from '@/app/lib/muse-oauth';
import { diagnosticar } from '@/app/lib/muse-diagnostico';
import { recursosMuse } from '@/app/lib/muse-acessos';
import { getUserIdFromRequest } from '@/app/lib/server-access';
import { poolMuse } from '@/app/lib/muse-server';

const headers = {
  'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store', 'Referrer-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'",
};
function pagina(conteudo, status = 200) {
  return new Response(`<!doctype html><html lang="pt-BR"><meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>Autorizar Muse</title><style>body{font:16px/1.5 system-ui;background:#f6f5fa;color:#262332;margin:0 auto;max-width:32rem;padding:5vh 1rem}
    main{background:white;border-radius:18px;padding:1.5rem}h1{font-size:1.5rem}button{font:inherit;border:0;padding:.8rem;border-radius:10px;cursor:pointer}
    button:first-child{background:#7026ac;color:white}form{display:flex;gap:.5rem;flex-wrap:wrap}</style>
    <main>Controle de Publicadores<h1>Conectar ao Muse</h1>${conteudo}</main></html>`, { headers, status });
}

async function atender(request) {
  const url = new URL(request.url);
  const p = Object.fromEntries(url.searchParams);
  if (!pedidoValido(p) || url.origin !== origem()) {
    const verificacoes = {
      origemValida: url.origin === origem(),
      clienteValido: !!p.client_id && p.client_id === clientePara(p.redirect_uri),
      retornoPresente: !!p.redirect_uri,
      codigo: p.response_type === 'code',
      pkce: p.code_challenge_method === 'S256' && /^[\w-]{43}$/.test(p.code_challenge),
      escopo: !p.scope || p.scope === 'muse.read',
      recurso: !p.resource || p.resource === origem() + '/api/mcp',
    };
    console.warn('muse.oauth.authorize', verificacoes);
    const falhas = Object.keys(verificacoes).filter(k => !verificacoes[k]);
    diagnosticar('Autorização', 'Pedido recusado · ' + (falhas.join(', ') || 'estado inválido'), [p.redirect_uri]);
    return pagina('Pedido inválido. Reinicie a conexão no Muse.', 400);
  }
  const id = getUserIdFromRequest(request);
  if (!id) {
    diagnosticar('Autorização', 'Login solicitado');
    const login = new URL('/', origem());
    login.searchParams.set('muse', url.search);
    return Response.redirect(login, 303);
  }
  const db = await poolMuse.connect();
  try {
    const destino = new URL(p.redirect_uri);
    if (request.method === 'GET') {
      const ops = await acessoSetorial(db, id);
      diagnosticar('Autorização', ops.length ? 'Confirmação solicitada' : 'Sem consultas habilitadas');
      if (!ops.length) return pagina('Ative um perfil com permissões de consulta em Minhas configurações → Muse.', 403);
      const { rows: [pessoa] } = await db.query('SELECT nome_completo FROM publicadores WHERE id=$1', [id]);
      const nome = pessoa.nome_completo.replaceAll('&','&amp;').replaceAll('<','&lt;');
      return pagina(`<p><b>${nome}</b>, você iniciou esta conexão em <b>${destino.hostname}</b>?</p>
        <p>O Muse poderá consultar dados dos seus perfis, inclusive nomes, até você ou o super admin desconectar. A autorização não tem prazo de validade. As permissões acompanham as mudanças dos setores.</p>
        <ul>${ops.map(op => '<li>' + recursosMuse[op] + '</li>').join('')}</ul>
        <p>Esta autorização substitui sua conexão anterior. Você pode desconectar em Minhas configurações.</p>
        <form method="post"><button name="permitir" value="${id}">Autorizar consultas</button><button name="cancelar" value="1">Cancelar</button></form>`);
    }
    if (request.headers.get('origin') !== origem()) return pagina('Origem inválida.', 403);
    const form = await request.formData();
    if (form.has('cancelar')) destino.searchParams.set('error','access_denied');
    else {
      if (form.get('permitir') !== String(id)) return pagina('Confira a conta e tente novamente.', 403);
      await db.query('BEGIN');
      const code = await autorizar(db, id, p);
      if (!code) {
        await db.query('ROLLBACK');
        return pagina('Sem permissões disponíveis.', 403);
      }
      await db.query('COMMIT');
      destino.searchParams.set('code', code);
    }
    if (p.state) destino.searchParams.set('state',p.state);
    diagnosticar('Autorização', form.has('cancelar') ? 'Cancelada' : 'Aprovada');
    return new Response(null, { status: 303, headers: { ...headers, Location: destino.href } });
  } catch {
    diagnosticar('Autorização', 'Falha ao validar a conta ou registrar autorização');
    await db.query('ROLLBACK').catch(() => {});
    return pagina('Não foi possível autorizar. Confira seu perfil e tente novamente.', 403);
  } finally { db.release(); }
}

export { atender as GET, atender as POST };
