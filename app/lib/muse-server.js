import { Pool } from '@neondatabase/serverless';
import { createHash } from 'node:crypto';
import { NextResponse } from 'next/server.js';
import { REFUSAL_ASSIGNMENT_TYPES, refusalRecipientCondition } from './assignment-refusal-responsibles.js';
import { escoposMuse, escoposTerritorio } from './muse.js';
import { areasMuse, listarPerfisMuse } from './muse-acessos.js';

export const poolMuse = new Pool({ connectionString: process.env.POSTGRES_URL });

// O piloto autentica apenas o titular. Para os demais perfis, calcula somente uma prévia.
export async function acessoMuse(db, titular) {
  const admin = titular.super_admin === true;
  const perfil = admin ? null : (await listarPerfisMuse(db, titular.publicador_id))[0];
  const permite = op => admin || (perfil?.salvos.includes(op) && perfil.disponiveis.includes(op));
  const somenteAcoes = ['editar_campo', 'substituir', 'gravar_vida_ministerio',
    'registrar_presencas', 'registrar_visitantes', 'registrar_discursos', ...escoposTerritorio];
  const consultas = Object.keys(escoposMuse).filter(op => !somenteAcoes.includes(op) && titular.escopos.includes(op) && permite(op));
  const acesso = { consultas, areasRecusas: [] };
  if (consultas.includes('avisos_recusas')) {
    if (admin) acesso.areasRecusas = Object.values(REFUSAL_ASSIGNMENT_TYPES);
    else {
      const { rows } = await db.query(`SELECT tipo.origem FROM publicadores p
        LEFT JOIN acessos_app a ON a.publicador_id=p.id LEFT JOIN grupos g ON g.id=p.grupo_id
        CROSS JOIN unnest($2::text[]) AS tipo(origem)
        WHERE p.id=$1 AND ${refusalRecipientCondition('tipo.origem')}`, [titular.publicador_id, Object.keys(REFUSAL_ASSIGNMENT_TYPES)]);
      acesso.areasRecusas = rows.map(row => REFUSAL_ASSIGNMENT_TYPES[row.origem]);
    }
  }
  if (consultas.includes('sugerir_vida_ministerio') && titular.escopos.includes('gravar_vida_ministerio') &&
      permite('gravar_vida_ministerio')) acesso.acoes = ['confirmarEscalaVidaMinisterio'];
  if (consultas.includes('agenda_campo') && titular.escopos.includes('editar_campo') && permite('editar_campo'))
    acesso.acoes = [...(acesso.acoes ?? []), 'prepararSaidaCampo', 'confirmarSaidaCampo'];
  const autorizadas = escoposTerritorio.filter(op => consultas.includes('territorios_campo') && titular.escopos.includes(op) && permite(op));
  if (autorizadas.length) {
    acesso.territorios = autorizadas;
    acesso.acoes = [...(acesso.acoes ?? []), 'prepararTerritorio', 'confirmarTerritorio'];
  }
  const registros = ['registrar_presencas', 'registrar_visitantes'].filter(op => titular.escopos.includes(op) && permite(op));
  if (registros.length) {
    acesso.registros = registros;
    acesso.acoes = [...(acesso.acoes ?? []), 'prepararPresencas', 'confirmarPresencas'];
    if (registros.includes('registrar_presencas')) acesso.acoes.push('abrirListaPresencas');
  }
  if (titular.escopos.includes('registrar_discursos') && permite('registrar_discursos'))
    acesso.acoes = [...(acesso.acoes ?? []), 'prepararDiscursoPublico', 'confirmarDiscursoPublico'];
  if (!titular.escopos.includes('substituir')) return acesso;
  const elegiveis = areasMuse.filter(area => permite('sugerir:' + area));
  if (!elegiveis.length) return acesso;
  acesso.areasSugestao = elegiveis.map(area => REFUSAL_ASSIGNMENT_TYPES[area]);
  acesso.areasTroca = elegiveis.filter(area => permite('substituir:' + area)).map(area => REFUSAL_ASSIGNMENT_TYPES[area]);
  acesso.acoes = [...(acesso.acoes ?? []), 'sugerirSubstitutos'];
  if (acesso.areasTroca.length) acesso.acoes.push('prepararSubstituicao', 'confirmarSubstituicao');
  acesso.regraSubstituicao = 'Use somente as alternativas validadas pelo aplicativo para a parte. Para atualizar a lista, use sugerirSubstitutos. Nunca deduza elegibilidade pela escala.';
  return acesso;
}

export const hashMuse = chave => createHash('sha256').update(chave).digest('hex');

export async function autenticarMuse(db, hash) {
  const { rows: [piloto] } = await db.query(
    `UPDATE muse_piloto p SET minuto = date_trunc('minute', now()),
      consultas = CASE WHEN minuto = date_trunc('minute', now()) THEN consultas + 1 ELSE 1 END
     FROM acessos_app a WHERE a.publicador_id = p.publicador_id AND a.super_admin IS TRUE
     AND p.chave_hash = $1 AND p.expira_em > now() RETURNING p.escopos, p.consultas, p.publicador_id, a.super_admin`, [hash]);
  return piloto;
}
export const respostaMuse = (body, status = 200) => NextResponse.json(body, {
  status, headers: { 'Cache-Control': 'private, no-store' },
});

export async function auditarMuse(db, evento, status) {
  await db.query('INSERT INTO muse_auditoria (evento, status) VALUES ($1, $2)', [evento, status]);
}

export async function lerPedidoMuse(request, limite = 4096) {
  if (request.headers.get('content-type')?.split(';')[0].trim() !== 'application/json') return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const bytes = Buffer.alloc(limite);
  let size = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      if (size + value.length > bytes.length) {
        await reader.cancel();
        return null;
      }
      bytes.set(value, size);
      size += value.length;
    }
    return JSON.parse(bytes.toString('utf8', 0, size));
  } catch { return null; }
}
