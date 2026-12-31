'use client';

import { useEffect, useState } from 'react';
import { Save, Users } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/app/components/ui/card';
import { usePermissions } from '@/app/components/PermissionsContext';
import { isAllowed } from '@/app/lib/access-control';
import { ALERT_RESPONSIBLE_TYPES } from '@/app/lib/assignment-refusal-responsibles';

const url = '/api/admin/alertas/configuracoes/responsaveis';

export function RefusalResponsiblesCard() {
  const { permissions, isLoading } = usePermissions();
  const canView = !isLoading && isAllowed(permissions, 'designacoes_confirmacoes', 'actions');
  const canEdit = canView && isAllowed(permissions, 'configuracoes_editar', 'actions');
  const [data, setData] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');

  useEffect(() => {
    if (!canView) return;
    const controller = new AbortController();
    fetch(url, { cache: 'no-store', signal: controller.signal }).then(async response => {
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      if (!controller.signal.aborted) setData(result);
    }).catch(err => { if (!controller.signal.aborted) setError(err.message); });
    return () => controller.abort();
  }, [canView]);

  function change(type, value) {
    setData(current => {
      const responsaveis = { ...current.responsaveis };
      if (value) responsaveis[type] = Number(value);
      else delete responsaveis[type];
      return { ...current, responsaveis };
    });
    setFeedback('');
    setError('');
  }

  async function save(event) {
    event.preventDefault();
    if (busy || !canEdit || !data) return;
    setBusy(true);
    setError('');
    setFeedback('');
    try {
      const response = await fetch(url, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data.responsaveis),
      });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      setData(result);
      setFeedback('Responsáveis salvos.');
      window.dispatchEvent(new Event('alertas-atualizados'));
    } catch (err) { setError(err.message); }
    finally { setBusy(false); }
  }

  if (!canView) return null;
  return <Card className="min-w-0 border-gray-200 bg-white shadow-sm text-gray-900">
    <CardHeader className="p-4 border-b border-gray-100 bg-gray-50/50">
      <CardTitle className="flex items-center gap-2 text-base font-bold"><Users className="h-5 w-5 shrink-0 text-purple-600" />Responsáveis por recusas e pelo serviço de campo</CardTitle>
      <CardDescription className="text-gray-600">O super admin e quem tem a permissão geral de gerenciar confirmações recebem todas as recusas. As recusas chegam por e-mail, sininho e push aos responsáveis das áreas selecionadas. O responsável pelo serviço de campo recebe as pendências de territórios no sininho e por push, conforme as regras abaixo.</CardDescription>
    </CardHeader>
    <CardContent className="p-4">
      {error && <p role="alert" className="mb-3 text-sm text-red-600">{error}</p>}
      {data ? <form onSubmit={save} className="space-y-4">
        <fieldset disabled={!canEdit || busy} className="grid gap-4 sm:grid-cols-2">
          {Object.entries(ALERT_RESPONSIBLE_TYPES).map(([type, label]) => {
            const id = data.responsaveis[type] ?? '';
            const people = type === 'servico_campo' ? data.campo : data.publicadores;
            return <label key={type} className="grid min-w-0 gap-2 text-sm font-medium">
              {label}
              <select value={id} onChange={event => change(type, event.target.value)} className="w-full min-w-0 rounded-md border border-gray-200 bg-white px-3 py-2 text-sm disabled:opacity-70">
                <option value="">{type === 'servico_campo' ? 'Todos com permissão de editar o serviço de campo' : 'Sem responsável adicional'}</option>
                {id && !people.some(person => person.id === id) && <option value={id} disabled>Publicador indisponível</option>}
                {people.map(person => <option key={person.id} value={person.id}>{person.nome}</option>)}
              </select>
              {type === 'servico_campo' && <span className="text-xs font-normal text-gray-500">A seleção define quem recebe os avisos. O acesso para editar territórios é configurado nas permissões.</span>}
            </label>;
          })}
        </fieldset>
        {!data.publicadores.length && <p className="text-sm text-gray-600">Nenhum publicador ativo com e-mail válido cadastrado.</p>}
        {canEdit && <Button type="submit" disabled={busy} className="bg-purple-600 text-white hover:bg-purple-700">
          <Save className="h-4 w-4" />{busy ? 'Salvando…' : 'Salvar responsáveis'}
        </Button>}
        {feedback && <p role="status" className="text-sm text-green-700">{feedback}</p>}
      </form> : !error && <p role="status" className="text-sm text-gray-600">Carregando responsáveis…</p>}
    </CardContent>
  </Card>;
}
