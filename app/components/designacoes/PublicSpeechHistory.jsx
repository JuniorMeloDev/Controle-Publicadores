'use client';

import { useId, useState } from 'react';
import { History } from 'lucide-react';
import { formatDateBR } from '@/app/lib/date-format';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/app/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/app/components/ui/tabs';
import { designationActionClass } from './DesignationLayout';

export function PublicSpeechHistoryEntries({ entries, byPresident = false }) {
    if (!entries.length) return <p className="text-sm text-gray-600">Nenhum registro anterior.</p>;
    return <ul className="divide-y divide-gray-200 rounded-md border border-gray-200">
        {entries.map(talk => <li key={talk.id} className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1 px-3 py-2 text-sm">
            <div className="min-w-0 flex-1 basis-32 break-words">
                <p className="font-medium text-gray-900">{byPresident ? talk.tema?.trim() || 'Tema não informado' : talk.orador?.trim() || 'Orador não informado'}</p>
                {(byPresident || talk.congregacao) && <p className="text-xs text-gray-600">
                    {byPresident ? [talk.orador, talk.congregacao].filter(Boolean).join(' · ') : talk.congregacao}
                </p>}
            </div>
            <time dateTime={talk.data} className="shrink-0 tabular-nums text-gray-600">{formatDateBR(talk.data)}</time>
        </li>)}
    </ul>;
}

function HistoryFilter({ groups, byPresident = false }) {
    const [selected, setSelected] = useState('');
    const selectId = useId();
    if (!groups.size) return <p className="py-3 text-sm text-gray-600">Nenhum registro anterior.</p>;
    const options = [...groups].sort(([, a], [, b]) => a.label.localeCompare(b.label, 'pt-BR', { numeric: true })
        || (a.detail || '').localeCompare(b.detail || '', 'pt-BR'));
    const labels = new Map();
    for (const [, group] of options) labels.set(group.label, (labels.get(group.label) || 0) + 1);
    const selection = groups.get(selected);
    return <div className="space-y-3">
        <div className="grid gap-1.5 text-sm font-medium">
            <label htmlFor={selectId}>{byPresident ? 'Presidente' : 'Tema'}</label>
            <select id={selectId} value={selected} onChange={event => setSelected(event.target.value)}
                className="h-10 w-full min-w-0 rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900">
                <option value="">{byPresident ? 'Selecione um presidente' : 'Selecione um tema'}</option>
                {options.map(([key, { label, detail }]) => <option key={key} value={key}>
                    {labels.get(label) > 1 && detail ? `${label} · ${detail}` : label}
                </option>)}
            </select>
        </div>
        {selection && <PublicSpeechHistoryEntries entries={selection.entries} byPresident={byPresident} />}
    </div>;
}

export function PublicSpeechHistory({ history, loading, error }) {
    const tabId = useId();
    return <Dialog>
        <DialogTrigger asChild>
            <button type="button" className={`${designationActionClass} col-span-2 border border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100`}>
                <History size={16} aria-hidden="true" /> Histórico de designações
            </button>
        </DialogTrigger>
        <DialogContent className="max-h-[85dvh] max-w-2xl overflow-y-auto bg-white text-gray-900">
            <DialogHeader className="pr-8 text-left">
                <DialogTitle>Histórico de Discursos Públicos</DialogTitle>
                <DialogDescription>Consulte as datas, os oradores e as presidências das reuniões anteriores.</DialogDescription>
            </DialogHeader>
            {loading ? <p role="status" className="text-sm text-gray-600">Carregando histórico…</p>
                : error ? <p role="alert" className="text-sm text-red-700">Não foi possível carregar o histórico.</p>
                : <Tabs defaultValue="temas" className="w-full min-w-0">
                    <TabsList role="tablist" aria-label="Consultar histórico por" className="grid w-full grid-cols-2">
                        <TabsTrigger id={`${tabId}-temas`} aria-controls={`${tabId}-painel-temas`} value="temas">Por tema</TabsTrigger>
                        <TabsTrigger id={`${tabId}-presidentes`} aria-controls={`${tabId}-painel-presidentes`} value="presidentes">Por presidente</TabsTrigger>
                    </TabsList>
                    <TabsContent id={`${tabId}-painel-temas`} aria-labelledby={`${tabId}-temas`} value="temas"><HistoryFilter groups={history.byTheme} /></TabsContent>
                    <TabsContent id={`${tabId}-painel-presidentes`} aria-labelledby={`${tabId}-presidentes`} value="presidentes"><HistoryFilter groups={history.byPresident} byPresident /></TabsContent>
                </Tabs>}
        </DialogContent>
    </Dialog>;
}
