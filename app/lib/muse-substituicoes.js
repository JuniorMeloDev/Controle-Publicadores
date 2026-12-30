import { REFUSAL_ASSIGNMENT_TYPES } from './assignment-refusal-responsibles.js';
import { randomUUID } from 'node:crypto';
import { acessoMuse, auditarMuse, autenticarMuse, hashMuse, lerPedidoMuse, poolMuse, respostaMuse } from './muse-server.js';
import { dateKey, todayInBrazil } from './alerts.js';
import { getActiveAssignments } from './alert-service.js';
import { getRefusedAssignment } from './assignment-refusals.js';
import { assignmentVersion } from './assignment-response.js';
import { getUserAccess } from './server-access.js';
import { addCalendarDays, calendarWeekStart, isCalendarDate } from './meeting-calendar.js';
import { executarConsultaAssistente, planoDaSubstituicao } from './assistente/consultas.js';
import { acaoParaSubstituirRecusa, normalizarEscolhaSubstituto, podeConsultar, podeConfirmarSubstituicao } from './assistente/politica.js';
import { bloquearRegrasDoResponsavel, responsavelDasRegrasDoAssistente } from './assistente/regras.js';
import { substituirAtribuicaoMecanica } from './mechanical-assignment-save.js';
import { gravarAtribuicoesVidaMinisterio } from './life-ministry-save.js';
import { registerAuditLog } from './audit-log.js';

const conflito = 'A proposta expirou, a escala mudou ou o substituto não está mais disponível. Solicite uma nova prévia.';
const negado = 'Substituição não autorizada para esta conta ou chave.';
const erro = (mensagem, status = 400) => ({ status, body: { erro: mensagem } });
const sucesso = body => ({ status: 200, body });
const apenas = (obj, campos) => Object.keys(obj).every(k => campos.includes(k));
const nomeValido = valor => typeof valor === 'string' && valor.length <= 120 && /\p{L}/u.test(valor);
const limpar = texto => texto.replace(/\[.*?\]\(\/admin\/[^)]*\)/g, '').trim();

async function localizar(db, titular, pedido, hoje) {
  if ('recusaId' in pedido) {
    if (!apenas(pedido, ['recusaId', 'substituto', 'alternativas']) || typeof pedido.recusaId !== 'string' ||
        !/^recusa:[1-9]\d{0,18}$/.test(pedido.recusaId) || BigInt(pedido.recusaId.slice(7)) > 9223372036854775807n)
      return erro('Qual é o identificador do aviso de recusa?');
    return await getRefusedAssignment(db, titular, pedido.recusaId.slice(7), hoje) || erro('Essa recusa não está mais disponível.', 404);
  }
  if (!apenas(pedido, ['data', 'pessoa', 'parte', 'substituto', 'alternativas']) ||
      !isCalendarDate(pedido.data) || pedido.data < hoje || !nomeValido(pedido.pessoa) || !nomeValido(pedido.parte))
    return erro('Qual a data de hoje ou futura, o publicador atual e a parte exata?');
  const lista = await getActiveAssignments(db, { today: pedido.data, until: pedido.data });
  const nome = normalizarEscolhaSubstituto(pedido.pessoa);
  const parte = normalizarEscolhaSubstituto(pedido.parte);
  const opcoes = lista.filter(item => normalizarEscolhaSubstituto(item.nome_parte || '') === parte &&
    [item.nome_completo, item.nome_chamado].some(valor => valor && normalizarEscolhaSubstituto(valor) === nome));
  if (opcoes.length !== 1) return erro(opcoes.length
    ? 'Há mais de uma designação correspondente. Qual é o nome completo ou o aviso de recusa?'
    : 'Não encontrei essa designação ativa. Qual a data, o nome ou apelido e a parte como aparecem na escala?', 422);
  return opcoes[0];
}

export async function sugerirParaAvisoMuse(db, titular, atual, hoje) {
  await db.query('SAVEPOINT sugestao_muse');
  try {
    const acesso = await getUserAccess(db, titular);
    const acao = acaoParaSubstituirRecusa(atual.origem);
    if (!acao || !acesso || !podeConsultar(acesso.permissions, acao)) return null;
    const responsavelId = await responsavelDasRegrasDoAssistente(db);
    if (!responsavelId) return null;
    const resultado = await executarConsultaAssistente(db, acesso.permissions, planoDaSubstituicao(atual), hoje, {
      responsavelId, designacaoRecusada: atual, pedidoSubstituicao: { tipo: 'alternativas' }, somenteLeitura: true,
    });
    return { requisito: resultado.requisito || undefined, alternativas: resultado.alternativas ?? [], excecao: Boolean(resultado.excecao) };
  } catch {
    // Uma falha na consulta de candidatos não deve impedir o alerta de recusa.
    await db.query('ROLLBACK TO SAVEPOINT sugestao_muse');
    return null;
  } finally {
    await db.query('RELEASE SAVEPOINT sugestao_muse');
  }
}

