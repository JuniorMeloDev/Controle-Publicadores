'use client';

import { useEffect, useRef, useState } from 'react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { formatDateBR } from '@/app/lib/date-format';
import { addCalendarDays, calendarWeekStart } from '@/app/lib/meeting-calendar';

const chaveDaVaga = vaga => `${vaga.reuniaoId}:${vaga.tipoId}`;

export default function RevisarPrivilegios({ previa, onClose, onConfirm }) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState(null);
  const [alteracoes, setAlteracoes] = useState({});
  const [editando, setEditando] = useState(null);
  const [listaAutorizada, setListaAutorizada] = useState(null);
  const emCurso = useRef(false);
  const cancelar = useRef(null);
  const sugestoes = previa.vagas.filter(vaga => vaga.situacao === 'Sugestão');
  const escolhaAtual = vaga => Object.hasOwn(alteracoes, chaveDaVaga(vaga)) ? alteracoes[chaveDaVaga(vaga)] : vaga.publicadorId;
  const novas = sugestoes.filter(vaga => escolhaAtual(vaga) !== null).length;
  const publicadores = (previa.edicao?.publicadores || []).filter(pessoa => !pessoa.excluido);
  const listaAnterior = publicadores.some(pessoa => pessoa.sexo == null);
  const homens = publicadores.filter(pessoa => pessoa.sexo === 'Masculino' ||
    (pessoa.sexo == null && listaAutorizada?.ids?.has(String(pessoa.id))));
  const nomes = new Map(homens.map(pessoa => [pessoa.id, pessoa.nome]));
  const linhas = [...previa.vagas, ...(previa.cancelamentos || [])]
    .sort((a, b) => a.data.localeCompare(b.data));

  useEffect(() => {
    if (!editando || !listaAnterior || listaAutorizada) return;
    const controller = new AbortController();
    async function atualizarLista() {
      try {
        const resposta = await fetch('/api/admin/assistente?publicadoresPrivilegios=1', {
          cache: 'no-store', signal: controller.signal,
        });
        if (!resposta.ok) throw new Error('Não foi possível atualizar a lista.');
        const { ids } = await resposta.json();
        if (!controller.signal.aborted) setListaAutorizada({ ids: new Set(ids.map(String)) });
      } catch {
        if (!controller.signal.aborted) setListaAutorizada({ erro: true });
      }
    }
    atualizarLista();
    return () => controller.abort();
  }, [editando, listaAnterior, listaAutorizada]);

  function opcoesDeTroca(vaga) {
    const semana = calendarWeekStart(vaga.data);
    const ocupados = new Set((previa.edicao.ocupados[semana] || []).map(String));
    const semanasMecanicas = previa.edicao.semanasMecanicas;
    const proximas = semanasMecanicas ? new Set([-7, 7].map(dias => addCalendarDays(semana, dias))) : new Set();
    const reservados = new Set([...proximas].flatMap(data => semanasMecanicas[data] || []).map(String));
    const outrasSugestoes = new Map();
    for (const outra of sugestoes) {
      if (outra === vaga) continue;
      const semanaDaOutra = calendarWeekStart(outra.data);
      if (semanaDaOutra === semana) outrasSugestoes.set(escolhaAtual(outra), outra);
      if (proximas.has(semanaDaOutra)) reservados.add(String(escolhaAtual(outra)));
    }
    const elegiveis = new Set(previa.edicao.elegiveis[vaga.tipoId] || []);
    const atual = escolhaAtual(vaga);
    return homens.map(pessoa => {
      const outra = outrasSugestoes.get(pessoa.id);
      let motivo = '';
      if (pessoa.excluido) motivo = 'Excluído pelas suas regras';
      else if (!elegiveis.has(pessoa.id)) motivo = 'Não elegível para este privilégio';
      else if (ocupados.has(String(pessoa.id))) motivo = 'Já está na escala nesta semana';
      else if (reservados.has(String(pessoa.id))) motivo = 'Já tem privilégio na semana anterior ou seguinte';
      else if (outra && atual !== null && !previa.edicao.elegiveis[outra.tipoId]?.includes(atual)) {
        motivo = `Sugerido para ${outra.privilegio}`;
      }
      const troca = outra && (atual === null ? `Mover de ${outra.privilegio}` : `Trocar com ${outra.privilegio}`);
      return { ...pessoa, outra, bloqueado: Boolean(motivo), detalhe: motivo || troca };
    });
  }

  function mudarEscolha(vaga, value) {
    const id = value ? Number(value) : null;
    const opcao = id === null ? null : opcoesDeTroca(vaga).find(pessoa => pessoa.id === id);
    if (id !== null && (!opcao || opcao.bloqueado)) return;
    const atual = escolhaAtual(vaga);
    setAlteracoes(anterior => {
      const proximo = { ...anterior };
      function aplicarEscolha(linha, publicadorId) {
        const chave = chaveDaVaga(linha);
        if (publicadorId === linha.publicadorId) delete proximo[chave];
        else proximo[chave] = publicadorId;
      }
      aplicarEscolha(vaga, id);
      if (opcao?.outra) aplicarEscolha(opcao.outra, atual);
      return proximo;
    });
    setErro(null);
  }

  async function confirmar() {
    if (emCurso.current || !novas || erro?.status === 409) return;
    emCurso.current = true;
    setSalvando(true);
    setErro(null);
    try {
      const ajustes = sugestoes.filter(vaga => Object.hasOwn(alteracoes, chaveDaVaga(vaga))).map(vaga => ({
        reuniaoId: vaga.reuniaoId, tipoId: vaga.tipoId, publicadorId: escolhaAtual(vaga),
      }));
      await onConfirm(ajustes);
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
            Período de {formatDateBR(previa.inicio)} a {formatDateBR(previa.fim)}. Você pode trocar nomes antes de confirmar.
          </DialogDescription>
        </DialogHeader>

        <div className="min-h-0 overflow-y-auto px-4 py-3 sm:px-6">
          <ul className="divide-y divide-gray-200">
            {linhas.map(vaga => {
              if (vaga.motivo) {
                return <li key={`cancelada:${vaga.data}:${vaga.tipo}`} className="bg-amber-50 px-3 py-2.5 text-sm text-amber-800">
                  <p className="font-semibold">{formatDateBR(vaga.data)} · Sem reunião</p>
                  <p className="mt-0.5 text-xs">{vaga.motivo}</p>
                </li>;
              }
              const chave = chaveDaVaga(vaga);
              const editavel = Boolean(previa.edicao) && vaga.situacao === 'Sugestão';
              const id = escolhaAtual(vaga);
              const mudada = Object.hasOwn(alteracoes, chave);
              const situacao = mudada ? (id === null ? 'Em aberto' : 'Sugestão ajustada') : vaga.situacao;
              const nome = mudada ? (nomes.get(id) || '—') : vaga.nome;
              const rotulo = `${vaga.privilegio} em ${formatDateBR(vaga.data)}`;
              return (
              <li key={chave} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                <div className="min-w-0">
                  <p className="break-words text-sm font-medium text-gray-900">{vaga.privilegio}</p>
                  <p className="text-xs text-gray-600">{formatDateBR(vaga.data)}</p>
                </div>
                <div className="min-w-0 text-right text-sm">
                  <p className="break-words text-gray-900">{nome}</p>
                  <p className={editavel ? 'text-xs font-medium text-purple-700' : 'text-xs text-gray-600'}>{situacao}</p>
                  {editavel && <Button type="button" size="sm" variant="ghost"
                    className="mt-1 h-7 px-2 text-purple-700 hover:bg-purple-50"
                    aria-expanded={editando === chave} aria-label={`Trocar publicador de ${rotulo}`}
                    disabled={salvando || erro?.status === 409}
                    onClick={() => setEditando(atual => atual === chave ? null : chave)}>
                    Trocar
                  </Button>}
                </div>
                {editavel && editando === chave && listaAnterior && !listaAutorizada?.ids && (
                  <div className="mt-1 w-full text-xs text-gray-600">
                    {listaAutorizada?.erro ? (
                      <Button type="button" size="sm" variant="outline" onClick={() => setListaAutorizada(null)}>
                        Tentar carregar a lista novamente
                      </Button>
                    ) : <p role="status">Atualizando a lista de publicadores…</p>}
                  </div>
                )}
                {editavel && editando === chave && (!listaAnterior || listaAutorizada?.ids) && <label className="mt-1 block w-full text-xs text-gray-700">
                  Publicador
                  <select value={id ?? ''} onChange={event => mudarEscolha(vaga, event.target.value)}
                    aria-label={`Escolher publicador de ${rotulo}`} disabled={salvando || erro?.status === 409}
                    className="mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900">
                    <option value="">Deixar vaga em aberto</option>
                    {opcoesDeTroca(vaga).map(pessoa => (
                      <option key={pessoa.id} value={pessoa.id} disabled={pessoa.bloqueado}>
                        {pessoa.nome}{pessoa.detalhe ? ` — ${pessoa.detalhe}` : ''}
                      </option>
                    ))}
                  </select>
                </label>}
              </li>
              );
            })}
          </ul>
        </div>

        {erro && <p role="alert" className="mx-4 mb-2 shrink-0 rounded-md bg-red-50 p-3 text-sm text-red-700 sm:mx-6">{erro.message}</p>}
        <DialogFooter className="shrink-0 border-t border-gray-200 bg-gray-50 p-4 sm:px-6">
          <Button ref={cancelar} type="button" variant="outline" onClick={onClose} disabled={salvando}>Cancelar</Button>
          <Button type="button" onClick={confirmar} disabled={salvando || !novas || erro?.status === 409}
            className="bg-purple-700 text-white hover:bg-purple-800">
            {salvando ? 'Salvando…' : novas === 1 ? 'Confirmar 1 designação' : `Confirmar ${novas} designações`}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
