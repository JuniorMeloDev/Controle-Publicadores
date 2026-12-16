'use client';

import { useRef, useState } from 'react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { formatDateBR } from '@/app/lib/date-format';

export default function RevisarImportacao({ previa, onClose, onConfirm }) {
  const [escolhas, setEscolhas] = useState(() => Object.fromEntries(previa.linhas.filter(linha => linha.publicadorId).map(linha => [linha.id, linha.publicadorId])));
  const [somentePendentes, setSomentePendentes] = useState(false);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState(null);
  const emCurso = useRef(false);
  const cancelar = useRef(null);
  const selecao = Object.entries(escolhas).filter(([, publicadorId]) => publicadorId).map(([id, publicadorId]) => ({ id: Number(id), publicadorId }));
  const bloqueadas = previa.linhas.filter(linha => linha.motivo).length;
  const pendentes = previa.linhas.length - bloqueadas - selecao.length;
  const visiveis = somentePendentes ? previa.linhas.filter(linha => !linha.publicadorId || linha.revisarNome || escolhas[linha.id] === 0) : previa.linhas;
  const opcoesDaLinha = linha => linha.usarCatalogo ? previa.catalogo[linha.tipoId] : linha.opcoes;

  function repetirEscolha(linha, publicadorId) {
    setEscolhas(atual => {
      const novas = { ...atual };
      for (const outra of previa.linhas) {
        if (!Object.hasOwn(novas, outra.id) && outra.nome === linha.nome && opcoesDaLinha(outra)?.some(pessoa => pessoa.id === publicadorId)) {
          novas[outra.id] = publicadorId;
        }
      }
      return novas;
    });
  }

  async function confirmar() {
    if (emCurso.current || !selecao.length || erro?.status === 409) return;
    emCurso.current = true;
    setSalvando(true);
    setErro(null);
    try {
      await onConfirm(selecao);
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
          <DialogTitle>Importar Privilégios Mecânicos do PDF</DialogTitle>
          <DialogDescription className="text-gray-600">
            {formatDateBR(previa.inicio)} a {formatDateBR(previa.fim)} · {previa.totalDatas} datas · {previa.linhas.length} designações no PDF
          </DialogDescription>
          <p className="text-sm text-gray-600">{selecao.length} selecionadas · {pendentes} sem seleção · {bloqueadas} indisponíveis · {previa.vazias} campos vazios</p>
          <label className="flex items-center gap-2 text-sm text-gray-700">
            <input type="checkbox" checked={somentePendentes} onChange={event => setSomentePendentes(event.target.checked)} className="accent-purple-700" />
            Mostrar apenas linhas que precisam de revisão
          </label>
        </DialogHeader>

        <div className="min-h-0 overflow-y-auto px-4 sm:px-6">
          {!visiveis.length && <p className="py-4 text-sm text-gray-600">Nenhuma linha precisa de revisão individual.</p>}
          <ul className="divide-y divide-gray-200">
            {visiveis.map(linha => {
              const opcoes = opcoesDaLinha(linha);
              const escolhido = escolhas[linha.id];
              const repeticoes = (linha.revisarNome || linha.usarCatalogo) && escolhido && previa.linhas.some(outra =>
                !Object.hasOwn(escolhas, outra.id) && outra.nome === linha.nome && opcoesDaLinha(outra)?.some(pessoa => pessoa.id === escolhido));
              return <li key={linha.id} className="grid gap-2 py-2.5 text-sm sm:grid-cols-2 sm:items-center">
              <div className="min-w-0">
                <p className="break-words font-medium">{linha.privilegio} · {formatDateBR(linha.data)}</p>
                <p className="break-words text-xs text-gray-600">No PDF: {linha.nome}</p>
              </div>
              {opcoes ? (
                <div className="min-w-0 text-xs text-gray-600">
                  {linha.usarCatalogo ? 'Nome não encontrado. Escolha o publicador.' : opcoes.length > 1 ? 'Nome ambíguo. Confira o publicador.' : linha.revisarNome ? 'Confira o nome sugerido.' : 'Publicador'}
                  <select value={escolhido || ''} disabled={salvando || erro?.status === 409}
                    aria-label={`${linha.privilegio} de ${formatDateBR(linha.data)}: ${linha.nome}`}
                    onChange={event => {
                      const id = Number(event.target.value);
                      setEscolhas(atual => ({ ...atual, [linha.id]: id }));
                      setErro(null);
                    }} className="mt-1 w-full rounded-md border border-gray-300 bg-white p-1.5 text-sm text-gray-900">
                    <option value="">Ignorar nesta importação</option>
                    {opcoes.map(pessoa => <option key={pessoa.id} value={pessoa.id}>
                      {pessoa.nome}{opcoes.some(outra => outra.id !== pessoa.id && outra.nome === pessoa.nome) ? ` (#${pessoa.id})` : ''}
                    </option>)}
                  </select>
                  {repeticoes && <Button size="sm" variant="ghost" type="button" disabled={salvando || erro?.status === 409}
                    onClick={() => repetirEscolha(linha, escolhido)}>Aplicar a linhas com o mesmo nome</Button>}
                </div>
              ) : <div className="min-w-0 break-words text-xs text-amber-800">
                <p>{linha.motivo}</p>
                {linha.atual && <p>Na escala: {linha.atual}</p>}
              </div>}
              </li>;
            })}
          </ul>
        </div>

        {erro && <p role="alert" className="mx-4 mt-2 rounded-md bg-red-50 p-3 text-sm text-red-700">{erro.message}</p>}
        <DialogFooter className="shrink-0 border-t border-gray-200 bg-gray-50 p-4 sm:px-6">
          <Button ref={cancelar} type="button" variant="outline" onClick={onClose} disabled={salvando}>Fechar</Button>
          <Button type="button" onClick={confirmar} disabled={salvando || !selecao.length || erro?.status === 409}
            className="bg-purple-700 text-white hover:bg-purple-800">
            {salvando ? 'Importando…' : selecao.length === 1 ? 'Importar 1 designação' : `Importar ${selecao.length} designações`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
