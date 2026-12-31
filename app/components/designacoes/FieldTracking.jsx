'use client';

import { useState } from 'react';
import { Button } from '@/app/components/ui/button';
import { FieldBatchDialog, saveFieldBatch, fieldControl } from './FieldBatchDialog';
import { statuses, ageDays, brDate, isOpen } from '@/app/lib/field-status';

const tones = {
  disponivel: 'bg-green-50 text-green-700', concluido: 'bg-green-50 text-green-700',
  atrasado: 'bg-red-50 text-red-700', parcial: 'bg-orange-50 text-orange-700',
  programado: 'bg-blue-50 text-blue-700', designado: 'bg-purple-50 text-purple-700',
};
export function FieldBadge({ status, date, today }) {
  const days = status === 'atrasado' ? ageDays(date, today) : 0;
  return <span className={'inline-flex rounded-md px-2 py-1 text-xs font-semibold ' + (tones[status] || 'bg-gray-100 text-gray-700')}>
    {statuses[status]}{days > 0 && ` há ${days} ${days === 1 ? 'dia' : 'dias'}`}
  </span>;
}

export function FieldSummary({ board, today, onChoose, disabled }) {
  const cards = { disponivel: 'Disponíveis', programado: 'Programados', designado: 'Hoje', parcial: 'Parciais', atrasado: 'Atrasados', concluido: 'Concluídos no mês' };
  return <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 xl:grid-cols-6">
    {Object.entries(cards).map(([key, label]) => {
      const total = key === 'concluido' ? board.history.filter(e => e.delivery?.data_conclusao?.startsWith(today.slice(0,7))).length
        : board.current.filter(e => e.status === key).length;
      return <button key={key} disabled={disabled} onClick={() => onChoose(key)}
        className="rounded-xl border border-gray-200 bg-white p-3 text-left hover:border-purple-400 focus-visible:ring-2 focus-visible:ring-purple-500">
        <span className="block text-xs font-medium text-gray-600">{label}</span>
        <strong className={'mt-1 block text-xl tabular-nums ' + tones[key].split(' ')[1]}>{total}</strong>
      </button>;
    })}
  </div>;
}

export function TrackingDialog({ request, onClose, onSaved }) {
  const [reason, setReason] = useState('');
  const { action, event } = request;
  const messages = {
    review: ['Marcar como revisado', 'Registre a explicação. A revisão preserva os dados originais e não conta como conclusão.'],
    remind: ['Enviar lembrete', 'O responsável e o dirigente da saída, quando houver, receberão um aviso no aplicativo. Limitado a um lembrete manual por dia.'],
    reopen: ['Reabrir resultado', 'O resultado anterior ficará na auditoria. A entrega voltará a aguardar resultado. Confira as quadras antes de salvar a correção.'],
  };
  return <FieldBatchDialog title={messages[action][0]} description={messages[action][1]} onClose={onClose} saveLabel="Confirmar" onSave={async () => {
    await saveFieldBatch({ entity: 'saidas', action, id: event.outing?.id, territorio_id: event.id,
      designacao_id: event.delivery?.id, resultado_id: event.saved?.id, motivo: reason });
    await onSaved(action === 'remind' ? 'Lembrete registrado.' : action === 'review' ? 'Revisão registrada.' : 'Entrega reaberta. Informe o resultado correto.');
    onClose();
  }}>
    <p className="text-sm text-gray-600">Saída {event.outing?.id || 'individual'} · {brDate(event.date)}</p>
    {['review','reopen'].includes(action) && <label className="block text-sm">Motivo<textarea required maxLength={500} className={fieldControl} value={reason} onChange={e => setReason(e.target.value)} /></label>}
  </FieldBatchDialog>;
}

