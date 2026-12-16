import { lerAnexosRecentes, lerContexto } from './conversas.js';
import { comprovanteImportacao, correspondeImportacao, prepararImportacao, selecionarImportacao, verificarImportacao } from './importacao-privilegios.js';
import { podeConsultar } from './politica.js';
import { getUserAccess } from '../server-access.js';
import { preencherVagasMecanicas } from '../mechanical-assignment-save.js';
import { registerAuditLog } from '../audit-log.js';

const conflito = 'A escala ou o anexo mudou. Abra uma nova prévia antes de confirmar.';
const responder = (message, status) => ({ status, dados: { message } });

async function obterAnexos(db, id, publicadorId, bloquear) {
  if (bloquear) await db.query('SELECT id FROM assistente_conversas WHERE id = $1 AND publicador_id = $2 FOR SHARE', [id, publicadorId]);
  const contexto = await lerContexto(db, publicadorId, id);
  if (!contexto) return responder('Conversa não encontrada.', 404);
  if (!contexto.mensagemComAnexos?.anexosReutilizaveis) return responder('Anexe o PDF à conversa para gerar a prévia.', 422);
  const entrada = await lerAnexosRecentes(db, publicadorId, id, contexto.versao);
  return entrada ? { entrada } : responder(conflito, 409);
}

export async function resolverImportacao(db, id, publicadorId, signal) {
  const anexos = await obterAnexos(db, id, publicadorId, false);
  if (!anexos.entrada) return anexos;
  const { previa, erro } = await prepararImportacao(db, anexos.entrada, { signal });
  if (erro) return responder(erro, 422);
  return { status: 200, dados: { previa: { ...previa, comprovante: comprovanteImportacao(previa, id, publicadorId) } } };
}

export async function registrarImportacao(pool, id, publicadorId, { comprovante, selecao }, signal) {
  const assinatura = verificarImportacao(comprovante, id, publicadorId);
  if (!assinatura) return responder('Esta prévia expirou ou é inválida. Abra uma nova prévia.', 409);
  if (!Array.isArray(selecao) || !selecao.length) return responder('Selecione ao menos uma designação.', 422);
  const client = await pool.connect();
  let transacao = false;
  try {
    await client.query('BEGIN');
    transacao = true;
    const acesso = await getUserAccess(client, publicadorId);
    if (!podeConsultar(acesso?.permissions, 'privilegios')) return responder('Acesso negado para importar privilégios.', 403);
    const anexos = await obterAnexos(client, id, publicadorId, true);
    if (!anexos.entrada) return anexos;
    const { previa } = await prepararImportacao(client, anexos.entrada, { bloquear: true, signal });
    if (!previa || !correspondeImportacao(previa, assinatura)) return responder(conflito, 409);
    const vagas = selecionarImportacao(previa, selecao);
    if (!vagas) return responder('Seleção inválida. Revise os publicadores na prévia.', 422);
    signal?.throwIfAborted();
    if (!await preencherVagasMecanicas(client, vagas)) return responder(conflito, 409);
    await registerAuditLog(client, {
      userId: publicadorId, action: 'privilegios_atribuidos', entity: 'reuniao', entityId: previa.inicio,
      details: { origem: 'assistente_importacao_pdf', conversa_id: id, inicio: previa.inicio, fim: previa.fim,
        reuniao_ids: [...new Set(vagas.map(vaga => vaga.reuniaoId))], total: vagas.length },
    });
    signal?.throwIfAborted();
    await client.query('COMMIT');
    transacao = false;
    return responder(vagas.length === 1 ? '1 designação importada.' : `${vagas.length} designações importadas.`, 200);
  } catch (error) {
    if (['23505', '40001', '40P01'].includes(error.code)) return responder(conflito, 409);
    throw error;
  } finally {
    if (transacao) await client.query('ROLLBACK').catch(() => {});
    client.release();
  }
}
