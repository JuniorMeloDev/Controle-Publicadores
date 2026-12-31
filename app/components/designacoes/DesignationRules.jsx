'use client';

import { useState } from 'react';
import { Check, Pencil, Plus, Trash2 } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Label } from '@/app/components/ui/label';
import { Textarea } from '@/app/components/ui/textarea';
import { usePermissions } from '@/app/components/PermissionsContext';
import { setoresPermitidosParaRegras } from '@/app/lib/assistente/regras-setoriais';

export function DesignationRules({ id, className }) {
  const { permissions } = usePermissions();
  const setor = setoresPermitidosParaRegras(permissions).find(item => item.id === id);
  const [open, setOpen] = useState(false);
  const [anterior, setAnterior] = useState(null);
  const [regras, setRegras] = useState([]);
  const [editando, setEditando] = useState(null);
  const [regrasDaEscala, setRegrasDaEscala] = useState([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const preenchidas = regras.map(regra => regra.texto.trim()).filter(Boolean);
  const texto = preenchidas.join('\n');
  const textoLongo = texto.length > 12000;
  if (!setor) return null;

  async function acessar(editar) {
    setBusy(true);
    setError('');
    try {
      const res = await fetch(`/api/admin/designacoes/regras?setor=${id}`, editar ? {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ texto, anterior }),
      } : undefined);
      const dados = await res.json();
      if (!res.ok) throw new Error(dados.message);
      setAnterior(dados.texto);
      setRegras(dados.texto.split('\n').filter(Boolean).map((texto, index) => ({ chave: index, texto })));
      setEditando(null);
      setRegrasDaEscala(dados.regrasDaEscala);
      if (editar) setOpen(false);
    } catch (failure) {
      setError(failure.message || 'Não foi possível acessar as regras.');
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open={open} onOpenChange={value => { if (!busy) setOpen(value); }}>
    <Button variant="outline" className={className} onClick={() => { setAnterior(null); setRegrasDaEscala([]); setOpen(true); acessar(false); }}>Regras</Button>
    <DialogContent className="max-h-[90dvh] overflow-y-auto bg-white text-gray-900 sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Regras de {setor.nome}</DialogTitle>
        <DialogDescription>Revise, adicione ou remova as orientações compartilhadas da congregação.</DialogDescription>
      </DialogHeader>
      <form className="space-y-3" onSubmit={event => { event.preventDefault(); if (!busy && anterior !== null && !textoLongo && texto !== anterior) acessar(true); }}>
        {regrasDaEscala.length > 0 && <details className="rounded-md border p-3 text-sm">
          <summary className="cursor-pointer font-medium">Regras usadas na escala automática</summary>
          <ul className="mt-2 list-disc pl-5">{regrasDaEscala.map((regra, index) => <li key={index}>{regra}</li>)}</ul>
          <p className="mt-2">A edição dessas regras segue o fluxo do Assistente.</p>
        </details>}
        {id === 'servico_campo' && <div className="space-y-1 text-sm text-gray-500">
          <p>Use o formato “Sábado: 08:30 | nome do dirigente | 1”. No fim de semana, o último número indica quantos territórios sugerir por grupo.</p>
          <p>Exemplos adicionais incluem “Quarta: inativa”, “Intervalo mínimo: 10” e “Prioridade dos territórios: 30, 60, 90”.</p>
        </div>}
        {anterior !== null && <fieldset disabled={busy} className="min-w-0 space-y-3">
          <legend className="mb-2 text-sm font-medium">
            {['vida_ministerio', 'privilegios_mecanicos'].includes(id) ? 'Orientações complementares' : 'Regras da congregação'}
            <span className="ml-2 font-normal text-gray-500" aria-live="polite">
              {preenchidas.length} {preenchidas.length === 1 ? 'regra' : 'regras'}
            </span>
          </legend>
          {regras.length > 0 && <ol className="max-h-[42dvh] space-y-2 overflow-y-auto p-1">
            {regras.map((regra, index) => {
              const campoId = `regra-${id}-${regra.chave}`;
              return <li key={regra.chave} className="flex items-start gap-2 rounded-md border border-gray-200 p-2">
                <Label htmlFor={campoId} className="flex h-9 min-w-8 shrink-0 items-center justify-center rounded-md bg-gray-100 px-1 tabular-nums">
                  <span className="sr-only">Regra </span>{index + 1}
                </Label>
                {editando === regra.chave ? (
                  <Textarea id={campoId} autoFocus rows={2} className="min-w-0 flex-1 resize-y" value={regra.texto}
                    onChange={event => {
                      const valor = event.target.value.replace(/\r?\n/g, ' ');
                      setRegras(atuais => atuais.map(item => item.chave === regra.chave ? { ...item, texto: valor } : item));
                    }} />
                ) : <p className="min-w-0 flex-1 break-words py-2 text-sm">{regra.texto || 'Regra em branco'}</p>}
                <Button type="button" variant="outline" size="icon"
                  aria-label={editando === regra.chave ? `Concluir edição da regra ${index + 1}` : `Editar regra ${index + 1}`}
                  title={editando === regra.chave ? 'Concluir edição' : 'Editar regra'}
                  onClick={() => setEditando(editando === regra.chave ? null : regra.chave)}>
                  {editando === regra.chave ? <Check className="size-4" /> : <Pencil className="size-4" />}
                </Button>
                <Button type="button" variant="outline" size="icon" title="Excluir regra" aria-label={`Excluir regra ${index + 1}`}
                  onClick={() => {
                    if (editando === regra.chave) setEditando(null);
                    setRegras(atuais => atuais.filter(item => item.chave !== regra.chave));
                  }}>
                  <Trash2 className="size-4" />
                </Button>
              </li>;
            })}
          </ol>}
          <Button type="button" variant="outline" onClick={() => {
            const chave = (regras.at(-1)?.chave ?? -1) + 1;
            setRegras([...regras, { chave, texto: '' }]);
            setEditando(chave);
          }}>
            <Plus className="size-4" /> Adicionar regra
          </Button>
        </fieldset>}
        {anterior === null && busy && <p role="status" className="text-sm text-gray-500">Carregando regras…</p>}
        {textoLongo && <p role="alert" className="text-sm text-red-600">O conjunto de regras pode ter até 12.000 caracteres.</p>}
        {error && <p role="alert" className="text-sm text-red-600">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={busy} onClick={() => setOpen(false)}>Cancelar</Button>
          <Button type="submit" disabled={busy || anterior === null || textoLongo || texto === anterior}>{busy ? 'Aguarde…' : 'Salvar regras'}</Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}