export function TrackingActions({ event, controls, history = false }) {
  const { canEdit, today, inform, transfer, cancel, edit, track } = controls;
  const { outing, delivery, saved, status, entry, issue } = event;
  const open = delivery && isOpen(delivery);
  const action = (label, onClick) => <Button type="button" size="sm" variant="outline" onClick={onClick}>{label}</Button>;
  return <>
    {canEdit && <>
      {open && event.date <= today && <>
        {action('Informar resultado', () => inform({
          ...outing, data: event.date, territorios: [event.id], grupos: [],
          managed: { id: delivery.id, resultado: saved?.resultado, saida_id: outing?.id, today },
        }))}
        {action('Transferir', () => transfer(delivery))}
        {delivery.lembrete_manual === today || entry?.reminder === today
          ? <span className="text-sm text-gray-600">Lembrete solicitado</span>
          : action('Enviar lembrete', () => track({ event, action: 'remind' }))}
      </>}
      {issue && outing && !delivery && !event.result && !entry.queued && outing.data <= today && outing.dirigente_publicador_id &&
        action('Informar resultado', () => inform({ ...outing, territorios: [event.id], grupos: [] }))}
      {history && open && !saved && cancel(delivery)}
      {history && outing && saved && status !== 'transferido' && !(delivery?.data_conclusao && saved.resultado !== 'concluido') && action('Corrigir resultado', () => track({ event, action: 'reopen' }))}
      {issue && outing && !delivery && !saved && !entry?.review && action('Editar saída', () => edit('saidas', outing))}
      {issue && !entry?.queued && action('Marcar como revisado', () => track({ event, action: 'review' }))}
    </>}
    {action('Mapa', () => controls.map(event.id))}
    {!history && action('Histórico', () => controls.history(event.id))}
  </>;
}

export function TrackingList({ rows, data, controls, history }) {
  const person = id => data.publicadores.find(p => p.id === id)?.nome;
  if (!rows.length) return <p className="p-8 text-center text-sm text-gray-500">Nenhum registro encontrado.</p>;
  return rows.map(event => {
    const { delivery, date, id, outing, issue, saved, entry } = event;
    const previous = data.designacoes.find(d => d.id === delivery?.designacao_anterior_id);
    const next = delivery?.data_transferencia && data.designacoes.find(d => d.designacao_anterior_id === delivery.id);
    return <article key={outing ? outing.id + '-' + id : 'd-' + delivery.id} className="flex flex-col gap-3 p-4 xl:flex-row">
      <div className="min-w-0 flex-1 space-y-1 text-sm text-gray-600">
        <h4 className="font-semibold text-gray-900">Território {data.territorios.find(t => t.id === id)?.numero} · {person(event.owner) || delivery?.responsavel_nome || 'Responsável a definir'}</h4>
        <div className="flex flex-wrap items-center gap-2"><FieldBadge {...event} today={controls.today} />
          {outing ? 'Saída ' + outing.id : delivery?.origem_importacao ? 'Importado' : 'Entrega'} · {brDate(date)}
          {delivery?.data_conclusao && delivery.data_conclusao !== date && ' · Conclusão em ' + brDate(delivery.data_conclusao)}
        </div>
        {issue && <p className="font-medium text-orange-700">{issue}</p>}
        {(entry?.review || delivery?.revisado) && <p>Revisado · {entry?.review || delivery.revisado}</p>}
        {previous && <p>{previous.publicador_id === event.owner ? 'Continuação com o mesmo responsável' : 'Recebido de ' + person(previous.publicador_id)}</p>}
        {next && <p>{next.publicador_id === event.owner ? 'Continuação' : 'Transferido para ' + person(next.publicador_id)} em {brDate(delivery.data_transferencia)}</p>}
        {!outing && delivery.observacoes && !delivery.observacoes.startsWith('Entrega registrada pela saída ') && <p className="break-words">{delivery.observacoes}</p>}
        {delivery?.orientacoes_continuacao && <p className="break-words">{delivery.orientacoes_continuacao}</p>}
        {saved && <p className="break-words">{saved.resultado !== event.status && statuses[saved.resultado] + ' · ' + brDate(saved.data) + ' '}{saved.observacoes}</p>}
      </div>
      <div className="flex flex-wrap items-start gap-2 xl:max-w-[55%]"><TrackingActions event={event} controls={controls} history={history} /></div>
    </article>;
  });
}
