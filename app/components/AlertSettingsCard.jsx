'use client';

import { StatusToast } from '@/app/components/ui/status-toast';

import { useEffect, useState } from 'react';
import { Bell, Save, Loader2, Mail } from 'lucide-react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/app/components/ui/card';
import { Button } from '@/app/components/ui/button';
import { usePermissions } from '@/app/components/PermissionsContext';
import { isAllowed } from '@/app/lib/access-control';

export function AlertSettingsCard() {
    const { permissions, isLoading } = usePermissions();
    const canEdit = !isLoading && isAllowed(permissions, 'configuracoes_editar', 'actions');
    const canEmail = canEdit && isAllowed(permissions, 'designacoes_email', 'actions');
    const [data, setData] = useState(null);
    const [saving, setSaving] = useState(false);
    const [message, setMessage] = useState('');
    const [error, setError] = useState('');
    useEffect(() => {
        const controller = new AbortController();
        fetch('/api/admin/alertas/configuracoes', { cache: 'no-store', signal: controller.signal }).then(async response => {
            const result = await response.json();
            if (!response.ok) throw new Error(result.message);
            setData(result);
        }).catch(e => { if (e.name !== 'AbortError') setError(e.message); });
        return () => controller.abort();
    }, []);
    const change = (key, value) => { setData(previous => ({ ...previous, settings: { ...previous.settings, [key]: value } })); setMessage(''); };

    async function save(event) {
        event.preventDefault(); setSaving(true); setError(''); setMessage('');
        try {
            const response = await fetch('/api/admin/alertas/configuracoes', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data.settings) });
            const result = await response.json();
            if (!response.ok) throw new Error(result.message);
            setData(result); setMessage('Alertas salvos.'); window.dispatchEvent(new Event('alertas-atualizados'));
        } catch (e) { setError(e.message); }
        finally { setSaving(false); }
    }
    const checkbox = (key, label, disabled = !canEdit) => <label className="flex items-start gap-2 text-sm text-gray-800"><input type="checkbox" className="accent-purple-600 mt-0.5 h-4 w-4 shrink-0" checked={data.settings[key]} disabled={disabled || saving} onChange={e => change(key, e.target.checked)} /><span className="min-w-0">{label}</span></label>;
    const number = (key, label, max = 30, disabled = !canEdit) => <label className="flex justify-between items-center gap-3 text-sm text-gray-600"><span className="min-w-0">{label}</span><input type="number" required min="1" max={max} className="border rounded-md px-2 py-2 w-20 shrink-0 text-gray-900" value={data.settings[key]} disabled={disabled || saving} onChange={e => change(key, e.target.value === '' ? '' : Number(e.target.value))} /></label>;

    return <Card id="alertas-gerais" className="min-w-0 border-gray-200 bg-white shadow-sm text-gray-900 scroll-mt-24">
        <CardHeader className="p-4 border-b border-gray-100 bg-gray-50/50"><CardTitle className="text-base font-bold leading-snug flex gap-2 items-center text-gray-900"><Bell className="w-5 h-5 shrink-0 text-purple-600" />Regras da congregação</CardTitle><CardDescription className="text-gray-600">Configure os alertas pessoais e os destinatários dos relatórios por e-mail.</CardDescription></CardHeader>
        <CardContent className="p-4">
            {error && <p role="alert" className="text-sm text-red-600 mb-3">{error}</p>}
            {!data ? !error && <p className="text-gray-500">Carregando configurações...</p> : <form onSubmit={save} className="space-y-5">
                <div className="grid lg:grid-cols-2 gap-6">
                    <div className="space-y-4">
                        <p className="font-medium text-gray-900">No sininho e no aparelho (push)</p>
                        <p className="text-sm text-gray-600">As mesmas regras valem para os dois. O envio diário ao aparelho depende da ativação das notificações personalizadas.</p>
                        {checkbox('assignmentsEnabled', 'Próximas designações de reuniões')}
                        {number('assignmentDays', 'Mostrar quantos dias antes?')}
                        {checkbox('cleaningEnabled', 'Limpeza do grupo ou como responsável')}
                        {number('cleaningDays', 'Antecedência da limpeza (dias)')}
                        {checkbox('reportsEnabled', 'Relatório do mês anterior pendente / atrasado')}
                        {number('reportDueDay', 'Dia limite para enviar o relatório', 28)}
                        <p className="text-xs text-gray-500">O alerta do relatório desaparece após o registro do envio. Designações aparecem até o dia previsto.</p>
                        <fieldset className="space-y-4 border-t pt-4">
                            <legend className="float-left w-full pt-4 font-medium">Serviço de campo</legend>
                            <div className="clear-both space-y-2">
                                {checkbox('fieldLeaderEnabled', 'Avisar o dirigente ao salvar ou alterar a saída')}
                                <p className="text-xs text-gray-500">O aviso mostra horário, local, territórios e mapas disponíveis até o dia da saída.</p>
                            </div>
                            {checkbox('fieldSaturdayEnabled', 'Avisar automaticamente os publicadores dos grupos sobre as saídas de sábado')}
                            {data.settings.fieldSaturdayEnabled && number('fieldSaturdayDays', 'Dias antes da saída de sábado', 7)}
                            <p className="text-xs text-gray-500">Cada grupo recebe apenas seus territórios. O envio manual pela agenda continua disponível.</p>
                            {checkbox('fieldResultsEnabled', 'Lembrar o dirigente e o responsável de informar o resultado')}
                            {data.settings.fieldResultsEnabled && number('fieldResultsInterval', 'Repetir a cada quantos dias sem resultado?')}
                            <div className="space-y-2 border-t pt-4">
                                <p className="text-sm font-medium">Pendências até a baixa do território</p>
                                {checkbox('fieldManagerEnabled', 'Responsável pelo serviço de campo')}
                                {checkbox('fieldAdminEnabled', 'Super admin')}
                            </div>
                            {(data.settings.fieldManagerEnabled || data.settings.fieldAdminEnabled) && number('fieldManagementInterval', 'Repetir o alerta de pendências a cada quantos dias?')}
                            <p className="text-xs text-gray-500">A gestão recebe um resumo a partir do dia seguinte, inclusive para trabalhos parciais. Use 1 para receber todos os dias. O envio diário está previsto para as 8h de Brasília.</p>
                        </fieldset>
                    </div>
                    <div className="space-y-4">
                        <p className="font-medium text-gray-900 flex items-center gap-2"><Mail className="w-4 h-4" />Lembretes automáticos por e-mail</p>
                        {checkbox('emailEnabled', 'Ativar envio automático para a congregação', !canEmail || !data.readiness.email || !data.readiness.cron)}
                        {number('emailDays', 'Enviar quantos dias antes?', 30, !canEmail)}
                        {checkbox('emailOnDay', 'Enviar também no dia da designação', !canEmail)}
                        {checkbox('emailCleaning', 'Incluir lembretes de limpeza', !canEmail)}
                        <p className="text-xs text-gray-500">Vida e Ministério, privilégios mecânicos e discursos públicos. Usa o e-mail cadastrado de cada pessoa, com suas designações daquele dia.</p>
                        <p className="text-xs text-gray-500">Rotina diária prevista para 10h (horário de Brasília), quando publicado na Vercel. A execução depende do agendador da hospedagem.</p>
                        {(!data.readiness.email || !data.readiness.cron) && <p className="text-sm text-amber-700 rounded-md bg-amber-50 p-3">O servidor ainda precisa ser configurado para habilitar os lembretes automáticos. {data.readiness.email ? '' : 'Envio de e-mail pendente. '}{data.readiness.cron ? '' : 'Agendador pendente.'}</p>}
                        <p className="text-xs text-gray-500">Envios confirmados: {data.delivery?.enviados || 0}. Falhas pendentes: {data.delivery?.falhas || 0}.</p>
                        {data.delivery?.ultimo_envio && <p className="text-xs text-gray-500">Último envio: {new Date(data.delivery.ultimo_envio).toLocaleString('pt-BR', { timeZone: 'America/Sao_Paulo' })}</p>}
                        <div className="border-t border-gray-200 pt-4 space-y-3">
                            <p className="font-medium text-gray-900">Ausentes na reunião do dia anterior</p>
                            {checkbox('absenceEmailEnabled', 'Enviar lista de ausentes no dia seguinte à reunião', !canEmail || !data.readiness.email || !data.readiness.cron)}
                            <p className="text-xs text-gray-500">Envio às 10h (Brasília), somente para as pessoas selecionadas abaixo. Esta regra é independente dos lembretes de designações.</p>
                            <fieldset disabled={!canEmail || saving} className="space-y-2">
                                <legend className="text-sm font-medium mb-2">Quem deve receber?</legend>
                                <div className="max-h-56 overflow-y-auto space-y-2 rounded-md border border-gray-200 p-3">
                                    {(data.recipients || []).map(person => <label key={person.id} className="flex items-start gap-2 text-sm text-gray-800">
                                        <input type="checkbox" className="accent-purple-600 mt-0.5 h-4 w-4 shrink-0" checked={(data.settings.absenceRecipientIds || []).includes(Number(person.id))}
                                            onChange={event => change('absenceRecipientIds', event.target.checked
                                                ? [...(data.settings.absenceRecipientIds || []), Number(person.id)]
                                                : data.settings.absenceRecipientIds.filter(id => id !== Number(person.id)))} />
                                        <span className="min-w-0 break-words">{person.nome_completo}<span className="block text-xs text-gray-500">{person.email}</span></span>
                                    </label>)}
                                    {!data.recipients?.length && <p className="text-xs text-gray-500">Nenhum destinatário disponível. É necessário e-mail válido cadastrado e permissão para configurar o envio.</p>}
                                </div>
                            </fieldset>
                            <p className="text-xs text-gray-500">Salve a assistência da reunião antes do envio. Presencial e Zoom contam como presença. Reuniões canceladas ou sem assistência salva não geram e-mail. A lista inclui os publicadores dos grupos ativos e os sem grupo.</p>
                        </div>
                    </div>
                </div>
                <div className="flex flex-col sm:flex-row sm:items-center gap-3">
                    <Button type="submit" className="h-10 w-full sm:w-auto bg-purple-600 hover:bg-purple-700 text-white" disabled={!canEdit || saving}>{saving ? <Loader2 className="w-4 h-4 mr-2 animate-spin" /> : <Save className="w-4 h-4 mr-2" />}Salvar alertas</Button>
                    <StatusToast message={message} type="success" onClose={() => setMessage('')} />
                </div>
            </form>}
        </CardContent>
    </Card>;
}
