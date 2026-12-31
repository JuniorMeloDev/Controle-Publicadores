import { randomUUID } from 'node:crypto';
import { processarAcaoMuse } from './muse-acao.js';
import { acoesTerritorio } from './muse.js';
import { todayInBrazil } from './alerts.js';
import { prepararTerritorio, aplicarTerritorio } from './assistente/territorios.js';

const conflito = 'A entrega mudou ou a prévia expirou. Consulte os territórios e peça uma nova aprovação.';
const negado = 'Habilite a consulta e a permissão específica dessa ação de território no Muse.';

export async function executarTerritorioMuse(db, titular, dados, oferta, confirmar, registros, acesso) {
  if (confirmar && (oferta?.tipo !== 'territorio' || oferta.id !== dados.propostaId || oferta.expira <= Date.now())) return [409, { erro: conflito }];
  const pedido = confirmar ? oferta.pedido : dados;
  if (typeof pedido?.acao !== 'string' || !Object.hasOwn(acoesTerritorio, pedido.acao)) return [400, { erro: 'Escolha resultado, transferir ou lembrar.' }];
  if (!acesso.territorios?.includes(acoesTerritorio[pedido.acao])) return [403, { erro: negado }];
  if (confirmar && oferta.confirmada) return [200, oferta.resultado];
  await db.query('SELECT pg_advisory_xact_lock(73428191)');
  let plano;
  try { plano = await prepararTerritorio(db, pedido, todayInBrazil()); }
  catch (error) {
    if (confirmar && error.status === 422) return [409, { erro: conflito }];
    throw error;
  }
  const salvar = p => db.query('UPDATE muse_piloto SET proposta=$1::jsonb WHERE publicador_id=$2', [JSON.stringify(p), titular]);
  if (!confirmar) {
    const proposta = { tipo: 'territorio', id: randomUUID(), expira: Date.now() + 900000, pedido, assinatura: plano.assinatura };
    await salvar(proposta);
    return [200, { confirmada: false, propostaId: proposta.id, expiraEm: new Date(proposta.expira).toISOString(),
      texto: plano.texto + '\nNada foi alterado. Mostre a prévia inteira e aguarde nova mensagem de aprovação explícita.' }];
  }
  if (oferta.assinatura !== plano.assinatura) return [409, { erro: conflito }];
  const avisos = await aplicarTerritorio(db, plano, titular, 'muse');
  if (oferta.expira <= Date.now()) return [409, { erro: conflito }];
  const resultado = { confirmada: true, texto: avisos.length ? avisos.length + ' lembrete(s) registrado(s) no aplicativo.' : 'Alteração registrada.\n' + plano.texto };
  await salvar({ ...oferta, confirmada: true, resultado });
  return [200, resultado, avisos];
}

export function processarTerritorioMuse(request, confirmar, aposGravar) {
  return processarAcaoMuse(request, { confirmar, conflito, negado, aposGravar, executar: executarTerritorioMuse,
    evento: confirmar ? 'confirmar_territorio' : 'preparar_territorio',
    acao: confirmar ? 'confirmarTerritorio' : 'prepararTerritorio',
    falha: 'Não foi possível atualizar o território. Confira a situação antes de repetir.' });
}
