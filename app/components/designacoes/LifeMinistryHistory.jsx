'use client';

import { useEffect, useState } from 'react';
import { ArrowLeft, ChevronDown, ChevronRight, History } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/app/components/ui/dialog';
import { Input } from '@/app/components/ui/input';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/app/components/ui/tabs';
import { normalizePartTitle } from '@/app/lib/life-ministry-parts';
import { designationActionClass } from './DesignationLayout';

const endpoint = '/api/admin/get-historico-designacoes/vida-ministerio';

function HistoryRequest({ url, children }) {
    const [result, setResult] = useState(null);
    const [attempt, setAttempt] = useState(0);
    useEffect(() => {
        const controller = new AbortController();
        async function load() {
            try {
                const response = await fetch(url, { cache: 'no-store', signal: controller.signal });
                if (!response.ok) throw new Error('Falha ao carregar histórico');
                const data = await response.json();
                if (!controller.signal.aborted) setResult({ data });
            } catch {
                if (!controller.signal.aborted) setResult({ error: true });
            }
        }
        load();
        return () => controller.abort();
    }, [url, attempt]);

    if (!result) return <p role="status" className="py-6 text-sm text-gray-600">Carregando histórico…</p>;
    if (result.error) return (
        <div className="space-y-3 py-3">
            <p role="alert" className="text-sm text-red-700">Não foi possível carregar o histórico.</p>
            <Button type="button" variant="outline" onClick={() => { setResult(null); setAttempt(attempt + 1); }}>Tentar novamente</Button>
        </div>
    );
    return children(result.data);
}

function HistoryChoices({ items, onSelect, label, query, onSearch }) {
    const search = normalizePartTitle(query);
    const matches = items.filter(item => normalizePartTitle(`${item.nome} ${item.detalhe || ''}`).includes(search));
    return (
        <div className="space-y-3">
            <Input type="search" aria-label={label} placeholder={label} value={query} onChange={event => onSearch(event.target.value)} />
            {matches.length ? (
                <ul className="divide-y divide-gray-100 overflow-hidden rounded-lg border border-gray-200">
                    {matches.map(item => (
                        <li key={item.id}>
                            <button type="button" onClick={() => onSelect(item)} className="flex min-h-11 w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm text-gray-900 hover:bg-purple-50 focus-visible:bg-purple-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500">
                                <span className="min-w-0 break-words font-medium">{item.nome}{item.detalhe && (
                                    <span className="block text-xs font-normal text-gray-600">{item.detalhe}</span>
                                )}</span>
                                <ChevronRight size={16} className="shrink-0 text-gray-500" aria-hidden="true" />
                            </button>
                        </li>
                    ))}
                </ul>
            ) : <p role="status" className="py-3 text-sm text-gray-600">Nenhum resultado encontrado.</p>}
        </div>
    );
}

function HistoryEntries({ entries, showPublisher }) {
    if (!entries.length) return <p className="py-3 text-sm text-gray-600">Nenhuma designação encontrada{showPublisher ? ' nos últimos três meses' : ''}.</p>;
    return (
        <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200">
            {entries.map(entry => (
                <li key={entry.id}>
                    <details className="group">
                        <summary className="flex min-h-11 cursor-pointer list-none items-center gap-3 px-3 py-3 text-sm hover:bg-purple-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500 sm:px-4 [&::-webkit-details-marker]:hidden">
                            <span className="min-w-0 flex-1 break-words font-medium text-gray-900">
                                {showPublisher ? entry.nome : entry.parte}
                                {entry.funcao && <span className="ml-2 text-xs font-normal text-gray-600">({entry.funcao})</span>}
                            </span>
                            <time className="shrink-0 tabular-nums text-gray-600" dateTime={entry.data}>{entry.data.split('-').reverse().join('/')}</time>
                            <ChevronDown size={16} aria-hidden="true" className="shrink-0 text-gray-500 group-open:rotate-180" />
                        </summary>
                        <dl className="space-y-2 break-words border-t border-purple-100 bg-purple-50/60 px-3 py-3 text-sm text-gray-700 sm:px-4">
                            <div><dt className="font-semibold">Tema</dt><dd>{entry.tema || 'Sem tema registrado.'}</dd></div>
                            {entry.titular && <div><dt className="font-semibold">{entry.parte === 'Ajudante' ? 'Presidente' : 'Titular'}</dt><dd>{entry.titular}</dd></div>}
                            {entry.ajudante && <div><dt className="font-semibold">Ajudante</dt><dd>{entry.ajudante}</dd></div>}
                            {entry.leitor && <div><dt className="font-semibold">Leitor</dt><dd>{entry.leitor}</dd></div>}
                        </dl>
                    </details>
                </li>
            ))}
        </ul>
    );
}

