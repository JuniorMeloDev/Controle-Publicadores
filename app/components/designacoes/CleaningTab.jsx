'use client';

import { formatDateForFile } from '@/app/lib/date-format';
import { useState, useEffect, useCallback } from 'react';
import { DesignationRowActions } from './DesignationRowActions';
import { cleaningMessage } from '@/app/lib/designation-share';
import { Card, CardContent, CardHeader, CardTitle } from '@/app/components/ui/card';
import { Button } from '@/app/components/ui/button';
import { ConfirmationDialog } from '@/app/components/ui/confirmation-dialog';
import { Input } from '@/app/components/ui/input';
import { Label } from '@/app/components/ui/label';
import { Textarea } from '@/app/components/ui/textarea'; 
import { Plus, Calendar as CalendarIcon, Loader2, ChevronRight, Users } from 'lucide-react';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/app/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/app/components/ui/select';
import { usePermissions } from '@/app/components/PermissionsContext';
import { isAllowed } from '@/app/lib/access-control';
import { useDesignationPeriod } from './DesignationPeriodContext';
import { getCleaningResponsibles, changeCleaningGroup } from '@/app/lib/cleaning-responsibles';
import { cleaningDefaultTasks } from '@/app/lib/cleaning-defaults';
import { designationToolbarClass, designationActionClass, designationListHeaderClass, DesignationPeriodFilters } from './DesignationLayout';
import { DesignationRules } from './DesignationRules';

