import { createHash } from 'node:crypto';
import { fieldDashboard, statuses, ageDays, brDate, isOpen } from '../field-status.js';
import { fieldError, mutateFieldService } from '../field-service-server.js';
import { personalAction } from '../personal-territories.js';
import { registerAuditLog } from '../audit-log.js';
import { isCalendarDate } from '../meeting-calendar.js';
import { FIELD_RESULTS } from '../field-planner.js';

const normal = s => String(s || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
const limpo = s => String(s || '—').replace(/[|\r\n]/g, ' ');
const falha = message => { throw fieldError(message, 422); };
const assinatura = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

async function carregar(db, hoje) {
  const { rows: territorios } = await db.query(`SELECT t.id,t.numero,t.ativo,max(d.data_conclusao)::text AS ultima_conclusao
    FROM campo_territorios t LEFT JOIN campo_designacoes d ON d.territorio_id=t.id GROUP BY t.id,t.numero,t.ativo ORDER BY t.numero`);
  const { rows: saidas } = await db.query(`SELECT id,data::text,territorios,dirigente_publicador_id,acompanhamento
    FROM campo_saidas WHERE modalidade='territorio' ORDER BY data,horario,id`);
  const { rows: designacoes } = await db.query(`SELECT d.*,data_designacao::text,data_conclusao::text,data_transferencia::text,
    data_devolucao::text,lembrete_manual::text FROM campo_designacoes d ORDER BY d.data_designacao DESC,d.id DESC`);
  const { rows: resultados } = await db.query('SELECT r.*,data::text FROM campo_saida_resultados r ORDER BY r.data DESC,r.id DESC');
  const { rows: pessoas } = await db.query(`SELECT p.id,p.nome_completo AS nome,p.nome_chamado AS apelido,COALESCE(g.ativo,true) AS ativo
    FROM publicadores p LEFT JOIN grupos g ON g.id=p.grupo_id ORDER BY p.id`);
  const pessoa = id => pessoas.find(p => p.id === id);
  const nome = id => pessoa(id)?.apelido || pessoa(id)?.nome;
  const porId = id => territorios.find(t => t.id === id);
  return { ...fieldDashboard({ territorios, saidas, designacoes, resultados }, hoje), pessoas, nome, porId };
}

export async function consultarTerritorios(db, pedido, hoje) {
  const b = await carregar(db, hoje);
  const { visao, numero, responsavel, pagina = 1, inicio, fim } = pedido;
  const fontes = {
    pendencias: b.pending, atrasados: b.pending.filter(e => e.status === 'atrasado'),
    parciais: b.pending.filter(e => e.status === 'parcial'), revisao: b.review,
    disponiveis: b.current.filter(e => e.status === 'disponivel').sort((a,z) =>
      (b.porId(a.id).ultima_conclusao || '').localeCompare(b.porId(z.id).ultima_conclusao || '')),
    historico: b.history, situacao: b.current,
    reservados: b.events.filter(e => ['programado','reservado'].includes(e.status)).sort((a,z) => a.date.localeCompare(z.date)),
  };
  const pessoa = e => b.nome(e.owner) || e.delivery?.responsavel_nome;
  const lista = fontes[visao].filter(e => (!numero || b.porId(e.id)?.numero === numero)
    && (!inicio || (e.date >= inicio && e.date <= fim))
    && (!responsavel || [pessoa(e), b.pessoas.find(p => p.id === e.owner)?.nome].some(n => normal(n).includes(normal(responsavel)))));
  const paginas = Math.max(1, Math.ceil(lista.length / 100));
  const linhas = lista.slice((pagina - 1) * 100, pagina * 100).map(e => {
    const t = b.porId(e.id);
    const semEntrega = !e.delivery && !e.result && !e.entry?.queued && !e.entry?.review && e.outing && e.date <= hoje;
    const situacao = semEntrega ? 'Sem entrega vinculada' : statuses[e.status];
    const info = [e.issue !== situacao && e.issue, !semEntrega && e.status === 'atrasado' && ageDays(e.date, hoje) + ' dia(s) de atraso',
      e.outing && 'Saída ' + e.outing.id, e.delivery?.data_conclusao && 'Conclusão em ' + brDate(e.delivery.data_conclusao),
      e.delivery?.data_transferencia && 'Transferido em ' + brDate(e.delivery.data_transferencia),
      e.saved && e.saved.resultado !== e.status && FIELD_RESULTS[e.saved.resultado] + ' em ' + brDate(e.saved.data),
      e.delivery?.quadras_concluidas?.length && e.status === 'parcial' && e.delivery.quadras_concluidas.length + ' quadra(s) concluída(s)',
      visao !== 'historico' && (t.ultima_conclusao ? 'Última conclusão em ' + brDate(t.ultima_conclusao) : 'Sem conclusão registrada')];
    return '| ' + [t.numero, situacao, pessoa(e), brDate(e.date), info.filter(Boolean).join(' · ')].map(limpo).join(' | ') + ' |';
  });
  const texto = linhas.length ? ['Territórios · ' + lista.length + ' registro(s) · página ' + pagina + '/' + paginas,
    '| Território | Situação | Responsável | Data | Detalhes |','|---|---|---|---|---|', ...linhas].join('\n') : 'Nenhum registro para esta consulta.';
  return { texto, paginacao: { pagina, paginas, total: lista.length, proximaPagina: pagina < paginas ? pagina + 1 : null } };
}

export async function prepararTerritorio(db, pedido, hoje) {
  const { acao, numero, todos, resultado, observacoes, responsavel, data = hoje } = pedido;
  const campos = { resultado: ['numero','resultado','observacoes','data'], transferir: ['numero','responsavel','data'], lembrar: ['numero','todos'] };
  if (typeof acao !== 'string' || !Object.hasOwn(campos, acao) || Object.keys(pedido).some(k => k !== 'acao' && !campos[acao].includes(k))) falha('Confira os campos da operação.');
  if (todos !== undefined ? todos !== true || numero !== undefined : !Number.isInteger(numero) || numero < 1) falha('Informe um território ou solicite explicitamente todos os lembretes.');
  if (typeof data !== 'string' || !isCalendarDate(data) || data > hoje) falha('Informe uma data válida até hoje.');
  if (acao === 'resultado' && (typeof resultado !== 'string' || !Object.hasOwn(FIELD_RESULTS, resultado) ||
      (observacoes !== undefined && (typeof observacoes !== 'string' || observacoes.length > 2000)) ||
      (resultado !== 'concluido' && !observacoes?.trim()))) falha('Informe o resultado e, para parcial ou não trabalhado, explique o que faltou ou o motivo.');
  const b = await carregar(db, hoje);
  let destino;
  if (acao === 'transferir') {
    if (typeof responsavel !== 'string' || !normal(responsavel) || responsavel.length > 150) falha('Qual o nome do novo responsável?');
    const chave = normal(responsavel);
    const opcoes = b.pessoas.filter(p => p.ativo && [p.nome,p.apelido].some(n => normal(n) === chave || normal(n).startsWith(chave + ' ')));
    if (opcoes.length !== 1) falha('Informe o nome completo de um único responsável ativo.');
    destino = opcoes[0];
  }
  const alvos = b.current.filter(e => e.delivery && isOpen(e.delivery) && e.date <= hoje &&
    (todos ? e.status === 'atrasado' && e.delivery.lembrete_manual !== hoje && e.entry?.reminder !== hoje : b.porId(e.id).numero === numero));
  if (!alvos.length || alvos.length > 100) falha('Nenhuma entrega elegível ou mais de 100 entregas. Confira as pendências.');
  const linhas = [], estado = [], comandos = [];
  for (const e of alvos) {
    const d = e.delivery;
    if (data < e.date || data < e.saved?.data) falha('A data não pode ser anterior à entrega ou ao último resultado.');
    const nomes = [...new Set([d.publicador_id, e.outing?.dirigente_publicador_id].filter(Boolean))].map(b.nome);
    const n = b.porId(e.id).numero;
    const prefixo = 'Território ' + n + ' · ' + b.nome(d.publicador_id) + ' · entrega de ' + brDate(e.date) + ' · ';
    if (acao === 'lembrar') {
      if (d.lembrete_manual === hoje || e.entry?.reminder === hoje) falha('Lembrete já solicitado hoje.');
      comandos.push({ entity: 'saidas', action: 'remind', id: e.outing?.id, designacao_id: d.id, territorio_id: e.id });
      linhas.push(prefixo + 'enviar lembrete pelo aplicativo a ' + nomes.join(' e '));
    } else if (acao === 'transferir') {
      if (d.publicador_id === destino.id) falha('Esta pessoa já é responsável pelo território.');
      comandos.push({ entity: 'designacoes', action: 'transfer', id: d.id, publicador_id: destino.id, data_transferencia: data });
      linhas.push(prefixo + 'transferir para ' + destino.nome + ' em ' + brDate(data) + ', preservando o progresso');
    } else {
      if (resultado === 'nao_trabalhado' && (e.saved || d.quadras_concluidas?.length)) falha('Já existe progresso. Informe parcial ou concluído.');
      comandos.push({ action: 'result', delivery: d.id, expected: e.saved?.resultado || 'open', data,
        resultados: [{ territorio_id: e.id, resultado, observacoes: observacoes?.trim() || '' }] });
      linhas.push(prefixo + FIELD_RESULTS[resultado] + ' em ' + brDate(data) + (observacoes ? ' · ' + observacoes.trim() : ''));
    }
    estado.push([d, e.saved, e.entry, e.outing?.id, e.outing?.dirigente_publicador_id, nomes]);
  }
  const texto = linhas.join('\n');
  return { texto, comandos, assinatura: assinatura([hoje, estado, comandos, texto]) };
}

export async function aplicarTerritorio(db, plano, userId, origem) {
  const lembretes = [];
  for (const comando of plano.comandos) {
    const id = comando.delivery || comando.designacao_id || comando.id;
    const resposta = comando.action === 'result'
      ? await personalAction(db, null, comando, undefined, id)
      : await mutateFieldService(db, comando);
    if (resposta.reminderDelivery) lembretes.push(resposta.reminderDelivery);
    await registerAuditLog(db, { userId, action: origem + '_territorio_' + comando.action, entity: 'campo_designacoes', entityId: id,
      details: { origem, comando, transferencia: resposta.transferencia } });
  }
  return lembretes;
}
