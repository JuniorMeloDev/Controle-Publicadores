'use client';

import { formatDateBR, formatDateForFile } from '@/app/lib/date-format';
import { DashboardLayout } from '@/app/components/DashboardLayout';
import { AlertSettingsCard } from '@/app/components/AlertSettingsCard';
import { RefusalResponsiblesCard } from '@/app/components/RefusalResponsiblesCard';
import { GeneralPushSettingsCard } from '@/app/components/GeneralPushSettingsCard';
import { PersonalAlertSettingsCard, PersonalPushSettingsCard } from '@/app/components/PersonalAlertSettingsCard';
import { SettingsTabs, SettingsPanel } from '@/app/components/SettingsTabs';
import MuseSettingsCard from '@/app/components/MuseSettingsCard';
import { SettingsEventsList } from '@/app/components/SettingsEventsList';
import GroupLeadershipDialog from '@/app/components/GroupLeadershipDialog';
import { useState, useEffect } from 'react';
import { usePermissions } from '@/app/components/PermissionsContext';
import { isAllowed } from '@/app/lib/access-control';
import { importCreatedPrograms } from '@/app/lib/import-programs-client';
import { ConfirmationDialog } from '@/app/components/ui/confirmation-dialog';
import { Button } from "@/app/components/ui/button";
import { Input } from "@/app/components/ui/input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/app/components/ui/card";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/app/components/ui/select";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from "@/app/components/ui/dialog";
import { Label } from "@/app/components/ui/label";
import { StatusToast } from "@/app/components/ui/status-toast";
import { Trash2, Calendar, Save, Plus, Loader2, Sparkles, CheckCircle2, AlertTriangle, Edit2, Users, Eye, EyeOff, Database, DownloadCloud, ShieldCheck } from 'lucide-react';

const settingsActionClass = 'h-10 w-full sm:w-auto inline-flex shrink-0 items-center justify-center gap-2 rounded-md px-4 text-sm font-medium whitespace-nowrap disabled:opacity-50';

const WEEKDAYS = [
    { value: 'Segunda-feira', label: 'Segunda-feira' },
    { value: 'Terça-feira', label: 'Terça-feira' },
    { value: 'Quarta-feira', label: 'Quarta-feira' },
    { value: 'Quinta-feira', label: 'Quinta-feira' },
    { value: 'Sexta-feira', label: 'Sexta-feira' },
    { value: 'Sábado', label: 'Sábado' },
    { value: 'Domingo', label: 'Domingo' },
];

const EVENT_TYPES = [
    { value: 'Assembleia', label: 'Assembleia' },
    { value: 'Congresso', label: 'Congresso' },
    { value: 'Visita do Superintendente', label: 'Visita do Superintendente' },
    { value: 'Feriado', label: 'Feriado' },
    { value: 'Celebração', label: 'Celebração' },
    { value: 'Outro', label: 'Outro' },
];

export default function ConfiguracoesPage() {
    return (
        <DashboardLayout contentClassName="[scrollbar-gutter:stable]">
            <ConfiguracoesContent />
        </DashboardLayout>
    );
}

