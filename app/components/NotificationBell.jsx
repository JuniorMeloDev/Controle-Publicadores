'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { Bell, Bot, CheckCheck, Calendar, ClipboardList, MapPin, Megaphone, SprayCan, RefreshCw, Trash2 } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogTrigger, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/app/components/ui/dialog';
import { Tabs, TabsList, TabsTrigger } from '@/app/components/ui/tabs';
import { isAllowed } from '@/app/lib/access-control';
import { acaoParaSubstituirRecusa, podeConsultar } from '@/app/lib/assistente/politica';
import { requestNotifications } from '@/app/lib/notification-client';
import { notificationFromHash } from '@/app/lib/push-client';
import { DevicePushControl } from '@/app/components/DevicePushControl';

const refreshEvents = ['focus', 'designacoes-atualizadas', 'alertas-atualizados', 'mural:changed'];
const noticeIcons = { campo: MapPin, limpeza: SprayCan, relatorio: ClipboardList, mural: Megaphone };
const noticeLinks = { relatorio: 'Enviar relatório', mural: 'Abrir anúncio' };
const tabs = [{ value: 'unread', label: 'Não lidas' }, { value: 'read', label: 'Lidas' }];
const actionLink = 'inline-flex min-h-9 items-center rounded px-1 text-xs font-medium text-purple-700 hover:underline focus-visible:outline-2 focus-visible:outline-purple-600';

function NotificationItem({ notice, permissions, disabled, onOpen, onRead, onRemove }) {
    const Icon = noticeIcons[notice.category] || Calendar;
    const canOpen = notice.href && (notice.href.startsWith('/admin/meus-territorios?') || noticeLinks[notice.category] || isAllowed(permissions, 'designacoes', 'pages'));
    const substituicao = acaoParaSubstituirRecusa(notice.origemRecusa);
    const canSuggest = substituicao && podeConsultar(permissions, substituicao);
    return <li className={`grid grid-cols-[2.25rem_minmax(0,1fr)] items-start gap-3 rounded-lg border p-3 sm:p-4 ${notice.read ? 'border-gray-200 bg-white' : notice.overdue ? 'border-rose-200 bg-red-50' : 'border-purple-100 bg-purple-50'}`}>
        <span className={`grid size-9 place-items-center rounded-lg ${notice.overdue ? 'bg-red-100 text-red-600' : 'bg-purple-100 text-purple-700'}`}>
            <Icon className="size-4" aria-hidden="true" />
        </span>
        <div className="min-w-0">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5">
                <h3 className="min-w-0 break-words text-sm font-semibold">{notice.title}</h3>
                <time dateTime={notice.date} className="shrink-0 text-xs tabular-nums text-gray-500">{notice.date.split('-').reverse().join('/')}</time>
            </div>
            {notice.detail && <p className="mt-1 break-words text-sm leading-snug text-gray-600">{notice.detail}</p>}
            <div className="mt-2 flex flex-wrap items-center justify-between gap-x-2">
                <div className="flex flex-wrap items-center gap-x-2">
                    {canSuggest && <Button asChild variant="outline" size="sm" className="min-h-9 border-purple-200 bg-white px-2 text-purple-700 hover:bg-purple-50">
                        <Link href={`/admin/assistente?substituir=${encodeURIComponent(notice.id)}`} prefetch={false} onClick={onOpen}>
                            <Bot aria-hidden="true" /> Substituir usando Assistente
                        </Link>
                    </Button>}
                    {notice.links?.map(link => <a key={link.label} href={link.href} target="_blank" rel="noopener noreferrer" className={actionLink}>{link.label}</a>)}
                    {canOpen && (notice.category === 'mural'
                        ? <a className={actionLink} href={notice.href} onClick={onOpen}>Abrir anúncio</a>
                        : <Link className={actionLink} href={notice.href} onClick={onOpen}>{notice.href.startsWith('/admin/meus-territorios?') ? 'Informar resultado' : notice.category === 'campo' ? 'Ver pendências' : noticeLinks[notice.category] || 'Ver programação'}</Link>)}
                    {!notice.read && <Button type="button" variant="ghost" size="sm" className="min-h-9 px-2 text-gray-600 hover:bg-gray-100" disabled={disabled} onClick={onRead}>Marcar como lida</Button>}
                </div>
                <Button type="button" variant="ghost" size="sm" className="ml-auto min-h-9 px-2 text-red-600 hover:bg-red-50 hover:text-red-700" disabled={disabled} aria-label={`Excluir notificação: ${notice.title}`} onClick={onRemove}>
                    <Trash2 aria-hidden="true" /> Excluir
                </Button>
            </div>
        </div>
    </li>;
}

