import { acessoMuse, auditarMuse, autenticarMuse, hashMuse, lerPedidoMuse, poolMuse, respostaMuse } from '@/app/lib/muse-server';
import { executarConsultaAssistente } from '@/app/lib/assistente/consultas';
import { bloquearRegrasDoResponsavel, responsavelDasRegrasDoAssistente } from '@/app/lib/assistente/regras';
import { podeConfirmarSubstituicao } from '@/app/lib/assistente/politica';
import { gravarAtribuicoesVidaMinisterio } from '@/app/lib/life-ministry-save';
import { getUserAccess } from '@/app/lib/server-access';
import { todayInBrazil } from '@/app/lib/alerts';
import { registerAuditLog } from '@/app/lib/audit-log';

const evento = 'gravar_vida_ministerio';
const conflito = 'Prévia vencida, substituída ou alterada. Gere uma nova prévia e peça nova confirmação.';
const negado = 'Conta ou chave sem permissão para gravar a escala.';

export async function POST(request) {
  const auth = request.headers.get('authorization') || '';
  if (!/^Bearer muse_[0-9a-f]{64}$/.test(auth)) return respostaMuse({ erro: 'Chave inválida.' }, 401);
  const pedido = await lerPedidoMuse(request);
  if (pedido?.confirmar !== true || typeof pedido.propostaId !== 'string' || Object.keys(pedido).length !== 2)
    return respostaMuse({ erro: 'Confirme expressamente a prévia pelo identificador recebido.' }, 400);
  const hash = hashMuse(auth.slice(7));
  let db;
  try {
    db = await poolMuse.connect();
    const piloto = await autenticarMuse(db, hash);
    if (!piloto) return respostaMuse({ erro: 'Chave inválida ou expirada.' }, 401);
    if (piloto.consultas > 30) return respostaMuse({ erro: 'Aguarde o próximo minuto.' }, 429);
    await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await db.query("SET LOCAL statement_timeout = '10s'");
    const cancelar = async (status = 409, erro = conflito) => {
      await db.query('ROLLBACK');
      await auditarMuse(db, evento, status);
      return respostaMuse({ erro }, status);
    };
    const titular = piloto.publicador_id;
    const { rows: [atual] } = await db.query(`SELECT p.proposta,p.publicador_id,p.escopos,a.super_admin
      FROM muse_piloto p JOIN acessos_app a USING(publicador_id)
      WHERE p.publicador_id=$1 AND p.chave_hash=$2 AND p.expira_em>clock_timestamp()
      AND a.super_admin IS TRUE FOR UPDATE OF p FOR SHARE OF a`, [titular, hash]);
    const acesso = atual && await getUserAccess(db, titular);
    if (!acesso?.isSuperAdmin || !podeConfirmarSubstituicao(acesso.permissions, 'vida_ministerio') ||
        !(await acessoMuse(db, atual)).acoes?.includes('confirmarEscalaVidaMinisterio'))
      return await cancelar(403, negado);
    const oferta = atual.proposta;
    if (oferta?.tipo !== 'escala_vm' || oferta.id !== pedido.propostaId) return await cancelar();
    if (oferta.confirmada) {
      await db.query('COMMIT');
      return respostaMuse({ confirmada: true, total: oferta.total, texto: 'A escala já foi gravada.' });
    }
    if (oferta.expira <= Date.now()) return await cancelar();
    const responsavelId = await responsavelDasRegrasDoAssistente(db);
    if (!responsavelId) return await cancelar(403, negado);
    await bloquearRegrasDoResponsavel(db, responsavelId);
    const { inicio, fim } = oferta;
    const { previa } = await executarConsultaAssistente(db, acesso.permissions,
      { acao: 'vida_ministerio', inicio, fim }, todayInBrazil(),
      { responsavelId, somenteLeitura: true, proporEscala: true, bloquearReunioes: true });
    if (!previa || hashMuse(JSON.stringify(previa)) !== oferta.assinatura) return await cancelar();
    const vagas = previa.vagas.filter(v => v.situacao === 'Sugestão' && v.publicadorId != null);
    if (!vagas.length || !await gravarAtribuicoesVidaMinisterio(db, vagas)) return await cancelar();
    const total = vagas.length;
    await registerAuditLog(db, { userId: titular, action: 'vida_ministerio_atribuidas', entity: 'reuniao',
      entityId: inicio, details: { origem: 'muse', inicio, fim, total, reuniao_ids: [...new Set(vagas.map(v => v.reuniaoId))] } });
    const salvo = await db.query(`UPDATE muse_piloto SET proposta=$1::jsonb
      WHERE publicador_id=$2 AND expira_em>clock_timestamp()`,
    [JSON.stringify({ tipo: oferta.tipo, id: oferta.id, confirmada: true, total }), titular]);
    if (!salvo.rowCount || Date.now() >= oferta.expira) return await cancelar();
    await auditarMuse(db, evento, 200);
    await db.query('COMMIT');
    return respostaMuse({ confirmada: true, total, texto: 'Escala gravada. As designações anteriores foram mantidas.' });
  } catch (e) {
    await db?.query('ROLLBACK').catch(() => {});
    const status = ['40001', '23505', '40P01'].includes(e.code) ? 409 : 503;
    if (db) await auditarMuse(db, evento, status).catch(() => {});
    return respostaMuse({ erro: status === 409 ? conflito : 'Confira a escala antes de tentar novamente.' }, status);
  } finally { db?.release(); }
}