function ConfiguracoesContent() {
    const { permissions, user, isLoading: isPermsLoading } = usePermissions();
    // Só nega acesso quando as permissões foram carregadas E explicitamente não concedem o direito.
    // Se ainda está carregando (null) ou não há restrição registrada, libera (o backend valida de verdade).
    const canEditConfig = isPermsLoading || !permissions || isAllowed(permissions, 'configuracoes_editar', 'actions');
    const [year, setYear] = useState(new Date().getFullYear());
    const [loading, setLoading] = useState(true);
    const [saving, setSaving] = useState(false);
    const [pessoasEspeciais, setPessoasEspeciais] = useState({ superintendente: '', esposa: '' });
    const [savingSpecial, setSavingSpecial] = useState(false);
    const [toast, setToast] = useState({ message: '', type: '' });

    // Meeting Days State
    const [midweekDay, setMidweekDay] = useState('');
    const [weekendDay, setWeekendDay] = useState('');

    // Events State
    const [events, setEvents] = useState([]);
    const [pendingDelete, setPendingDelete] = useState(null);
    const [newEvent, setNewEvent] = useState({ date: '', name: '', type: 'Outro' });

    // Groups State
    const [grupos, setGrupos] = useState([]);
    const [groupsLoading, setGroupsLoading] = useState(false);
    const [groupModalOpen, setGroupModalOpen] = useState(false);
    const [groupModalMode, setGroupModalMode] = useState('create'); // 'create' ou 'rename'
    const [selectedGroup, setSelectedGroup] = useState(null);
    const [groupInputValue, setGroupInputValue] = useState('');
    const [groupActionLoading, setGroupActionLoading] = useState(false);

    // Generation State
    const [genOpen, setGenOpen] = useState(false);
    const [genStep, setGenStep] = useState(1); // 1 = Select, 2 = Preview
    const [genPeriod, setGenPeriod] = useState('mensal');
    const [genMonth, setGenMonth] = useState(String(new Date().getMonth() + 1));
    const [genCustomDate, setGenCustomDate] = useState('');
    const [genCustomType, setGenCustomType] = useState('Meio de Semana');
    const [genLoading, setGenLoading] = useState(false);
    const [genImportPrograms, setGenImportPrograms] = useState(true);
    const [genImportProgress, setGenImportProgress] = useState('');
    const [previewData, setPreviewData] = useState({ meetings: [], warnings: [] });

    // Result Modal State
    const [resultOpen, setResultOpen] = useState(false);
    const [resultData, setResultData] = useState({ success: true, message: '', details: [] });

    // Backup State
    const [isExportingBackup, setIsExportingBackup] = useState(false);

    const handleExportBackup = async () => {
        setIsExportingBackup(true);
        try {
            const res = await fetch('/api/admin/backup');
            if (!res.ok) {
                const err = await res.json().catch(() => ({}));
                throw new Error(err.message || 'Erro ao gerar backup');
            }

            const blob = await res.blob();
            const url = window.URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.style.display = 'none';
            a.href = url;
            const dataStr = formatDateForFile();
            a.download = `backup_congregacao_${dataStr}.json`;
            document.body.appendChild(a);
            a.click();
            window.URL.revokeObjectURL(url);
            document.body.removeChild(a);

            setToast({ message: 'Backup completo exportado com sucesso!', type: 'success' });
        } catch (err) {
            console.error(err);
            setToast({ message: err.message || 'Erro ao baixar backup.', type: 'error' });
        } finally {
            setIsExportingBackup(false);
        }
    };

    useEffect(() => {
        fetchData();
        fetchGrupos();
    }, [year]);

    const fetchData = async () => {
        setLoading(true);
        try {
            const res = await fetch(`/api/admin/configuracoes?year=${year}`);
            if (res.ok) {
                const data = await res.json();
                setMidweekDay(data.config.dia_meio_semana || '');
                setWeekendDay(data.config.dia_fim_semana || '');
                setEvents(data.events || []);
                setPessoasEspeciais({ superintendente: '', esposa: '', ...Object.fromEntries((data.pessoas_especiais || []).map(p => [p.papel, p.nome_completo])) });
            }
        } catch (error) {
            console.error(error);
        } finally {
            setLoading(false);
        }
    };

    const saveSpecialParticipants = async () => {
        setSavingSpecial(true);
        try {
            const response = await fetch('/api/admin/configuracoes', {
                method: 'POST', headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ action: 'save_special_participants', ...pessoasEspeciais })
            });
            const result = await response.json();
            if (!response.ok) throw new Error(result.message || 'Erro ao salvar pessoas especiais.');
            setToast({ message: result.message, type: 'success' });
        } catch (error) {
            setToast({ message: error.message, type: 'error' });
        } finally { setSavingSpecial(false); }
    };

    const fetchGrupos = async () => {
        setGroupsLoading(true);
        try {
            const res = await fetch('/api/admin/grupos');
            if (res.ok) {
                const data = await res.json();
                setGrupos(data);
            }
        } catch (error) {
            console.error('Erro ao buscar grupos:', error);
        } finally {
            setGroupsLoading(false);
        }
    };

    const handleSaveWeekdays = async () => {
        if (!canEditConfig) {
            setToast({ message: 'Você não tem permissão para editar configurações.', type: 'error' });
            return;
        }
        setSaving(true);
        try {
            await fetch('/api/admin/configuracoes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'save_weekdays',
                    ano: year,
                    dia_meio_semana: midweekDay,
                    dia_fim_semana: weekendDay
                })
            });
            setToast({ message: 'Dias de reunião salvos com sucesso!', type: 'success' });
            setTimeout(() => setToast({ message: '', type: '' }), 3000);
        } catch (error) {
            console.error(error);
            setToast({ message: 'Erro ao salvar dias de reunião.', type: 'error' });
        } finally {
            setSaving(false);
        }
    };

    // GROUP MANAGEMENT FUNCTIONS
    const handleCreateGroup = async () => {
        if (!groupInputValue.trim()) {
            setToast({ message: 'O nome do grupo é obrigatório.', type: 'error' });
            return;
        }

        if (!canEditConfig) {
            setToast({ message: 'Você não tem permissão para editar configurações.', type: 'error' });
            return;
        }

        setGroupActionLoading(true);
        try {
            const res = await fetch('/api/admin/grupos', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'create',
                    nome_grupo: groupInputValue
                })
            });

            if (res.ok) {
                const data = await res.json();
                setGrupos([...grupos, data.grupo]);
                setToast({ message: 'Grupo criado com sucesso!', type: 'success' });
                setGroupModalOpen(false);
                setGroupInputValue('');
            } else {
                const err = await res.json();
                setToast({ message: err.message || 'Erro ao criar grupo.', type: 'error' });
            }
        } catch (error) {
            console.error(error);
            setToast({ message: 'Erro de conexão.', type: 'error' });
        } finally {
            setGroupActionLoading(false);
        }
    };

    const handleRenameGroup = async () => {
        if (!groupInputValue.trim()) {
            setToast({ message: 'O novo nome do grupo é obrigatório.', type: 'error' });
            return;
        }

        if (!canEditConfig) {
            setToast({ message: 'Você não tem permissão para editar configurações.', type: 'error' });
            return;
        }

        setGroupActionLoading(true);
        try {
            const res = await fetch('/api/admin/grupos', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'rename',
                    grupo_id: selectedGroup.id,
                    novo_nome: groupInputValue
                })
            });

            if (res.ok) {
                const data = await res.json();
                setGrupos(grupos.map(g => g.id === selectedGroup.id ? { ...g, ...data.grupo } : g));
                setToast({ message: 'Grupo renomeado com sucesso!', type: 'success' });
                setGroupModalOpen(false);
                setGroupInputValue('');
                setSelectedGroup(null);
            } else {
                const err = await res.json();
                setToast({ message: err.message || 'Erro ao renomear grupo.', type: 'error' });
            }
        } catch (error) {
            console.error(error);
            setToast({ message: 'Erro de conexão.', type: 'error' });
        } finally {
            setGroupActionLoading(false);
        }
    };

    const handleDeleteGroup = async (group) => {
        if (!canEditConfig) throw new Error('Você não tem permissão para editar configurações.');
        const res = await fetch('/api/admin/grupos', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete', grupo_id: group.id })
        });
        if (!res.ok) {
            const result = await res.json().catch(() => ({}));
            throw new Error(result.message || result.error || 'Erro ao excluir grupo.');
        }
        setGrupos(previous => previous.filter(g => g.id !== group.id));
        setToast({ message: 'Grupo excluído com sucesso!', type: 'success' });
    };

    const handleToggleGroupStatus = async (group) => {
        if (!canEditConfig) {
            setToast({ message: 'Você não tem permissão para editar configurações.', type: 'error' });
            return;
        }

        setGroupActionLoading(true);
        try {
            const res = await fetch('/api/admin/grupos', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'toggle',
                    grupo_id: group.id,
                    ativo: !group.ativo
                })
            });

            if (res.ok) {
                const data = await res.json();
                setGrupos(grupos.map(g => g.id === group.id ? { ...g, ...data.grupo } : g));
                setToast({ message: data.message, type: 'success' });
            } else {
                const err = await res.json();
                setToast({ message: err.message || 'Erro ao atualizar grupo.', type: 'error' });
            }
        } catch (error) {
            console.error(error);
            setToast({ message: 'Erro de conexão.', type: 'error' });
        } finally {
            setGroupActionLoading(false);
        }
    };

    const handleAddEvent = async () => {
        if (!newEvent.date || !newEvent.name) return;
        if (!canEditConfig) {
            setToast({ message: 'Você não tem permissão para editar configurações.', type: 'error' });
            return;
        }
        try {
            const res = await fetch('/api/admin/configuracoes', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'add_event',
                    data: newEvent.date,
                    nome: newEvent.name,
                    tipo: newEvent.type,
                    ano: parseInt(newEvent.date.split('-')[0])
                })
            });
            if (res.ok) {
                const addedEvent = await res.json();
                if (addedEvent.ano === year) {
                    setEvents([...events, addedEvent].sort((a, b) => new Date(a.data) - new Date(b.data)));
                }
                setNewEvent({ date: '', name: '', type: 'Outro' });
                setToast({ message: 'Evento adicionado com sucesso!', type: 'success' });
                setTimeout(() => setToast({ message: '', type: '' }), 3000);
            } else {
                setToast({ message: 'Erro ao adicionar evento.', type: 'error' });
            }
        } catch (error) {
            console.error(error);
            setToast({ message: 'Erro de conexão ao adicionar evento.', type: 'error' });
        }
    };


    const handleDeleteEvent = async (id) => {
        if (!canEditConfig) throw new Error('Você não tem permissão para editar configurações.');
        const res = await fetch('/api/admin/configuracoes', {
            method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'delete_event', id })
        });
        if (!res.ok) {
            const result = await res.json().catch(() => ({}));
            throw new Error(result.message || result.error || 'Erro ao excluir evento.');
        }
        setEvents(previous => previous.filter(event => event.id !== id));
        setToast({ message: 'Evento excluído com sucesso!', type: 'success' });
    };

    // GENERATION LOGIC
    const handleCreateCustom = async () => {
        if (!canEditConfig) {
            setToast({ message: 'Você não tem permissão para editar configurações.', type: 'error' });
            return;
        }
        if (!genCustomDate) {
            setToast({ message: 'Selecione uma data para a reunião.', type: 'error' });
            return;
        }

        setGenLoading(true);
        try {
            const res = await fetch('/api/admin/reunioes/gerar', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'create_custom',
                    data: genCustomDate,
                    tipo: genCustomType
                })
            });

            if (res.ok) {
                const data = await res.json();
                const imported = genImportPrograms ? await importCreatedPrograms(data.programMeetings, setGenImportProgress) : null;
                setGenOpen(false);
                setGenStep(1);
                setGenCustomDate('');
                setGenCustomType('Meio de Semana');
                setResultData({
                    success: true,
                    message: 'Reunião criada com sucesso!',
                    details: [`Reunião do tipo "${genCustomType}" criada para ${formatDateBR(genCustomDate)}.`, ...(imported ? [imported.message, ...imported.details] : [])]
                });
                setResultOpen(true);
            } else {
                const err = await res.json();
                setToast({ message: err.message || 'Erro ao criar reunião.', type: 'error' });
            }
        } catch (error) {
            console.error(error);
            setToast({ message: 'Erro de conexão.', type: 'error' });
        } finally {
            setGenLoading(false);
            setGenImportProgress('');
        }
    };

    const handlePreview = async () => {
        if (!canEditConfig) {
            setToast({ message: 'Você não tem permissão para editar configurações.', type: 'error' });
            return;
        }
        setGenLoading(true);
        try {
            const res = await fetch('/api/admin/reunioes/gerar', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'preview',
                    period: genPeriod,
                    year: year,
                    month: Number(genMonth)
                })
            });

            if (res.ok) {
                const data = await res.json();
                setPreviewData(data);
                setGenStep(2);
            } else {
                const err = await res.json();
                setToast({ message: err.message || 'Erro ao gerar prévia.', type: 'error' });
            }
        } catch (error) {
            console.error(error);
            setToast({ message: 'Erro de conexão.', type: 'error' });
        } finally {
            setGenLoading(false);
        }
    };

    const handleConfirmGeneration = async () => {
        if (!canEditConfig) {
            setToast({ message: 'Você não tem permissão para editar configurações.', type: 'error' });
            return;
        }
        setGenLoading(true);
        const toCreate = previewData.meetings.filter(m => !m.exists);

        if (toCreate.length === 0) {
            setGenLoading(false);
            setResultData({
                success: true,
                message: 'Nenhuma nova reunião para criar.',
                details: ['Todas as reuniões do período já existem.']
            });
            setGenOpen(false);
            setResultOpen(true);
            return;
        }

        try {
            const res = await fetch('/api/admin/reunioes/gerar', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                    action: 'create',
                    year: year,
                    options: { meetings_to_create: toCreate }
                })
            });

            const data = await res.json();

            if (res.ok) {
                const imported = genImportPrograms ? await importCreatedPrograms(data.programMeetings, setGenImportProgress) : null;
                setGenOpen(false);
                setGenStep(1);
                // Show success modal
                setResultData({
                    success: true,
                    message: data.message,
                    details: [`${data.created} reuniões criadas com sucesso.`, 'As datas já estão disponíveis nas quatro abas de designações.', ...(imported ? [imported.message, ...imported.details] : [])]
                });
                setResultOpen(true);
            } else {
                // Show error modal
                setResultData({
                    success: false,
                    message: 'Erro ao criar reuniões',
                    details: [data.message || 'Erro desconhecido.']
                });
                setGenOpen(false);
                setResultOpen(true);
            }
        } catch (error) {
            setResultData({
                success: false,
                message: 'Erro de conexão',
                details: [error.message]
            });
            setGenOpen(false);
            setResultOpen(true);
        } finally {
            setGenLoading(false);
            setGenImportProgress('');
        }
    };

    return (
        <>
            <div className="w-full min-w-0 p-2 sm:p-3 space-y-4 [&_input:not([type=checkbox])]:h-10 [&_button[role=combobox]]:h-10 [&_button[role=combobox]]:min-w-0 [&_button[role=combobox]]:w-full">
                {/* Page header */}
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 pb-2 border-b border-gray-100">
                    <div>
                        <h1 className="text-xl sm:text-2xl font-bold text-gray-900 tracking-tight">Configurações Gerais</h1>
                        <p className="text-sm text-gray-500 mt-0.5">Organize o calendário, os grupos, os alertas e os backups da congregação.</p>
                    </div>

                </div>

                {loading ? (
                    <div className="flex justify-center py-12">
                        <Loader2 className="w-8 h-8 animate-spin text-purple-600" />
                    </div>
                ) : (
                    <SettingsTabs integracoes={user?.isSuperAdmin}>
                        <SettingsPanel value="reunioes" className="grid grid-cols-1 gap-4">
                            <Card className="bg-white border-gray-200">
                                <CardHeader>
                                    <CardTitle>Pessoas especiais — visita do superintendente</CardTitle>
                                    <CardDescription>Cadastre os nomes para selecioná-los nas partes de Vida e Ministério. Eles não entram como publicadores. Este cadastro vale para todos os anos.</CardDescription>
                                </CardHeader>
                                <CardContent className="space-y-4">
                                    <div className="grid sm:grid-cols-2 gap-4">
                                        <div className="space-y-2"><Label htmlFor="special-overseer">Nome do superintendente</Label><Input id="special-overseer" maxLength={255} value={pessoasEspeciais.superintendente} disabled={!canEditConfig || loading || savingSpecial} onChange={e => setPessoasEspeciais(p => ({ ...p, superintendente: e.target.value }))} /></div>
                                        <div className="space-y-2"><Label htmlFor="special-wife">Nome da esposa</Label><Input id="special-wife" maxLength={255} value={pessoasEspeciais.esposa} disabled={!canEditConfig || loading || savingSpecial} onChange={e => setPessoasEspeciais(p => ({ ...p, esposa: e.target.value }))} /></div>
                                    </div>
                                    <Button onClick={saveSpecialParticipants} disabled={!canEditConfig || loading || savingSpecial}>{savingSpecial ? 'Salvando...' : 'Salvar pessoas especiais'}</Button>
                                </CardContent>
                            </Card>
                            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 bg-white p-4 shadow-sm">
                                <p className="text-sm text-gray-600">Calendário das reuniões e datas especiais do ano selecionado.</p>
                                <div className="flex w-full sm:w-auto items-center justify-between gap-3">
                                    <Label htmlFor="settings-year" className="text-sm font-medium text-gray-700 whitespace-nowrap">Ano de Referência:</Label>
                                    <Select value={String(year)} onValueChange={(v) => setYear(parseInt(v))}>
                                        <SelectTrigger id="settings-year" className="h-10 min-w-0 !w-28 shrink-0 bg-white border-gray-300 text-sm text-gray-700">
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            {[year - 1, year, year + 1, year + 2].map(y => (
                                                <SelectItem key={y} value={String(y)}>{y}</SelectItem>
                                            ))}
                                        </SelectContent>
                                    </Select>
                                </div>
                            </div>
                        {/* CARD 1: DIAS DE REUNIÃO */}
                        <Card className="min-w-0 border-gray-200 bg-white shadow-sm flex flex-col">
                            <CardHeader className="bg-gray-50/50 p-4 border-b border-gray-100">
                                <CardTitle className="flex items-center gap-2 text-base font-bold leading-snug text-gray-900">
                                    <Calendar className="w-5 h-5 text-blue-600" />
                                    Dias de Reunião ({year})
                                </CardTitle>
                                <CardDescription className="text-gray-600">
                                    Defina em quais dias da semana ocorrem as reuniões regulares.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="p-4 grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_auto] items-end gap-4">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                                    <div className="space-y-2">
                                        <Label className="text-gray-700">Reunião de Meio de Semana (Vida e Ministério)</Label>
                                        <Select value={midweekDay} onValueChange={setMidweekDay}>
                                            <SelectTrigger className="bg-white text-gray-900 border-gray-300">
                                                <SelectValue placeholder="Selecione o dia..." />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {WEEKDAYS.map(d => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                    </div>

                                    <div className="space-y-2">
                                        <Label className="text-gray-700">Reunião de Fim de Semana (Público e Sentinela)</Label>
                                        <Select value={weekendDay} onValueChange={setWeekendDay}>
                                            <SelectTrigger className="bg-white text-gray-900 border-gray-300">
                                                <SelectValue placeholder="Selecione o dia..." />
                                            </SelectTrigger>
                                            <SelectContent>
                                                {WEEKDAYS.map(d => <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>)}
                                            </SelectContent>
                                        </Select>
                                    </div>
                                </div>
                                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                    <Button onClick={handleSaveWeekdays} disabled={saving || !canEditConfig} className="h-10 w-full bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50">
                                        {saving ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : <Save className="w-4 h-4 mr-2" />}
                                        Salvar Dias
                                    </Button>

                                    {/* create meetings button */}
                                    <Dialog open={genOpen} onOpenChange={(open) => { 
                                        if (!open) {
                                            setGenStep(1);
                                            setGenPeriod('mensal');
                                            setGenCustomDate('');
                                            setGenCustomType('Meio de Semana');
                                        }
                                        setGenOpen(open); 
                                    }}>
                                        <DialogTrigger asChild>
                                            <Button variant="outline" disabled={!canEditConfig} className="h-10 w-full border-purple-200 text-purple-700 hover:bg-purple-50 disabled:opacity-50">
                                                <Sparkles className="w-4 h-4 mr-2" /> Gerar reuniões
                                            </Button>
                                        </DialogTrigger>
                                        <DialogContent className="w-[calc(100%_-_2rem)] max-w-2xl rounded-xl bg-white max-h-[85dvh] overflow-hidden flex flex-col text-gray-900 [&_button[role=combobox]]:h-10 [&_input:not([type=checkbox])]:h-10">
                                            <DialogHeader>
                                                <DialogTitle>Gerador Automático de Reuniões</DialogTitle>
                                                <DialogDescription>
                                                    O sistema criará as reuniões com base nos dias configurados e nos eventos especiais.
                                                </DialogDescription>
                                            </DialogHeader>

                                            <div className="flex-1 min-h-0 overflow-y-auto py-2 px-1">
                                                {genStep === 1 ? (
                                                    <div className="space-y-4">
                                                        <div className="space-y-2">
                                                            <Label className="text-gray-900 font-semibold">Tipo de Criação</Label>
                                                            <Select value={genPeriod} onValueChange={(value) => {
                                                                setGenPeriod(value);
                                                                if (value === 'avulso') {
                                                                    setGenStep(1);
                                                                }
                                                            }}>
                                                                <SelectTrigger className="w-full text-gray-900 border-gray-300">
                                                                    <SelectValue />
                                                                </SelectTrigger>
                                                                <SelectContent>
                                                                    <SelectItem value="mensal">Próximo Mês</SelectItem>
                                                                    <SelectItem value="mes_especifico">Mês Específico ({year})</SelectItem>
                                                                    <SelectItem value="trimestral">Próximo Trimestre</SelectItem>
                                                                    <SelectItem value="semestral">Próximo Semestre</SelectItem>
                                                                    <SelectItem value="anual">Até o final do ano ({year})</SelectItem>
                                                                    <SelectItem value="avulso">Dia Avulso (Específico)</SelectItem>
                                                                </SelectContent>
                                                            </Select>
                                                        </div>

                                                        {genPeriod === 'mes_especifico' && <div className="space-y-2">
                                                            <Label>Mês de {year}</Label>
                                                            <Select value={genMonth} onValueChange={setGenMonth}>
                                                                <SelectTrigger className="text-gray-900"><SelectValue /></SelectTrigger>
                                                                <SelectContent>{['Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho', 'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'].map((name, index) => <SelectItem key={name} value={String(index + 1)}>{name}</SelectItem>)}</SelectContent>
                                                            </Select>
                                                        </div>}
                                                        <p className="text-sm text-purple-700">As reuniões criadas aparecerão automaticamente em Vida e Ministério, Discursos Públicos, Privilégios Mecânicos e Limpeza.</p>
                                                        <label className="flex items-center gap-2 text-sm text-gray-900"><input type="checkbox" checked={genImportPrograms} disabled={genLoading} onChange={e => setGenImportPrograms(e.target.checked)} />Buscar automaticamente a programação de Vida e Ministério no jw.org</label>
                                                        {genPeriod === 'avulso' ? (
                                                            <div className="space-y-4 pt-4 border-t border-gray-200">
                                                                <div className="space-y-2">
                                                                    <Label className="text-gray-900 font-semibold">Data da Reunião</Label>
                                                                    <Input
                                                                        type="date"
                                                                        value={genCustomDate}
                                                                        onChange={(e) => setGenCustomDate(e.target.value)}
                                                                        className="bg-white text-gray-900 border-gray-300"
                                                                    />
                                                                </div>
                                                                <div className="space-y-2">
                                                                    <Label className="text-gray-900 font-semibold">Tipo de Reunião</Label>
                                                                    <Select value={genCustomType} onValueChange={setGenCustomType}>
                                                                        <SelectTrigger className="w-full text-gray-900 border-gray-300">
                                                                            <SelectValue />
                                                                        </SelectTrigger>
                                                                        <SelectContent>
                                                                            <SelectItem value="Meio de Semana">Meio de Semana (Vida e Ministério)</SelectItem>
                                                                            <SelectItem value="Fim de Semana">Fim de Semana (Público e Sentinela)</SelectItem>
                                                                        </SelectContent>
                                                                    </Select>
                                                                </div>
                                                                <div className="bg-blue-50 p-4 rounded-lg text-sm text-blue-700 space-y-2">
                                                                    <p className="font-semibold">ℹ️ Informação</p>
                                                                    <p>Crie uma reunião em uma data específica, sem restrições de período ou regras de conflito.</p>
                                                                </div>
                                                            </div>
                                                        ) : (
                                                            <div>
                                                            <div className="bg-blue-50 p-4 rounded-lg text-sm text-blue-700 space-y-2">
                                                                <p className="font-semibold flex items-center gap-2">
                                                                    <CheckCircle2 className="w-4 h-4" /> Regras Consideradas:
                                                                </p>
                                                                <ul className="list-disc list-inside space-y-1 ml-1 opacity-90 font-medium">
                                                                    <li>Assembleias/Congressos cancelam reuniões conflitantes.</li>
                                                                    <li>Visitas do Superintendente movem a reunião para Terça-feira.</li>
                                                                    <li>Celebrações cancelam a reunião do dia da semana ou fim de semana.</li>
                                                                    <li>Assembleias cancelam as reuniões daquela semana.</li>
                                                                </ul>
                                                            </div>
                                                        </div>
                                                        )}
                                                    </div>
                                                ) : (
                                                    <div className="space-y-6">
                                                        {/* Warnings */}
                                                        {previewData.warnings.length > 0 && (
                                                            <div className="bg-yellow-50 border border-yellow-200 rounded-lg p-4">
                                                                <h4 className="flex items-center gap-2 text-yellow-800 font-semibold mb-2">
                                                                    <AlertTriangle className="w-4 h-4" /> Avisos e Exceções
                                                                </h4>
                                                                <ul className="text-sm text-yellow-700 space-y-1">
                                                                    {previewData.warnings.map((w, i) => (
                                                                        <li key={i}>• {w}</li>
                                                                    ))}
                                                                </ul>
                                                            </div>
                                                        )}

                                                        {/* Table */}
                                                        <div>
                                                            <h4 className="font-semibold text-gray-900 mb-2">Reuniões a serem criadas ({previewData.meetings.filter(m => !m.exists).length})</h4>
                                                            <div className="border border-gray-200 rounded-md overflow-x-auto bg-white text-sm">
                                                                <table className="w-full text-left">
                                                                    <thead className="bg-gray-100 border-b border-gray-200">
                                                                        <tr>
                                                                            <th className="p-2 font-semibold text-gray-700">Data</th>
                                                                            <th className="p-2 font-semibold text-gray-700">Dia</th>
                                                                            <th className="p-2 font-semibold text-gray-700">Tipo</th>
                                                                            <th className="p-2 font-semibold text-gray-700">Status</th>
                                                                        </tr>
                                                                    </thead>
                                                                    <tbody className="divide-y divide-gray-100">
                                                                        {previewData.meetings.map((m, idx) => (
                                                                            <tr key={idx} className={m.exists ? 'bg-gray-50' : 'bg-white'}>
                                                                                <td className={`p-2 font-medium ${m.exists ? 'text-gray-500' : 'text-gray-900'}`}>{new Date(m.data).toLocaleDateString('pt-BR', { timeZone: 'UTC' })}</td>
                                                                                <td className="p-2 capitalize text-gray-600">{m.weekday}</td>
                                                                                <td className="p-2 text-gray-700">{m.tipo}</td>
                                                                                <td className="p-2 text-xs">
                                                                                    {m.exists ? (
                                                                                        <span className="text-gray-500 font-medium">Já existe</span>
                                                                                    ) : (
                                                                                        <span className="text-green-600 font-bold">Novo</span>
                                                                                    )}
                                                                                    {m.reason && m.reason !== 'Agenda Regular' && (
                                                                                        <span className="block text-[10px] text-blue-600 truncate max-w-[150px]">{m.reason}</span>
                                                                                    )}
                                                                                </td>
                                                                            </tr>
                                                                        ))}
                                                                    </tbody>
                                                                </table>
                                                            </div>
                                                        </div>
                                                    </div>
                                                )}
                                            </div>

                                            {genImportProgress && <p role="status" className="text-sm text-purple-700">{genImportProgress}</p>}
                                            <DialogFooter className="mt-0 border-t pt-4 shrink-0 [&_button]:h-10">
                                                {genStep === 1 ? (
                                                    <Button 
                                                        onClick={genPeriod === 'avulso' ? handleCreateCustom : handlePreview} 
                                                        disabled={genLoading || (genPeriod === 'avulso' && !genCustomDate)} 
                                                        className={`${settingsActionClass} bg-purple-600 hover:bg-purple-700 text-white`}
                                                    >
                                                        {genLoading ? <Loader2 className="animate-spin w-4 h-4 ml-2" /> : (genPeriod === 'avulso' ? 'Criar Reunião' : 'Gerar Prévia')}
                                                    </Button>
                                                ) : (
                                                    <div className="flex gap-2 w-full justify-end">
                                                        <Button variant="outline" disabled={genLoading} onClick={() => setGenStep(1)}>Voltar</Button>
                                                        <Button onClick={handleConfirmGeneration} disabled={genLoading || previewData.meetings.filter(m => !m.exists).length === 0} className="h-10 bg-purple-600 hover:bg-purple-700 text-white">
                                                            {genLoading ? <Loader2 className="animate-spin w-4 h-4" /> : 'Confirmar e Criar'}
                                                        </Button>
                                                    </div>
                                                )}
                                            </DialogFooter>
                                        </DialogContent>
                                    </Dialog>
                                </div>
                            </CardContent>
                        </Card>
                        {/* CARD 3: EVENTOS ESPECIAIS */}
                        <Card className="border-gray-200 bg-white shadow-sm min-w-0 h-fit">
                            <CardHeader className="bg-gray-50/50 p-4 border-b border-gray-100">
                                <CardTitle className="text-gray-900 text-base font-bold leading-snug flex items-center gap-2">
                                    <Calendar className="w-5 h-5 text-orange-600" />
                                    Eventos Especiais & Datas Importantes
                                </CardTitle>
                                <CardDescription className="text-gray-600">
                                    Adicione Assembleias, Congressos, Visitas e outras datas que alteram a rotina.
                                </CardDescription>
                            </CardHeader>
                            <CardContent className="p-4 space-y-4">

                                <div className="space-y-3">
                                    <Label className="font-semibold text-orange-900">Adicionar Novo Evento</Label>
                                    <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3 items-end">
                                        <div className="space-y-1">
                                            <span className="text-xs font-medium text-gray-700">Nome do Evento</span>
                                            <Input
                                                placeholder="Ex: Assembleia de Circuito"
                                                value={newEvent.name}
                                                onChange={e => setNewEvent({ ...newEvent, name: e.target.value })}
                                                className="bg-white text-gray-900 border-gray-300 placeholder:text-gray-400"
                                            />
                                        </div>
                                        <div className="space-y-1">
                                            <span className="text-xs font-medium text-gray-700">Tipo</span>
                                            <Select value={newEvent.type} onValueChange={v => setNewEvent({ ...newEvent, type: v })}>
                                                <SelectTrigger className="bg-white text-gray-900 border-gray-300">
                                                    <SelectValue />
                                                </SelectTrigger>
                                                <SelectContent>
                                                    {EVENT_TYPES.map(t => <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>)}
                                                </SelectContent>
                                            </Select>
                                        </div>
                                        <div className="space-y-1 sm:col-span-2 xl:col-span-1">
                                            <span className="text-xs font-medium text-gray-700">Data</span>
                                            <div className="flex flex-col sm:flex-row gap-2">
                                                <Input
                                                    type="date"
                                                    value={newEvent.date}
                                                    onChange={e => setNewEvent({ ...newEvent, date: e.target.value })}
                                                    className="min-w-0 w-full bg-white text-gray-900 border-gray-300 flex-1"
                                                />
                                                <Button onClick={handleAddEvent} disabled={!canEditConfig} className={`${settingsActionClass} bg-purple-600 hover:bg-purple-700 text-white`}>
                                                    <Plus className="w-4 h-4" />
                                                    Adicionar
                                                </Button>
                                            </div>
                                        </div>
                                    </div>
                                </div>

                                <SettingsEventsList events={events} year={year} canEdit={canEditConfig} onDelete={id => setPendingDelete({ kind: 'event', item: events.find(event => event.id === id) })} />
                            </CardContent>
                        </Card>
                        </SettingsPanel>
                        <SettingsPanel value="grupos">
                        {/* CARD 2: GRUPOS DE SERVIÇO */}
                        <Card className="min-w-0 border-gray-200 bg-white shadow-sm flex flex-col">
                            <CardHeader className="bg-gray-50/50 p-4 border-b border-gray-100 flex flex-wrap flex-row items-center justify-between gap-3 space-y-0">
                                <div className="min-w-0 flex-1 basis-64"><CardTitle className="flex items-center gap-2 text-base font-bold leading-snug text-gray-900">
                                    <Users className="w-5 h-5 text-green-600" />
                                    Grupos de Serviço de Campo
                                </CardTitle>
                                <CardDescription className="text-gray-600">
                                    Crie, renomeie ou exclua grupos de publicadores.
                                </CardDescription>
                             </div>
                                        <Dialog open={groupModalOpen} onOpenChange={setGroupModalOpen}>
                                            <DialogTrigger asChild>
                                                <Button 
                                                    onClick={() => {
                                                        setGroupModalMode('create');
                                                        setGroupInputValue('');
                                                        setSelectedGroup(null);
                                                    }}
                                                    disabled={!canEditConfig}
                                                    className={`${settingsActionClass} bg-purple-600 hover:bg-purple-700 text-white`}
                                                >
                                                    <Plus className="w-4 h-4 mr-2" />
                                                    Criar Novo Grupo
                                                </Button>
                                            </DialogTrigger>
                                            <DialogContent className="w-[calc(100%_-_2rem)] max-h-[85dvh] overflow-y-auto rounded-xl bg-white text-gray-900">
                                                <DialogHeader>
                                                    <DialogTitle>
                                                        {groupModalMode === 'create' ? 'Criar Novo Grupo' : 'Renomear Grupo'}
                                                    </DialogTitle>
                                                    <DialogDescription>Defina o nome usado para identificar este grupo.</DialogDescription>
                                                </DialogHeader>
                                                <div className="space-y-4">
                                                    <div>
                                                        <Label htmlFor="groupInput" className="text-gray-700">
                                                            {groupModalMode === 'create' ? 'Nome do Grupo' : 'Novo Nome'}
                                                        </Label>
                                                        <Input
                                                            id="groupInput"
                                                            placeholder={groupModalMode === 'create' ? 'Ex: Grupo 1' : 'Novo nome...'}
                                                            value={groupInputValue}
                                                            onChange={(e) => setGroupInputValue(e.target.value)}
                                                            className="mt-2 h-10 bg-white text-gray-900 border-gray-300"
                                                            onKeyDown={(e) => {
                                                                if (e.key === 'Enter') {
                                                                    groupModalMode === 'create' ? handleCreateGroup() : handleRenameGroup();
                                                                }
                                                            }}
                                                        />
                                                    </div>
                                                </div>
                                                <DialogFooter className="grid grid-cols-2 gap-2 sm:space-x-0 [&_button]:h-10 [&_button]:w-full">
                                                    <Button variant="outline" onClick={() => setGroupModalOpen(false)}>
                                                        Cancelar
                                                    </Button>
                                                    <Button 
                                                        onClick={groupModalMode === 'create' ? handleCreateGroup : handleRenameGroup}
                                                        disabled={groupActionLoading || !groupInputValue.trim()}
                                                        className="h-10 bg-purple-600 hover:bg-purple-700 text-white"
                                                    >
                                                        {groupActionLoading ? <Loader2 className="w-4 h-4 animate-spin mr-2" /> : null}
                                                        {groupModalMode === 'create' ? 'Criar' : 'Renomear'}
                                                    </Button>
                                                </DialogFooter>
                                            </DialogContent>
                                        </Dialog>
</CardHeader>
                            <CardContent className="p-4 space-y-4 flex-1">
                                {groupsLoading ? (
                                    <div className="flex justify-center py-8">
                                        <Loader2 className="w-6 h-6 animate-spin text-green-600" />
                                    </div>
                                ) : (
                                    <>


                                        <div className="space-y-2 md:space-y-0 md:divide-y md:divide-gray-100">
                                            {grupos.length === 0 ? (
                                                <p className="text-sm text-gray-400 italic text-center py-8">Nenhum grupo cadastrado.</p>
                                            ) : (
                                                grupos.map((grupo) => (
                                                    <div
                                                        key={grupo.id}
                                                        className={`flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-3 bg-white border border-gray-100 rounded-lg md:border-0 md:rounded-none hover:bg-gray-50 transition-colors group ${!grupo.ativo ? 'opacity-60' : ''}`}
                                                    >
                                                        <div className="flex min-w-0 items-center gap-3 flex-1">
                                                            <Users className={`w-4 h-4 shrink-0 ${grupo.ativo ? 'text-green-600' : 'text-gray-400'}`} />
                                                            <span className={`min-w-0 break-words text-sm font-medium ${grupo.ativo ? 'text-gray-900' : 'text-gray-500'}`}>
                                                                {grupo.nome_grupo}
                                                                {!grupo.ativo && <span className="ml-2 text-xs text-gray-400 italic">(Inativo)</span>}
                                                                <span className="mt-1 block text-xs font-normal text-gray-500">Superintendente: {grupo.superintendente_nome || 'Não informado'}{grupo.ajudante_nome ? ` · Ajudante: ${grupo.ajudante_nome}` : ''}</span>
                                                            </span>
                                                        </div>
                                                        <div className="flex shrink-0 self-end sm:self-auto gap-1">
                                                            <GroupLeadershipDialog group={grupo} canEdit={canEditConfig} onSaved={fetchGrupos} />
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                className={`h-10 w-10 ${grupo.ativo ? 'text-gray-400 hover:text-yellow-600' : 'text-gray-400 hover:text-green-600'}`}
                                                                onClick={() => handleToggleGroupStatus(grupo)}
                                                                disabled={!canEditConfig || groupActionLoading}
                                                                title={grupo.ativo ? 'Desativar grupo' : 'Ativar grupo'}
                                                            >
                                                                {grupo.ativo ? <Eye className="w-4 h-4" /> : <EyeOff className="w-4 h-4" />}
                                                            </Button>
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                className="h-10 w-10 text-gray-500 hover:text-blue-600"
                                                                aria-label={`Renomear ${grupo.nome_grupo}`}
                                                                onClick={() => {
                                                                    setGroupModalMode('rename');
                                                                    setSelectedGroup(grupo);
                                                                    setGroupInputValue(grupo.nome_grupo);
                                                                    setGroupModalOpen(true);
                                                                }}
                                                                disabled={!canEditConfig || groupActionLoading}
                                                            >
                                                                <Edit2 className="w-4 h-4" />
                                                            </Button>
                                                            <Button
                                                                variant="ghost"
                                                                size="icon"
                                                                className="h-10 w-10 text-gray-400 hover:text-red-500"
                                                                aria-label={`Excluir grupo ${grupo.nome_grupo}`}
                                                                onClick={() => setPendingDelete({ kind: 'group', item: grupo })}
                                                                disabled={!canEditConfig || groupActionLoading}
                                                            >
                                                                <Trash2 className="w-4 h-4" />
                                                            </Button>
                                                        </div>
                                                    </div>
                                                ))
                                            )}
                                        </div>
                                    </>
                                )}
                            </CardContent>
                        </Card>
                        </SettingsPanel>
                        <SettingsPanel value="alertas">
                            <PersonalPushSettingsCard />
                            <PersonalAlertSettingsCard />
                            <RefusalResponsiblesCard />
                            <AlertSettingsCard />
                            <GeneralPushSettingsCard />
                        </SettingsPanel>
                        <SettingsPanel value="backup">
                        {/* CARD 4: BACKUP COMPLETO DO BANCO DE DADOS */}
                        <Card className="border-gray-200 bg-white shadow-sm min-w-0">
                            <CardHeader className="bg-gray-50/50 p-4 border-b border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                                <div>
                                    <CardTitle className="text-gray-900 text-base font-bold leading-snug flex items-center gap-2">
                                        <Database className="w-5 h-5 text-purple-600" />
                                        Backup Completo em 1 Clique
                                    </CardTitle>
                                    <CardDescription className="text-purple-700/80 mt-1">
                                        Exporte uma cópia completa de segurança (.JSON) com todos os dados da congregação.
                                    </CardDescription>
                                </div>
                                <div className="flex items-center gap-1.5 text-xs text-purple-700 font-medium bg-purple-100/70 px-3 py-1.5 rounded-full border border-purple-200 self-start sm:self-auto">
                                    <ShieldCheck className="w-4 h-4 text-purple-600" />
                                    Snapshot Seguro
                                </div>
                            </CardHeader>
                            <CardContent className="p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                                <div className="space-y-2 max-w-2xl text-sm text-gray-600">
                                    <p>
                                        O arquivo gerado reúne todas as tabelas: <strong>publicadores</strong>, <strong>grupos</strong>, <strong>assistência presencial e Zoom</strong>, <strong>discursos públicos</strong>, <strong>designações de Vida e Ministério</strong>, <strong>relatórios mensais</strong> e <strong>configurações</strong>.
                                    </p>
                                    <p className="text-xs text-gray-500">
                                        💡 <strong>Dica:</strong> Guarde este arquivo em local seguro (computador, pen drive ou nuvem) para manter o histórico da congregação sempre protegido.
                                    </p>
                                </div>

                                <div className="shrink-0 w-full lg:w-auto">
                                    <Button
                                        onClick={handleExportBackup}
                                        disabled={isExportingBackup || !canEditConfig}
                                        className={`${settingsActionClass} bg-purple-600 hover:bg-purple-700 text-white`}
                                    >
                                        {isExportingBackup ? (
                                            <>
                                                <Loader2 className="w-5 h-5 animate-spin" />
                                                <span>Gerando Backup...</span>
                                            </>
                                        ) : (
                                            <>
                                                <DownloadCloud className="w-5 h-5" />
                                                <span>Exportar backup (.JSON)</span>
                                            </>
                                        )}
                                    </Button>
                                </div>
                            </CardContent>
                        </Card>
                        </SettingsPanel>
                        {user?.isSuperAdmin && <SettingsPanel value="integracoes"><MuseSettingsCard /></SettingsPanel>}
                    </SettingsTabs>
                )}
                {pendingDelete && <ConfirmationDialog destructive confirmLabel="Excluir"
                    title={pendingDelete.kind === 'group' ? 'Excluir grupo?' : 'Excluir evento?'}
                    description={pendingDelete.kind === 'group'
                        ? `O grupo ${pendingDelete.item.nome_grupo} será excluído. Só é possível excluir grupos sem publicadores associados. Esta ação não pode ser desfeita.`
                        : `O evento ${pendingDelete.item.nome} será removido do calendário de ${year}. Esta ação não pode ser desfeita.`}
                    onConfirm={() => pendingDelete.kind === 'group' ? handleDeleteGroup(pendingDelete.item) : handleDeleteEvent(pendingDelete.item.id)}
                    onCancel={() => setPendingDelete(null)} />}
                <StatusToast
                    message={toast.message}
                    type={toast.type}
                    onClose={() => setToast({ ...toast, message: '' })}
                />

                {resultOpen && <StatusToast
                    message={[resultData.message, ...resultData.details].filter(Boolean).join(' ')}
                    type={resultData.success ? 'success' : 'error'}
                    onClose={() => setResultOpen(false)} />}


            </div>
        </>
    );
}
