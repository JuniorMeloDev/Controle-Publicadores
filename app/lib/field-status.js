import { fieldOutingResults } from './field-service.js';

export const statuses = {
  disponivel: 'Disponível', programado: 'Programado', designado: 'Designado',
  atrasado: 'Resultado atrasado', parcial: 'Parcial', concluido: 'Concluído',
  nao_trabalhado: 'Não trabalhado', transferido: 'Transferido', revisao: 'Revisado', reservado: 'Aguardando entrega anterior',
};
export const fieldToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Sao_Paulo' }).format(new Date());
export const ageDays = (start, end) => Math.round((Date.parse(end) - Date.parse(start)) / 86400000);
export const brDate = value => value?.slice(0, 10).split('-').reverse().join('/') || '—';
export const isOpen = d => !d.data_conclusao && !d.data_transferencia && !d.data_devolucao;
export const marker = id => `Entrega registrada pela saída ${id}.`;

export function fieldStatus(date, today, result, delivery) {
  if (delivery?.data_devolucao) return 'nao_trabalhado';
  if (delivery?.data_conclusao) return 'concluido';
  if (delivery?.data_transferencia) return 'transferido';
  if (result) return result.resultado;
  if (!date) return 'disponivel';
  if (date > today) return 'programado';
  return date < today ? 'atrasado' : 'designado';
}

export function fieldDashboard(data, today = fieldToday()) {
  const { saidas, designacoes, territorios, resultados = [] } = data;
  const deliveries = new Map(designacoes.map(d => [d.id, d]));
  const events = [], seen = new Set(), review = [];
  for (const outing of saidas) {
    const results = fieldOutingResults(outing, designacoes, resultados);
    for (const id of outing.territorios) {
      const entry = outing.acompanhamento?.[id] || {};
      const saved = resultados.find(r => r.saida_id === outing.id && r.territorio_id === id);
      const result = results.find(r => r.territorio_id === id);
      const linked = designacoes.filter(d => d.territorio_id === id && d.observacoes === marker(outing.id));
      const delivery = deliveries.get(saved?.designacao_id) || linked[0];
      const missing = !delivery && !result && !entry.queued;
      if (delivery) seen.add(delivery.id);
      const event = { id, outing, delivery, saved, result, date: outing.data, entry,
        owner: delivery?.publicador_id || entry.owner || outing.dirigente_publicador_id,
        status: entry.review && missing ? 'revisao' : entry.queued ? 'reservado' : fieldStatus(outing.data, today, result, delivery) };
      events.push(event);
      const issue = entry.queued && outing.data <= today ? 'Reserva aguardando a entrega anterior' : missing ? 'Sem entrega vinculada' : linked.length > 1 ? 'Entregas duplicadas'
        : delivery?.designacao_anterior_id && deliveries.get(delivery.designacao_anterior_id)?.publicador_id === delivery.publicador_id
          ? 'Continuação com o mesmo responsável' : null;
      if (issue && !entry.review) review.push({ ...event, issue });
    }
  }
  for (const delivery of designacoes) {
    if (seen.has(delivery.id)) continue;
    const saved = resultados.find(r => r.designacao_id === delivery.id);
    const event = { id: delivery.territorio_id, delivery, saved, result: saved, date: delivery.data_designacao, owner: delivery.publicador_id,
      status: fieldStatus(delivery.data_designacao, today, saved, delivery) };
    events.push(event);
    if (!delivery.origem_importacao && !delivery.revisado && !saved && !delivery.data_conclusao && !delivery.data_transferencia) review.push({ ...event, issue: 'Designação sem saída vinculada' });
  }
  const current = territorios.filter(t => t.ativo).map(t => {
    const list = events.filter(e => e.id === t.id);
    const open = list.find(e => e.delivery && isOpen(e.delivery));
    if (open) return open.status === 'nao_trabalhado' ? { ...open, status: 'parcial' } : open;
    // A historical schedule alone must not reopen a later completion.
    const latest = list.filter(e => !e.result && !e.delivery && !e.entry.review && !list.some(other => (other.delivery || other.saved) && other.date >= e.date && other !== e) && (!t.ultima_conclusao || e.date > t.ultima_conclusao))
      .sort((a,b) => a.date.localeCompare(b.date));
    return latest.filter(e => e.date <= today).at(-1) || latest[0] || { id: t.id, status: 'disponivel' };
  });
  const pending = current.filter(e => e.delivery && ['atrasado','parcial'].includes(e.status)).sort((a,b) => a.date.localeCompare(b.date));
  const history = [...events].sort((a,b) => b.date.localeCompare(a.date));
  return { events, current, pending, review, history };
}