export function CleaningTab() {
  const { month, year } = useDesignationPeriod();
  const { permissions } = usePermissions();
  const canEdit = isAllowed(permissions, 'limpeza_semanal_editar', 'actions');
  const [loading, setLoading] = useState(false);
  const [items, setItems] = useState([]);
  const [availableYears, setAvailableYears] = useState([]);
  const [pendingDelete, setPendingDelete] = useState(null);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [groupLeaders, setGroupLeaders] = useState([]);
  const availableGroups = groupLeaders.map(item => item.nome_grupo);
  const [groupsLoading, setGroupsLoading] = useState(true);
  const [taskDefaults, setTaskDefaults] = useState({ meio_semana: '', fim_semana: '' });
  const [defaultsLoading, setDefaultsLoading] = useState(true);
  const [defaultsOpen, setDefaultsOpen] = useState(false);
  const [defaultsDraft, setDefaultsDraft] = useState({ meio_semana: '', fim_semana: '' });
  const [defaultsSaving, setDefaultsSaving] = useState(false);
  const [defaultsError, setDefaultsError] = useState('');
  
  // Filters
  const getCurrentMonthDates = () => {
    if (!year) return { start: '', end: '' };
    const selectedYear = Number(year || new Date().getFullYear());
    const start = `${selectedYear}-${month || '01'}-01`;
    const end = new Date(Date.UTC(selectedYear, month ? Number(month) : 12, 0)).toISOString().slice(0, 10);
    return { start, end };
  };

  const { start: filterStartDate, end: filterEndDate } = getCurrentMonthDates();
  const [filterGroup, setFilterGroup] = useState('all');

  // Form State
  const [date, setDate] = useState('');
  const [tasks, setTasks] = useState('');
  const [group, setGroup] = useState('');
  const [general, setGeneral] = useState(false);
  const [selectedGroups, setSelectedGroups] = useState([]);
  const [responsibles, setResponsibles] = useState('');
  const [editId, setEditId] = useState(null);
  const [meetingId, setMeetingId] = useState(null);
  const [error, setError] = useState('');
  const [saveError, setSaveError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    fetchGroups();
    fetch('/api/admin/limpeza/tarefas-padrao').then(async response => {
      if (!response.ok) throw new Error('Não foi possível carregar tarefas padrão.');
      setTaskDefaults(await response.json());
    }).catch(error => setError(error.message)).finally(() => setDefaultsLoading(false));
  }, []); 

  const defaultTasksForDate = value => cleaningDefaultTasks(value, items, taskDefaults);
  const changeDate = value => {
    if (!editId && (!tasks || tasks === defaultTasksForDate(date))) setTasks(defaultTasksForDate(value));
    setDate(value);
  };
  const saveDefaults = async event => {
    event.preventDefault();
    setDefaultsSaving(true);
    setDefaultsError('');
    try {
      const response = await fetch('/api/admin/limpeza/tarefas-padrao', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(defaultsDraft)
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message || 'Erro ao salvar tarefas padrão.');
      setTaskDefaults(result);
      setDefaultsOpen(false);
    } catch (error) { setDefaultsError(error.message); }
    finally { setDefaultsSaving(false); }
  };

  const fetchGroups = async () => {
      try {
          const res = await fetch('/api/admin/limpeza/grupos');
          if(res.ok) {
              const data = await res.json();
              setGroupLeaders(data);
          } else {
              setError('Não foi possível carregar os responsáveis dos grupos. Atualize a página para tentar novamente.');
          }
      } catch (e) {
          console.error("Erro ao buscar grupos", e);
          setError('Não foi possível carregar os responsáveis dos grupos. Atualize a página para tentar novamente.');
      } finally {
          setGroupsLoading(false);
      }
  };

  const fetchItems = useCallback(async ({ signal } = {}) => {
    setLoading(true);
    setError('');
    try {
      let url = `/api/admin/limpeza?includeYears=1&start=${filterStartDate}`;
      if (filterEndDate) url += `&end=${filterEndDate}`;
      if (!filterStartDate && !filterEndDate && month) url += `&month=${Number(month)}`;
      if (filterGroup && filterGroup !== 'all') url += `&group=${encodeURIComponent(filterGroup)}`;
      
      const res = await fetch(url, { signal });
      if (res.ok) {
        const { items, years } = await res.json();
        if (signal?.aborted) return;
        setItems(items);
        setAvailableYears(years);
      } else throw new Error('Não foi possível carregar a agenda de limpeza.');
    } catch (error) {
        if (error.name !== 'AbortError') setError(error.message);
    } finally {
        if (!signal?.aborted) setLoading(false);
    }
  }, [filterStartDate, filterEndDate, filterGroup, month]);

  useEffect(() => {
    const controller = new AbortController();
    fetchItems({ signal: controller.signal });
    return () => controller.abort();
  }, [fetchItems]);

  const handleSubmit = async (e) => {
    e.preventDefault();
    if (!canEdit || saving) return;
    if (!date || !tasks.trim() || (general ? !selectedGroups.length : !group)) {
      setSaveError('Informe a data, as tarefas e os grupos designados.');
      return;
    }

    setSaving(true);
    setSaveError('');
    try {
      const method = editId ? 'PUT' : 'POST';
      const body = { data: date, tarefas: tasks, responsaveis: responsibles, reuniao_id: meetingId,
        ...(general ? { grupos_ids: selectedGroups } : { grupo: group }) };
      if (editId) body.id = editId;

      const res = await fetch('/api/admin/limpeza', {
        method: method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });

      if (res.ok) {
        fetchItems();
        closeModal();
      } else { const result = await res.json(); throw new Error(result.error || result.message || 'Erro ao salvar limpeza.'); }
    } catch (error) {
      setSaveError(error.message);
    } finally {
      setSaving(false);
    }
  };

  const openNewModal = (isGeneral = false) => {
      if (!canEdit || groupsLoading) return;
      setEditId(null);
      setMeetingId(null);
      setDate('');
      setTasks('');
      setGroup('');
      setGeneral(isGeneral);
      setSelectedGroups([]);
      setResponsibles('');
      setSaveError('');
      setIsModalOpen(true);
  };

  const openEditModal = (item) => {
      if (!canEdit || groupsLoading || defaultsLoading) return;
      setEditId(item.id);
      setMeetingId(item.reuniao_id);
      setDate(new Date(item.data).toISOString().split('T')[0]);
      setTasks(item.tarefas || (!item.id ? defaultTasksForDate(item.data.slice(0, 10)) : ''));
      const groups = Array.isArray(item.grupos_ids) ? item.grupos_ids.filter(id => groupLeaders.some(group => group.id === id)) : [];
      const isGeneral = Array.isArray(item.grupos_ids);
      setGeneral(isGeneral);
      setSelectedGroups(groups);
      setGroup(isGeneral ? '' : item.grupo || '');
      setResponsibles(item.responsaveis?.trim() ? item.responsaveis : isGeneral ? defaultsForGroups(groups) : defaultsForGroup(item.grupo));
      setSaveError('');
      setIsModalOpen(true);
  };

  const closeModal = () => {
      setIsModalOpen(false);
      setEditId(null);
      setMeetingId(null);
      setDate('');
      setTasks('');
      setGroup('');
      setResponsibles('');
  };

  const handleDelete = async (id) => {
    if (!canEdit) return;
    const response = await fetch(`/api/admin/limpeza?id=${id}`, { method: 'DELETE' });
    if (!response.ok) {
      const result = await response.json().catch(() => ({}));
      throw new Error(result.error || result.message || 'Não foi possível excluir a designação de limpeza.');
    }
    await fetchItems();
  };

  const defaultsForGroup = (name) => getCleaningResponsibles(groupLeaders.find(item => item.nome_grupo === name));
  const defaultsForGroups = ids => [...new Set(groupLeaders.filter(item => ids.includes(item.id))
    .flatMap(item => getCleaningResponsibles(item).split('\n')).filter(Boolean))].join('\n');
  const suggestedResponsibles = general ? defaultsForGroups(selectedGroups) : defaultsForGroup(group);
  const handleGroupChange = (name) => {
    setResponsibles(current => changeCleaningGroup(current, defaultsForGroup(group), defaultsForGroup(name)));
    setGroup(name);
  };
  const toggleGeneralGroup = id => {
    const next = selectedGroups.includes(id) ? selectedGroups.filter(value => value !== id) : [...selectedGroups, id];
    setResponsibles(current => changeCleaningGroup(current, suggestedResponsibles, defaultsForGroups(next)));
    setSelectedGroups(next);
  };

  return (
    <div className="w-full min-w-0 space-y-4 text-gray-900 font-medium">
      {error && <p role="alert" className="text-sm text-red-700 bg-red-50 rounded-lg p-3">{error}</p>}
      <div className={designationToolbarClass}>
        <div className="flex-1 min-w-0 basis-64">
          <h2 className="text-lg font-bold text-gray-900">Limpeza Semanal</h2>
          <p className="text-sm text-gray-500 mt-1">Organize os grupos e as tarefas de cada reunião.</p>
        </div>
        <DesignationRules id="limpeza_semanal" className={designationActionClass} />
        <Button variant="outline" disabled={!canEdit || defaultsLoading} onClick={() => { setDefaultsDraft({ ...taskDefaults }); setDefaultsError(''); setDefaultsOpen(true); }} className={designationActionClass}>Tarefas padrão</Button>
        <Button variant="outline" onClick={() => openNewModal(true)} disabled={!canEdit || groupsLoading || defaultsLoading} className={designationActionClass}>Limpeza Geral</Button>
        <Button onClick={() => openNewModal()} disabled={!canEdit || groupsLoading || defaultsLoading} className={`${designationActionClass} bg-purple-600 hover:bg-purple-700 text-white`}>
          <Plus className="w-4 h-4" /> Nova designação
        </Button>
      </div>
      {!canEdit && (
        <div className="text-xs text-red-600 bg-red-50 border border-red-100 px-3 py-2 rounded-md">
          Você não tem permissão para editar a limpeza semanal.
        </div>
      )}

      <div className="bg-white rounded-xl shadow-sm border border-gray-200 overflow-hidden">
        <div className={designationListHeaderClass}>
          <h3 className="flex items-center gap-2 text-base font-bold">
            <CalendarIcon className="w-5 h-5 text-gray-500" /> Programação de limpeza
          </h3>
          <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto min-w-0">
            <DesignationPeriodFilters years={availableYears} onClear={() => setFilterGroup('all')} hasAdditionalFilters={filterGroup !== 'all'} />
            <select aria-label="Grupo da limpeza" value={filterGroup} onChange={e => setFilterGroup(e.target.value)}
              className="h-10 w-full sm:w-40 min-w-0 border border-gray-300 rounded-md px-3 bg-white text-sm text-gray-700 focus:ring-2 focus:ring-purple-500 outline-none">
              <option value="all">Todos os grupos</option>
              {availableGroups.map(g => <option key={g} value={g}>{g}</option>)}
            </select>
          </div>
        </div>
        {loading ? (
          <div role="status" aria-label="Carregando limpeza" className="py-12"><Loader2 className="animate-spin mx-auto text-purple-600 w-8 h-8" /></div>
        ) : items.length === 0 ? (
          <p className="text-center py-12 px-4 text-sm text-gray-500">Nenhuma designação encontrada para este período.</p>
        ) : (
          <div className="p-4 space-y-3 md:p-0 md:space-y-0 md:divide-y md:divide-gray-100">
            {items.map(item => {
              const isGeneral = Array.isArray(item.grupos_ids);
              const title = isGeneral ? 'Limpeza Geral' : item.grupo || 'Grupo a definir';
              const meetingDate = new Date(`${item.data.slice(0, 10)}T12:00:00Z`);
              const dateLabel = meetingDate.toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric' });
              const status = item.cancelado ? `Cancelada: ${item.motivo_cancelamento || 'Reunião cancelada'}` : !item.grupo || !item.tarefas ? 'Designações pendentes' : 'Designação completa';
              const statusClass = `text-xs ${item.cancelado ? 'text-red-600' : 'text-purple-600'}`;
              const deleteButton = item.id && !item.cancelado && <DesignationRowActions label={`${isGeneral ? 'Limpeza Geral' : 'Limpeza'} de ${dateLabel}`}
                message={cleaningMessage(item)} filename={`${isGeneral ? 'limpeza-geral' : 'limpeza'}-${formatDateForFile(item.data)}`}
                canPdf={isAllowed(permissions, 'designacoes_pdf', 'actions')}
                onDelete={canEdit ? () => setPendingDelete(item) : undefined} />;
              return <div key={item.id || `reuniao-${item.reuniao_id}`}>
                <div className="hidden md:flex items-center pr-4">
                  <button type="button" onClick={() => openEditModal(item)} disabled={!canEdit || groupsLoading || item.cancelado}
                    aria-label={`Designar limpeza de ${dateLabel}`}
                    className="flex flex-1 min-w-0 items-center gap-4 px-4 py-3 text-left hover:bg-purple-50/40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-purple-500 disabled:cursor-default">
                    <span className="flex items-center justify-center shrink-0 w-10 h-10 rounded-full bg-purple-100 text-purple-600 font-bold">{item.data.slice(8, 10)}</span>
                    <span className="flex-1 min-w-0 space-y-1">
                      <span className="block text-base font-semibold">{title}</span>
                      <span className="block text-sm text-gray-500">{dateLabel}</span>
                      <span className={`block ${statusClass}`}>{status}</span>
                      {isGeneral && item.grupo && <span className="block text-sm text-gray-600">Grupos: {item.grupo}</span>}
                      {item.tarefas && <span className="block text-sm text-gray-600 line-clamp-1">{item.tarefas}</span>}
                      {item.responsaveis && <span className="block text-xs text-gray-500 line-clamp-1">Responsáveis: {item.responsaveis}</span>}
                    </span>
                    {!item.cancelado && <ChevronRight className="w-5 h-5 shrink-0 text-gray-400" />}
                  </button>
                  {deleteButton}
                </div>
                <Card className="md:hidden border-gray-200">
                  <CardHeader className="p-4 pb-3 border-b border-gray-100">
                    <div className="flex items-center justify-between gap-2">
                      <CardTitle className="flex items-center gap-2 text-base">
                        <CalendarIcon className="w-4 h-4 shrink-0 text-purple-600" />
                        {meetingDate.toLocaleDateString('pt-BR', { timeZone: 'UTC', weekday: 'short', day: '2-digit', month: '2-digit' })}
                      </CardTitle>
                      {deleteButton}
                    </div>
                  </CardHeader>
                  <CardContent className="p-4 space-y-3">
                    <p className={statusClass}>{status}</p>
                    <p className="flex items-center gap-2 text-base"><Users className="w-4 h-4 shrink-0 text-gray-400" />{title}</p>
                    {isGeneral && item.grupo && <p className="text-sm text-gray-600">Grupos: {item.grupo}</p>}
                    {item.tarefas && <p className="text-sm text-gray-600 break-words">{item.tarefas}</p>}
                    {item.responsaveis && <p className="text-xs text-gray-500 break-words">Responsáveis: {item.responsaveis}</p>}
                    {!item.cancelado && <Button disabled={!canEdit || groupsLoading} onClick={() => openEditModal(item)} variant="outline" className="h-10 w-full text-purple-700">
                      {item.id ? 'Editar designação' : 'Designar limpeza'}
                    </Button>}
                  </CardContent>
                </Card>
              </div>;
            })}
          </div>
        )}
      </div>

      {pendingDelete && <ConfirmationDialog destructive title="Excluir designação de limpeza?" confirmLabel="Excluir"
        description={`A designação do grupo ${pendingDelete.grupo || 'não definido'} em ${pendingDelete.data.slice(0, 10).split('-').reverse().join('/')} será removida. A reunião continuará no calendário para uma nova designação.`}
        onConfirm={() => handleDelete(pendingDelete.id)} onCancel={() => setPendingDelete(null)} />}

      <Dialog open={isModalOpen} onOpenChange={open => { if (!saving && !open) closeModal(); }}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[90dvh] overflow-y-auto bg-white text-gray-900 font-medium">
            <DialogHeader>
                <DialogTitle>{general ? (editId ? 'Editar Limpeza Geral' : 'Limpeza Geral') : editId ? 'Editar Designação' : 'Nova Designação de Limpeza'}</DialogTitle>
                <DialogDescription>{general ? 'Escolha os grupos que participarão da limpeza.' : 'Preencha os dados da semana de limpeza.'}</DialogDescription>
            </DialogHeader>

            <form onSubmit={handleSubmit} className="space-y-4 py-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div className="space-y-2">
                    <Label>Data da Reunião (ou Semana)</Label>
                    <Input className="text-gray-900 font-medium" type="date" disabled={Boolean(meetingId)} value={date} onChange={e => changeDate(e.target.value)} required />
                  </div>
                  {general ? <fieldset className="min-w-0">
                    <legend className="mb-2 text-sm font-medium">Grupos designados</legend>
                    {groupLeaders.length ? <div className="max-h-48 space-y-1 overflow-y-auto rounded-md border border-gray-200 p-2">
                      {groupLeaders.map(item => <label key={item.id} className="flex min-h-9 cursor-pointer items-center gap-2 rounded-md px-2 py-1.5 text-sm hover:bg-purple-50">
                        <input type="checkbox" checked={selectedGroups.includes(item.id)} onChange={() => toggleGeneralGroup(item.id)}
                          className="size-4 shrink-0 accent-purple-600" />
                        <span>{item.nome_grupo}</span>
                      </label>)}
                    </div> : <p className="text-sm text-gray-500">Nenhum grupo disponível.</p>}
                  </fieldset> : <div className="space-y-2">
                    <Label>Grupo Designado</Label>
                    <Select value={group} onValueChange={handleGroupChange} required>
                        <SelectTrigger className="text-gray-900 font-medium">
                            <SelectValue placeholder="Selecione um grupo" />
                        </SelectTrigger>
                        <SelectContent>
                             {availableGroups.map((g, i) => (
                                <SelectItem key={i} value={g}>{g}</SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                  </div>}
                </div>
                
                <div className="space-y-2">
                    <Label>Tarefas</Label>
                    <Textarea 
                        className="min-h-[100px] text-gray-900 font-medium"
                        placeholder="Ex: Varrer o chão, recolher o lixo..."
                        value={tasks}
                        onChange={e => setTasks(e.target.value)}
                        required
                    />
                    <p className="text-xs text-gray-500">As tarefas padrão podem ser editadas e complementadas nesta designação.</p>
                    {date && defaultTasksForDate(date) && <Button type="button" variant="outline" onClick={() => setTasks(current => current.trim() ? `${current}\n${defaultTasksForDate(date)}` : defaultTasksForDate(date))}>Acrescentar tarefas padrão</Button>}
                </div>

                <div className="space-y-2">
                    <Label htmlFor="cleaning-responsibles">Responsáveis (Opcional)</Label>
                    <Textarea 
                        id="cleaning-responsibles"
                        className="min-h-[60px] text-gray-900 font-medium"
                        placeholder="Ex: Fulano, Beltrano"
                        value={responsibles}
                        onChange={e => setResponsibles(e.target.value)}
                    />
                    <p className="text-xs text-gray-500">{general ? 'As sugestões incluem o SG e o ajudante dos grupos selecionados.' : 'Preenchido com o SG e o ajudante do grupo.'} Você pode editar os nomes manualmente.</p>
                    {suggestedResponsibles && <Button type="button" variant="outline" onClick={() => setResponsibles(suggestedResponsibles)} className="h-9 text-sm">Usar SG e ajudante</Button>}
                </div>

                {saveError && <p role="alert" className="text-sm text-red-700">{saveError}</p>}
                <DialogFooter className="grid grid-cols-1 sm:grid-cols-2 gap-2 sm:space-x-0">
                    <Button type="button" variant="outline" onClick={closeModal} disabled={saving} className="h-10 w-full">Cancelar</Button>
                    <Button type="submit" disabled={!canEdit || saving || (general && !selectedGroups.length)} className="h-10 w-full bg-purple-600 hover:bg-purple-700 text-white disabled:opacity-50">
                        {saving ? 'Salvando…' : editId ? 'Salvar Alterações' : general ? 'Adicionar Limpeza Geral' : 'Adicionar Designação'}
                    </Button>
                </DialogFooter>
            </form>
        </DialogContent>
      </Dialog>
      <Dialog open={defaultsOpen} onOpenChange={open => { if (!defaultsSaving) setDefaultsOpen(open); }}>
        <DialogContent className="w-[calc(100%-2rem)] max-w-2xl max-h-[90dvh] overflow-y-auto bg-white text-gray-900">
          <DialogHeader><DialogTitle>Tarefas padrão da limpeza</DialogTitle><DialogDescription>Salve os modelos para novas designações. As designações existentes mantêm suas tarefas.</DialogDescription></DialogHeader>
          <form onSubmit={saveDefaults} className="space-y-4">
            <div className="space-y-2"><Label htmlFor="cleaning-midweek-defaults">Meio de semana</Label><Textarea id="cleaning-midweek-defaults" rows={5} maxLength={20000} disabled={defaultsSaving} value={defaultsDraft.meio_semana} onChange={e => setDefaultsDraft(current => ({ ...current, meio_semana: e.target.value }))} /></div>
            <div className="space-y-2"><Label htmlFor="cleaning-weekend-defaults">Fim de semana</Label><Textarea id="cleaning-weekend-defaults" rows={5} maxLength={20000} disabled={defaultsSaving} value={defaultsDraft.fim_semana} onChange={e => setDefaultsDraft(current => ({ ...current, fim_semana: e.target.value }))} /></div>
            {defaultsError && <p role="alert" className="text-sm text-red-700">{defaultsError}</p>}
            <DialogFooter><Button type="button" variant="outline" disabled={defaultsSaving} onClick={() => setDefaultsOpen(false)}>Cancelar</Button><Button type="submit" disabled={defaultsSaving || !canEdit}>{defaultsSaving ? 'Salvando...' : 'Salvar tarefas padrão'}</Button></DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </div>
  );
}