export function NotificationBell({ userId, permissions }) {
    const [open, setOpen] = useState(false);
    const [targetId, setTargetId] = useState(null);
    const [data, setData] = useState({ notifications: [], unread: 0 });
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState('');
    const [tab, setTab] = useState('unread');
    const [updating, setUpdating] = useState(false);
    const [sessionExpired, setSessionExpired] = useState(false);
    const requestVersion = useRef(0);
    const updatingRef = useRef(false);
    const tabList = useRef(null);
    const tabsId = useId();
    const noticeList = useRef(null);
    const handleError = useCallback(e => {
        if (e.status === 401) {
            setSessionExpired(true);
            setData({ notifications: [], unread: 0 });
        }
        setError(e.message || 'Falha ao carregar notificações.');
    }, []);
    const load = useCallback(async (signal) => {
        if (!userId || updatingRef.current) return;
        const version = ++requestVersion.current;
        try {
            const result = await requestNotifications({ signal });
            if (version !== requestVersion.current || signal?.aborted) return;
            setData(result); setError(''); setSessionExpired(false);
        } catch (e) { if (e.name !== 'AbortError' && version === requestVersion.current) handleError(e); }
        finally { if (!signal?.aborted && version === requestVersion.current) setLoading(false); }
    }, [userId, handleError]);

    useEffect(() => {
        const controller = new AbortController();
        const refresh = () => load(controller.signal);
        const openNotice = () => {
            const id = notificationFromHash(window.location.hash);
            if (!id || !userId) return false;
            setTargetId(id);
            setOpen(true);
            setLoading(true);
            refresh();
            return true;
        };
        if (!openNotice()) refresh();
        const timer = setInterval(refresh, 60000);
        for (const event of refreshEvents) window.addEventListener(event, refresh);
        window.addEventListener('hashchange', openNotice);
        return () => {
            controller.abort(); clearInterval(timer);
            for (const event of refreshEvents) window.removeEventListener(event, refresh);
            window.removeEventListener('hashchange', openNotice);
        };
    }, [load, userId]);

    function clearNotice() {
        setTargetId(null);
        if (notificationFromHash(window.location.hash)) {
            window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
        }
    }

    async function updateNotices(ids, remove = false) {
        if (updatingRef.current || sessionExpired || !ids.length) return;
        const focused = document.activeElement;
        const focusInList = noticeList.current?.contains(focused);
        updatingRef.current = true;
        ++requestVersion.current;
        setUpdating(true);
        try {
            const result = await requestNotifications({ ids, remove });
            setData(result); setError('');
            if (remove && targetId && ids.includes(targetId)) clearNotice();
            if (focusInList && (document.activeElement === focused || document.activeElement === document.body)) {
                tabList.current?.querySelector('[aria-selected="true"]')?.focus();
            }
        } catch (e) { handleError(e); }
        finally { updatingRef.current = false; setUpdating(false); setLoading(false); }
    }

    function navigateTabs(event) {
        const next = { ArrowLeft: tab === 'read' ? 'unread' : 'read', ArrowRight: tab === 'read' ? 'unread' : 'read', Home: 'unread', End: 'read' }[event.key];
        if (!next) return;
        event.preventDefault();
        setTab(next);
        tabList.current?.querySelector(`[data-tab="${next}"]`)?.focus();
    }

    const unread = data.notifications.filter(n => !n.read);
    const read = data.notifications.filter(n => n.read);
    const visibleNotices = targetId ? data.notifications.filter(n => n.id === targetId) : tab === 'read' ? read : unread;
    const emptyMessage = targetId ? 'Este aviso não está disponível para a conta atual.'
        : tab === 'read' ? 'Nenhuma notificação lida.' : 'Você está em dia. Nenhuma notificação não lida.';
    const list = loading ? <p role="status" className="px-4 py-10 text-center text-sm text-gray-500">Carregando notificações...</p>
        : visibleNotices.length ? <ul ref={noticeList} className="space-y-2" aria-label="Notificações">
            {visibleNotices.map(notice => <NotificationItem key={notice.id} notice={notice} permissions={permissions} disabled={updating || sessionExpired}
                onOpen={() => setOpen(false)} onRead={() => updateNotices([notice.id])} onRemove={() => updateNotices([notice.id], true)} />)}
        </ul> : !error && <p className="rounded-lg border border-dashed border-gray-200 px-4 py-10 text-center text-sm text-gray-500">{emptyMessage}</p>;

    return <Dialog open={open} onOpenChange={value => { setOpen(value); if (value) load(); else clearNotice(); }}>
        <DialogTrigger asChild>
            <Button variant="ghost" size="icon" className="relative" disabled={!userId} aria-label={`Notificações${data.unread ? `: ${data.unread} não lidas` : ''}`}>
                <Bell className="w-5 h-5 text-gray-500" />
                {data.unread > 0 && <span className="absolute -top-0.5 -right-1 rounded-full bg-red-500 px-1.5 text-[10px] leading-4 text-white">{data.unread > 99 ? '99+' : data.unread}</span>}
            </Button>
        </DialogTrigger>
        <DialogContent className="flex max-h-[calc(100dvh-1.5rem)] w-[calc(100%-1.5rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-xl border-gray-200 bg-white p-0 text-gray-900">
            <DialogHeader className="shrink-0 px-4 pb-4 pt-5 text-left sm:px-6 sm:pt-6">
                <DialogTitle className="flex items-center gap-2 pr-7"><Bell className="size-5 shrink-0 text-purple-600" aria-hidden="true" /> Suas notificações</DialogTitle>
                <DialogDescription className="pr-5 text-gray-600">Anúncios do mural, designações, serviço de campo, limpeza e relatório mensal.</DialogDescription>
            </DialogHeader>
            <Tabs value={tab} onValueChange={setTab} className="flex min-h-0 flex-1 flex-col">
                <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-y border-gray-200 px-4 py-2.5 sm:px-6">
                    {targetId ? <Button type="button" variant="ghost" size="sm" className="min-h-9" onClick={clearNotice}>Ver todas as notificações</Button>
                        : <TabsList ref={tabList} role="tablist" aria-label="Estado das notificações" onKeyDown={navigateTabs} className="justify-start gap-1">
                            {tabs.map(({ value, label }) => <TabsTrigger key={value} value={value} data-tab={value} id={`${tabsId}-tab-${value}`}
                                aria-controls={`${tabsId}-panel-${value}`} tabIndex={tab === value ? 0 : -1} className="gap-1.5 px-2.5">
                                {label} <span className="rounded-full px-1.5 text-xs tabular-nums">{value === 'read' ? read.length : unread.length}</span>
                            </TabsTrigger>)}
                        </TabsList>}
                    <div className="ml-auto flex items-center gap-1.5">
                        {!targetId && tab === 'unread' && <Button type="button" variant="outline" size="sm" className="min-h-9 border-gray-200 bg-white hover:bg-gray-50" disabled={!unread.length || updating || sessionExpired} onClick={() => updateNotices(unread.map(n => n.id))}>
                            <CheckCheck aria-hidden="true" /> Marcar todas como lidas
                        </Button>}
                        <Button type="button" variant="ghost" size="icon" className="hover:bg-gray-100" disabled={loading || updating || sessionExpired} onClick={() => load()} aria-label="Atualizar notificações" title="Atualizar notificações"><RefreshCw aria-hidden="true" /></Button>
                    </div>
                </div>
                {error && <p role="alert" className="px-4 pt-3 text-sm text-red-600 sm:px-6">{error}</p>}
                {sessionExpired && <Link href={targetId ? `/#aviso-pessoal=${encodeURIComponent(targetId)}` : '/'} onClick={() => setOpen(false)} className="mx-4 mt-3 inline-flex min-h-10 items-center justify-center rounded-lg bg-purple-600 px-4 text-sm font-medium text-white hover:bg-purple-700 sm:mx-6">Entrar novamente</Link>}
                <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 py-3 sm:px-6 sm:py-4">
                    {targetId ? list : tabs.map(({ value }) => <div key={value} role="tabpanel" id={`${tabsId}-panel-${value}`}
                        aria-labelledby={`${tabsId}-tab-${value}`} tabIndex={0} hidden={tab !== value} className="rounded-lg focus-visible:outline-2 focus-visible:outline-purple-600">
                        {tab === value && list}
                    </div>)}
                </div>
            </Tabs>
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 border-t border-gray-200 px-4 py-3 sm:px-6">
                {!sessionExpired && userId && <DevicePushControl userId={userId} combined />}
                <Link className={actionLink} href={isAllowed(permissions, 'configuracoes', 'pages') ? '/admin/configuracoes#alertas' : '/admin/configuracoes/preferencias'} onClick={event => {
                    if (window.location.pathname === '/admin/configuracoes' && isAllowed(permissions, 'configuracoes', 'pages')) {
                        event.preventDefault();
                        window.location.hash = 'alertas';
                    }
                    setOpen(false);
                }}>Configurar meus alertas</Link>
            </div>
        </DialogContent>
    </Dialog>;
}
