import { createHash, randomBytes } from 'node:crypto';
import { setoresPessoais } from './muse-setores.js';
import { consultasPessoais } from './muse-acessos.js';
import { registerAuditLog } from './audit-log.js';

export const hash = valor => createHash('sha256').update(valor).digest('base64url');
const segredo = () => randomBytes(32).toString('base64url');
export const recurso = () => new URL('/api/mcp', process.env.APP_URL).href;
export const origem = () => new URL(recurso()).origin;
export const leituras = [...Object.keys(consultasPessoais), 'designacoes','confirmacoes','assistencia','consultar_presencas','horas',
  'agenda_campo','mapas_territorios','territorios_campo','avisos_recusas'];

export async function acessoSetorial(db, id) {
  const conta = await setoresPessoais(db, id);
  return conta.recursos.filter(op => leituras.includes(op));
}

export function origemMusePermitida(valor) {
  const origens = process.env.MUSE_CALLBACK_ORIGINS || 'https://agent.meta.ai,https://muse.ai,https://www.muse.ai';
  return origens.split(',').some(item => item.trim() === valor);
}

export function clientePara(retorno) {
  if (typeof retorno !== 'string' || retorno.length > 1024 || !URL.canParse(retorno)) return null;
  const url = new URL(retorno);
  if (url.protocol !== 'https:' || !origemMusePermitida(url.origin) || url.username || url.password ||
      retorno.includes('#') || ['code','state','error'].some(k => url.searchParams.has(k))) return null;
  return 'mcp_' + hash(retorno);
}

export function pedidoValido(p) {
  return p.response_type === 'code' && p.code_challenge_method === 'S256' &&
    /^[\w-]{43}$/.test(p.code_challenge) && !!p.client_id && p.client_id === clientePara(p.redirect_uri) &&
    (!p.scope || p.scope === 'muse.read') && (!p.resource || p.resource === recurso()) && (p.state || '').length <= 2048;
}

export async function autorizar(db, id, p) {
  if (!pedidoValido(p) || !(await acessoSetorial(db, id)).length) return null;
  const codigo = segredo();
  await db.query(`INSERT INTO muse_mcp(publicador_id,codigo_hash,desafio,retorno,cliente,recurso,expira_em)
    VALUES($1,$2,$3,$4,$5,$6,now()+interval '5 minutes')
    ON CONFLICT(publicador_id) DO UPDATE SET codigo_hash=EXCLUDED.codigo_hash,desafio=EXCLUDED.desafio,
    retorno=EXCLUDED.retorno,cliente=EXCLUDED.cliente,recurso=EXCLUDED.recurso,expira_em=EXCLUDED.expira_em,
    token_hash=NULL,ultimo_uso=NULL,verificado_em=NULL`, [id,hash(codigo),p.code_challenge,p.redirect_uri,p.client_id,recurso()]);
  await registerAuditLog(db, { userId: id, action: 'muse_mcp_autorizar', entity: 'muse_mcp' });
  return codigo;
}

export async function trocar(db, p) {
  if (p.grant_type !== 'authorization_code' || !p.code || !/^[A-Za-z0-9._~-]{43,128}$/.test(p.code_verifier) ||
      !p.client_id || p.client_id !== clientePara(p.redirect_uri) || (p.resource && p.resource !== recurso())) return null;
  const token = segredo();
  const r = await db.query(`UPDATE muse_mcp SET token_hash=$1,codigo_hash=NULL,desafio=NULL,expira_em='infinity'
    WHERE codigo_hash=$2 AND desafio=$3 AND retorno=$4 AND cliente=$5 AND recurso=$6 AND expira_em>now()`,
    [hash(token),hash(p.code),hash(p.code_verifier),p.redirect_uri,p.client_id,recurso()]);
  return r.rowCount ? { access_token: token, token_type: 'Bearer', scope: 'muse.read' } : null;
}

export async function confirmarConsulta(db, token) {
  const resultado = await db.query(`UPDATE muse_mcp SET verificado_em=now()
    WHERE token_hash=$1 AND recurso=$2 AND expira_em>now()`, [hash(token), recurso()]);
  return resultado.rowCount === 1;
}

export async function autenticar(db, token, contar = true) {
  const filtro = ' WHERE token_hash=$1 AND recurso=$2 AND expira_em>now()';
  const { rows: [sessao] } = await db.query(contar ? `UPDATE muse_mcp SET ultimo_uso=now(),
    consultas=CASE WHEN minuto=date_trunc('minute',now()) THEN consultas+1 ELSE 1 END,
    minuto=date_trunc('minute',now())${filtro} RETURNING publicador_id,consultas`
    : 'SELECT publicador_id,consultas FROM muse_mcp' + filtro, [hash(token),recurso()]);
  return sessao;
}
