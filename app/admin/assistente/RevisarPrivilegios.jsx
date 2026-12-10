'use client';

import { useRef, useState } from 'react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { formatDateBR } from '@/app/lib/date-format';

export default function RevisarPrivilegios({ previa, onClose, onConfirm }) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState(null);
  const emCurso = useRef(false);
  const cancelar = useRef(null);
  const novas = previa.vagas.filter(vaga => vaga.situacao === 'Sugestão').length;

  async function confirmar() {
    if (emCurso.current || erro?.status === 409) return;
    emCurso.current = true;
    setSalvando(true);
    setErro(null);
    try {
      await onConfirm();
    } catch (error) {
      setErro(error);
    } finally {
      emCurso.current = false;
      setSalvando(false);
    }
  }

  return (
    <Dialog open onOpenChange={aberto => { if (!aberto && !emCurso.current) onClose(); }}>
      <DialogContent className="flex max-h-[90dvh] w-[calc(100%-2rem)] max-w-2xl flex-col gap-0 overflow-hidden rounded-xl border-gray-200 bg-white p-0 text-gray-900"
        onOpenAutoFocus={event => { event.preventDefault(); cancelar.current?.focus(); }}>
        <DialogHeader className="border-b border-gray-200 px-4 py-4 pr-12 text-left sm:px-6">
          <DialogTitle>Revisar Privilégios Mecânicos</DialogTitle>
          <DialogDescription className="text-gray-600">
            Semana de {formatDateBR(previa.inicio)} a {formatDateBR(previa.fim)}. Confirme para salvar as novas designações.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 overflow-y-auto px-4 py-3 sm:px-6">
          <ul className="divide-y divide-gray-200">
            {previa.vagas.map(vaga => (
              <li key={`${vaga.reuniaoId}:${vaga.tipoId}`} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium text-gray-900">{vaga.privilegio}</p>
                  <p className="text-xs text-gray-600">{formatDateBR(vaga.data)}</p>
                </div>
                <div className="min-w-0 text-right text-sm">
                  <p className="break-words text-gray-900">{vaga.nome}</p>
                  <p className={vaga.situacao === 'Sugestão' ? 'text-xs font-medium text-purple-700' : 'text-xs text-gray-600'}>{vaga.situacao}</p>
                </div>
              </li>
            ))}
          </ul>
          {erro && <p role="alert" className="mt-3 rounded-md bg-red-50 p-3 text-sm text-red-700">{erro.message}</p>}
        </div>

        <DialogFooter className="shrink-0 border-t border-gray-200 bg-gray-50 p-4 sm:px-6">
          <Button ref={cancelar} type="button" variant="outline" onClick={onClose} disabled={salvando}>Cancelar</Button>
          <Button type="button" onClick={confirmar} disabled={salvando || erro?.status === 409}
            className="bg-purple-700 text-white hover:bg-purple-800">
            {salvando ? 'Salvando…' : novas === 1 ? 'Confirmar 1 designação' : `Confirmar ${novas} designações`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