function HistoryPane({ items, partEntries }) {
    const [selected, setSelected] = useState(null);
    const [query, setQuery] = useState('');
    const byPart = Boolean(partEntries);
    if (!selected) return <HistoryChoices items={items} onSelect={setSelected}
        label={byPart ? 'Buscar parte' : 'Buscar publicador'} query={query} onSearch={setQuery} />;
    return (
        <div className="space-y-3">
            <Button type="button" variant="outline" size="sm" onClick={() => setSelected(null)}>
                <ArrowLeft size={16} aria-hidden="true" />{byPart ? 'Todas as partes' : 'Todos os publicadores'}
            </Button>
            <div>
                <h3 className="break-words text-base font-semibold text-gray-900">{selected.nome}</h3>
                {selected.detalhe && <p className="text-sm text-gray-600">{selected.detalhe}</p>}
                {byPart && <p className="text-sm text-gray-600">Últimos três meses</p>}
            </div>
            {byPart ? <HistoryEntries entries={partEntries.filter(entry => entry.parte === selected.id)} showPublisher />
                : <HistoryRequest key={selected.id} url={`${endpoint}?publicador=${selected.id}`}>
                    {({ designacoes }) => <HistoryEntries entries={designacoes} />}
                </HistoryRequest>}
        </div>
    );
}

export function LifeMinistryHistory() {
    return (
        <Dialog>
            <DialogTrigger asChild>
                <button type="button" className={`${designationActionClass} border border-purple-200 bg-purple-50 text-purple-700 hover:bg-purple-100`}>
                    <History size={16} aria-hidden="true" /> Histórico de designações
                </button>
            </DialogTrigger>
            <DialogContent className="flex max-h-[85dvh] w-[calc(100%-1rem)] max-w-2xl flex-col gap-3 rounded-xl bg-white p-4 text-gray-900 sm:p-6">
                <DialogHeader className="shrink-0 pr-8 text-left">
                    <DialogTitle>Histórico de Vida e Ministério</DialogTitle>
                    <DialogDescription>Consulte as designações salvas por publicador ou por parte.</DialogDescription>
                </DialogHeader>
                <HistoryRequest url={endpoint}>{({ publicadores, partes, designacoes }) => {
                    const counts = new Map();
                    for (const person of publicadores) {
                        const key = normalizePartTitle(person.nome);
                        counts.set(key, (counts.get(key) || 0) + 1);
                    }
                    const people = publicadores.map(({ id, nome, nome_completo }) => ({
                        id, nome, detalhe: counts.get(normalizePartTitle(nome)) > 1 ? nome_completo : '',
                    })).sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.detalhe.localeCompare(b.detalhe, 'pt-BR'));

                    return (
                        <Tabs defaultValue="publicador" className="flex min-h-0 flex-col gap-2">
                            <TabsList role="tablist" aria-label="Consultar histórico por" className="grid shrink-0 grid-cols-2">
                                <TabsTrigger id="historico-publicador" aria-controls="historico-publicador-painel" value="publicador">Publicador</TabsTrigger>
                                <TabsTrigger id="historico-partes" aria-controls="historico-partes-painel" value="partes">Partes</TabsTrigger>
                            </TabsList>
                            <TabsContent id="historico-publicador-painel" aria-labelledby="historico-publicador" value="publicador" className="min-h-0 overflow-y-auto px-1 pb-1">
                                <HistoryPane items={people} />
                            </TabsContent>
                            <TabsContent id="historico-partes-painel" aria-labelledby="historico-partes" value="partes" className="min-h-0 overflow-y-auto px-1 pb-1">
                                <HistoryPane items={partes} partEntries={designacoes} />
                            </TabsContent>
                        </Tabs>
                    );
                }}</HistoryRequest>
            </DialogContent>
        </Dialog>
    );
}
