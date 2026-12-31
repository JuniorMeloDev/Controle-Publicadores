'use client';

import { useState, useEffect, useCallback } from 'react';
import { DashboardLayout } from '@/app/components/DashboardLayout';
import { Button } from '@/app/components/ui/button';
import { FieldOutingResults } from '@/app/components/designacoes/FieldOutingResults';
import { fieldToday, brDate, ageDays, statuses } from '@/app/lib/field-status';

export default function Page() {
  const [rows, setRows] = useState(null);
  const [selected, setSelected] = useState(null);
  const [feedback, setFeedback] = useState('');
  const today = fieldToday();
  const refresh = useCallback(async message => {
    try {
      const response = await fetch('/api/admin/meus-territorios', { cache: 'no-store' });
      if (!response.ok) throw new Error();
      const items = await response.json();
      setRows(items);
      setFeedback(message || '');
      if (!message) {
        const target = Number(new URLSearchParams(location.search).get('entrega'));
        setSelected(items.find(row => row.id === target && row.data <= fieldToday()) || null);
      }
    } catch { setFeedback('Não foi possível carregar seus territórios. Atualize a página.'); }
  }, []);
  useEffect(() => { refresh(); }, [refresh]);
  return <DashboardLayout><div className="mx-auto max-w-4xl space-y-4 p-4 sm:p-6">
    <h1 className="text-2xl font-bold text-gray-900">Meus territórios</h1>
    <p className="text-sm text-gray-600">Acompanhe suas entregas e as saídas que você dirige.</p>
    {feedback && <p role="status" className="text-sm text-purple-700">{feedback}</p>}
    {!rows && !feedback && <p>Carregando…</p>}
    {rows?.length === 0 && <p className="rounded-xl border p-6 text-gray-600">Você não tem territórios em aberto.</p>}
    {rows?.map(row => <article key={row.id} className="space-y-3 rounded-xl border border-gray-200 bg-white p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-gray-900">Território {row.numero}</h2>
        <span className={row.status === 'atrasado' ? 'text-red-600' : 'text-purple-700'}>{statuses[row.status]}{row.status === 'atrasado' && ' · ' + ageDays(row.data, today) + ' dia(s)'}</span>
      </div>
      <p className="text-sm text-gray-600">{[brDate(row.data), row.horario, row.local].filter(Boolean).join(' · ')}</p>
      <p className="whitespace-pre-wrap text-sm text-gray-600">{row.resultado === 'parcial' ? row.observacoes : row.orientacoes_continuacao || row.observacoes}</p>
      <div className="flex flex-wrap items-center gap-3">
        {row.data <= today && <Button onClick={() => setSelected(row)}>{'Informar resultado'}</Button>}
        {row.map && <a className="text-sm font-medium text-purple-700 underline" href={row.map} target="_blank" rel="noreferrer">Ver mapa</a>}
      </div>
    </article>)}
    {selected && <FieldOutingResults personal={{ ...selected, today }} outing={{ id: selected.saida_id, data: selected.data, horario: selected.horario, territorios: [selected.territorio_id] }}
      data={{ designacoes: [], resultados: [], territorios: [{ id: selected.territorio_id, numero: selected.numero }] }}
      onSaved={refresh} onClose={() => setSelected(null)} />}
  </div></DashboardLayout>;
}