async function preparar(db, titular, permissoes, pedido, hoje, somenteSugestoes, politica) {
  if (somenteSugestoes) {
    if ('substituto' in pedido || 'alternativas' in pedido) return erro('Para validar um nome, use prepararSubstituicao.');
    pedido = { ...pedido, alternativas: true };
  }
  if (('substituto' in pedido && !nomeValido(pedido.substituto)) ||
      ('alternativas' in pedido && (typeof pedido.alternativas !== 'boolean' || (pedido.alternativas && pedido.substituto))))
    return erro('Deseja uma lista de alternativas ou a prévia de um substituto específico?');
  const atual = await localizar(db, titular, pedido, hoje);
  if (atual.status) return atual;
  const acao = acaoParaSubstituirRecusa(atual.origem);
  if (!acao) return erro('A troca está disponível para Vida e Ministério e privilégios mecânicos.', 422);
  const areas = pedido.alternativas ? politica.areasSugestao : politica.areasTroca;
  const permitido = pedido.alternativas ? podeConsultar : podeConfirmarSubstituicao;
  if (!areas?.includes(REFUSAL_ASSIGNMENT_TYPES[atual.origem]) || !permitido(permissoes, acao)) return erro(negado, 403);
  const responsavelId = await responsavelDasRegrasDoAssistente(db);
  if (!responsavelId) return erro('Não foi possível verificar as regras.', 503);
  const pedidoSubstituicao = pedido.alternativas ? { tipo: 'alternativas' } : pedido.substituto
    ? { tipo: 'escolher', nome: normalizarEscolhaSubstituto(pedido.substituto) } : undefined;
  const plano = planoDaSubstituicao(atual);
  const resultado = await executarConsultaAssistente(db, permissoes, plano, hoje,
    { responsavelId, designacaoRecusada: atual, pedidoSubstituicao });
  const vaga = resultado.substituicao;
  const resumo = { data: plano.inicio, parte: atual.nome_parte, area: atual.categoria, requisito: resultado.requisito,
    anterior: atual.nome_completo || atual.nome_chamado };
  if (somenteSugestoes || pedido.alternativas) {
    return sucesso({ ...resumo, texto: limpar(resultado.texto), alternativas: resultado.alternativas ?? [], confirmada: false });
  }
  if (!vaga) {
    await db.query('UPDATE muse_piloto SET proposta = NULL WHERE publicador_id = $1', [titular]);
    return sucesso({ ...resumo, texto: limpar(resultado.texto), alternativas: resultado.alternativas, confirmada: false });
  }
  if (String(vaga.publicadorId) === String(atual.publicador_id)) return erro('Escolha outro publicador.', 422);
  const previa = { ...resumo, substituto: vaga.nome, excecao: Boolean(vaga.excecao) };
  const proposta = { id: randomUUID(), versao: assignmentVersion(atual), recusaId: pedido.recusaId,
    vaga, previa, expira: Date.now() + 15 * 60 * 1000 };
  await db.query('UPDATE muse_piloto SET proposta = $1::jsonb WHERE publicador_id = $2', [JSON.stringify(proposta), titular]);
  return sucesso({ ...previa, propostaId: proposta.id, expiraEm: new Date(proposta.expira).toISOString(), confirmada: false,
    texto: limpar(resultado.texto) + '\n\nMostre a prévia e aguarde uma nova mensagem de confirmação antes de gravar.' });
}

async function confirmar(db, titular, permissoes, pedido, oferta, hoje, politica) {
  if (!apenas(pedido, ['propostaId', 'confirmar', 'autorizarExcecao']) || pedido.confirmar !== true ||
      typeof pedido.propostaId !== 'string' || ('autorizarExcecao' in pedido && typeof pedido.autorizarExcecao !== 'boolean'))
    return erro('É necessário confirmar expressamente a proposta apresentada.');
  if (!oferta || oferta.tipo === 'escala_vm' || oferta.id !== pedido.propostaId) return erro(conflito, 409);
  if (oferta.confirmada) return sucesso({ confirmada: true, texto: 'A troca já foi registrada.' });
  if (oferta.expira <= Date.now() || oferta.previa.data < hoje) return erro(conflito, 409);
  if (oferta.previa.excecao !== (pedido.autorizarExcecao === true))
    return erro('Confirme separadamente se autoriza a exceção ao intervalo entre semanas.');
  const responsavelId = await responsavelDasRegrasDoAssistente(db);
  if (!responsavelId) return erro(negado, 403);
  await bloquearRegrasDoResponsavel(db, responsavelId);
  const data = oferta.previa.data;
  const semana = calendarWeekStart(data);
  await db.query('SELECT id FROM reunioes_registro WHERE data BETWEEN $1::date AND $2::date ORDER BY id FOR UPDATE',
    [addCalendarDays(semana, -7), addCalendarDays(semana, 13)]);
  const atual = oferta.recusaId
    ? await getRefusedAssignment(db, titular, oferta.recusaId.slice(7), hoje)
    : (await getActiveAssignments(db, { today: data, until: data })).find(item => assignmentVersion(item) === oferta.versao);
  if (!atual || assignmentVersion(atual) !== oferta.versao || dateKey(atual.data_reuniao) !== data ||
      (atual.nome_completo || atual.nome_chamado) !== oferta.previa.anterior) return erro(conflito, 409);
  const acao = acaoParaSubstituirRecusa(atual.origem);
  if (!politica.areasTroca?.includes(REFUSAL_ASSIGNMENT_TYPES[atual.origem]) || !podeConfirmarSubstituicao(permissoes, acao)) return erro(negado, 403);
  const { substituicao } = await executarConsultaAssistente(db, permissoes, planoDaSubstituicao(atual), hoje,
    { responsavelId, designacaoRecusada: atual, pedidoSubstituicao: { publicadorId: oferta.vaga.publicadorId } });
  if (!substituicao || ['reuniaoId', 'tipoId', 'slot', 'publicadorId', 'nome', 'excecao']
    .some(campo => substituicao[campo] !== oferta.vaga[campo]) || Date.now() >= oferta.expira) return erro(conflito, 409);
  const mecanica = acao === 'substitutos';
  const gravada = mecanica ? await substituirAtribuicaoMecanica(db, substituicao, atual)
    : await gravarAtribuicoesVidaMinisterio(db, [{ ...substituicao, substituida: atual }]);
  if (!gravada) return erro(conflito, 409);
  await registerAuditLog(db, {
    userId: titular, action: mecanica ? 'privilegios_atribuidos' : 'vida_ministerio_atribuidas',
    entity: 'reuniao', entityId: String(substituicao.reuniaoId),
    details: { origem: 'muse', data, designacao: atual.nome_parte, publicador_anterior_id: atual.publicador_id,
      publicador_id: substituicao.publicadorId, excecao_intervalo: oferta.previa.excecao },
  });
  await db.query('UPDATE muse_piloto SET proposta = $1::jsonb WHERE publicador_id = $2',
    [JSON.stringify({ id: oferta.id, confirmada: true }), titular]);
  const texto = substituicao.slot === 'presidente'
    ? 'Presidente, comentários iniciais e finais e cântico do meio atualizados para a mesma pessoa. As orações foram mantidas.'
    : 'Substituição confirmada na escala.';
  return sucesso({ ...oferta.previa, confirmada: true, texto });
}

export async function processarTrocaMuse(request, gravar, somenteSugestoes = false) {
  const auth = request.headers.get('authorization') || '';
  if (!/^Bearer muse_[0-9a-f]{64}$/.test(auth)) return respostaMuse({ erro: 'Chave inválida.' }, 401);
  const hash = hashMuse(auth.slice(7));
  const pedido = await lerPedidoMuse(request);
  if (!pedido || typeof pedido !== 'object' || Array.isArray(pedido)) return respostaMuse({ erro: 'Pedido inválido.' }, 400);
  const evento = gravar ? 'confirmar_troca' : somenteSugestoes ? 'sugerir_troca' : 'preparar_troca';
  let db, autenticado = false;
  try {
    db = await poolMuse.connect();
    const piloto = await autenticarMuse(db, hash);
    if (!piloto) return respostaMuse({ erro: 'Chave inválida ou expirada.' }, 401);
    if (piloto.consultas > 30) return respostaMuse({ erro: 'Limite atingido. Aguarde o próximo minuto.' }, 429);
    autenticado = true;
    await db.query('BEGIN');
    await db.query("SET LOCAL statement_timeout = '10s'");
    const titular = piloto.publicador_id;
    const { rows: [controle] } = await db.query(`SELECT p.proposta FROM muse_piloto p JOIN acessos_app a USING (publicador_id)
      WHERE publicador_id = $1 AND a.super_admin IS TRUE AND chave_hash = $2 AND expira_em > clock_timestamp()
      AND 'substituir' = ANY(escopos) FOR UPDATE OF p FOR SHARE OF a`, [titular, hash]);
    const acesso = controle && await getUserAccess(db, titular);
    const politica = controle && await acessoMuse(db, piloto);
    const hoje = todayInBrazil();
    let resultado = !acesso?.isSuperAdmin ? erro(negado, 403) : gravar
      ? await confirmar(db, titular, acesso.permissions, pedido, controle.proposta, hoje, politica)
      : await preparar(db, titular, acesso.permissions, pedido, hoje, somenteSugestoes, politica);
    if (resultado.status === 200 && !(await db.query('SELECT 1 FROM muse_piloto WHERE publicador_id=$1 AND expira_em > clock_timestamp()', [titular])).rows.length)
      resultado = erro('Chave expirada.', 401);
    if (resultado.status !== 200) await db.query('ROLLBACK');
    await auditarMuse(db, evento, resultado.status);
    if (resultado.status === 200) await db.query('COMMIT');
    return respostaMuse(resultado.body, resultado.status);
  } catch (error) {
    await db?.query('ROLLBACK').catch(() => {});
    const status = ['40001', '23505', '40P01'].includes(error.code) ? 409 : 503;
    if (autenticado) await auditarMuse(db, evento, status).catch(() => {});
    return respostaMuse({ erro: status === 409 ? conflito : 'Não foi possível verificar a troca. Confira a escala antes de tentar novamente.' }, status);
  } finally { db?.release(); }
}
