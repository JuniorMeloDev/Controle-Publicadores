'use client';

import { useRef, useState } from 'react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { formatDateBR } from '@/app/lib/date-format';
import { addCalendarDays, calendarWeekStart } from '@/app/lib/meeting-calendar';

const chaveDaVaga = vaga => `${vaga.reuniaoId}:${vaga.slot}`;

function explicarEscolha({ quantidadeElegivel, preferenciaAplicada, sequencial, alternativas }) {
  if (quantidadeElegivel === 1) return 'Ao preencher esta parte, só uma pessoa atendia aos critérios e estava livre na simulação.';
  const motivo = preferenciaAplicada ? 'A preferência de cargo reduziu a lista de candidatos. ' : '';
  if (!alternativas.length) return motivo + 'Uma pessoa ficou na lista prioritária.';
  return motivo + (sequencial ? 'Segui a ordem de revezamento cadastrada para esta função.'
    : 'Dei prioridade a quem não tinha registro ou tinha a designação mais antiga entre as opções disponíveis na simulação.');
}

export default function RevisarVidaMinisterio({ previa, onClose, onConfirm }) {
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState(null);
  const [alteracoes, setAlteracoes] = useState({});
  const [editando, setEditando] = useState(null);
  const emCurso = useRef(false);
  const cancelar = useRef(null);

  const sugestoes = previa.vagas.filter(vaga => vaga.situacao === 'Sugestão');
  const escolhaAtual = vaga => Object.hasOwn(alteracoes, chaveDaVaga(vaga)) ? alteracoes[chaveDaVaga(vaga)] : vaga.publicadorId;
  const novas = sugestoes.filter(vaga => escolhaAtual(vaga) !== null).length;
  const publicadores = (previa.edicao?.publicadores || []).filter(pessoa => !pessoa.excluido);
  const nomes = new Map(publicadores.map(pessoa => [pessoa.id, pessoa.nome]));
  const linhas = [...previa.vagas, ...(previa.cancelamentos || [])]
    .sort((a, b) => a.data.localeCompare(b.data));

  function opcoesDeTroca(vaga) {
    const chave = chaveDaVaga(vaga);
    const semana = calendarWeekStart(vaga.data);
    const ocupados = new Set((previa.edicao.ocupados[semana] || []).map(String));
    const semanasVida = previa.edicao.semanasVidaMinisterio;
    const proximas = semanasVida ? new Set([-7, 7].map(dias => addCalendarDays(semana, dias))) : new Set();
    const reservados = new Set([...proximas].flatMap(data => semanasVida[data] || []).map(String));
    const outrasSugestoes = new Map();
    for (const outra of sugestoes) {
      if (outra === vaga) continue;
      const semanaDaOutra = calendarWeekStart(outra.data);
      if (semanaDaOutra === semana) outrasSugestoes.set(escolhaAtual(outra), outra);
      if (proximas.has(semanaDaOutra)) reservados.add(String(escolhaAtual(outra)));
    }
    const elegiveis = new Set(previa.edicao.elegiveis[chave] || []);
    const atual = escolhaAtual(vaga);
    return publicadores.filter(pessoa => elegiveis.has(pessoa.id)).map(pessoa => {
      const outra = outrasSugestoes.get(pessoa.id);
      let motivo = '';
      if (ocupados.has(String(pessoa.id))) motivo = 'Já está na escala nesta semana';
      else if (reservados.has(String(pessoa.id))) motivo = 'Já tem parte na semana anterior ou seguinte';
      else if (outra && atual !== null && !previa.edicao.elegiveis[chaveDaVaga(outra)]?.includes(atual)) {
        motivo = `Sugerido para ${outra.parte}`;
      }
      const troca = outra && (atual === null ? `Mover de ${outra.parte}` : `Trocar com ${outra.parte}`);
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
        reuniaoId: vaga.reuniaoId,
        slot: vaga.slot,
        publicadorId: escolhaAtual(vaga),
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
          <DialogTitle>Revisar Vida e Ministério</DialogTitle>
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
              const rotulo = `${vaga.parte} em ${formatDateBR(vaga.data)}`;
              const historico = previa.edicao?.historicoPorPublicador?.[id] || [];
              const criterio = editavel && !mudada && previa.edicao.motivos?.[chave];
              const opcoes = editavel && editando === chave ? opcoesDeTroca(vaga) : [];
              const disponiveis = new Map(opcoes.filter(opcao => !opcao.bloqueado && !opcao.outra).map(opcao => [opcao.id, opcao]));
              const alternativa = criterio && criterio.alternativas.map(id => disponiveis.get(id)).find(Boolean);
              return (
                <li key={chave} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1 py-2.5">
                  <div className="min-w-0">
                    <p className="break-words text-sm font-medium text-gray-900">{vaga.parte}</p>
                    <p className="text-xs text-gray-600">{formatDateBR(vaga.data)}</p>
                    {vaga.requisito && <p className="mt-0.5 text-xs text-gray-600">{vaga.requisito}</p>}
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
                  {criterio && <details className="mt-1 w-full text-xs text-gray-600">
                    <summary className="cursor-pointer py-1 font-medium text-purple-700">Por que essa sugestão?</summary>
                    <p>{explicarEscolha(criterio)}</p>
                  </details>}
                  {alternativa && <div className="mt-2 w-full rounded-lg bg-purple-50 p-2 text-xs text-purple-950">
                    <p>Outra opção pelo rodízio · <strong>{alternativa.nome}</strong></p>
                    <Button type="button" size="sm" variant="outline" className="mt-2" disabled={salvando || erro?.status === 409}
                      onClick={() => mudarEscolha(vaga, String(alternativa.id))}>Usar na prévia</Button>
                  </div>}
                  {editavel && editando === chave && <label className="mt-1 block w-full text-xs text-gray-700">
                    Publicador
                    <select value={id ?? ''} onChange={event => mudarEscolha(vaga, event.target.value)}
                      aria-label={`Escolher publicador de ${rotulo}`} disabled={salvando || erro?.status === 409}
                      className="mt-1 w-full rounded-md border border-gray-300 bg-white px-2 py-2 text-sm text-gray-900">
                      <option value="">Deixar vaga em aberto</option>
                      {opcoes.map(pessoa => (
                        <option key={pessoa.id} value={pessoa.id} disabled={pessoa.bloqueado}>
                          {pessoa.nome}{pessoa.detalhe ? ` — ${pessoa.detalhe}` : ''}
                        </option>
                      ))}
                    </select>
                  </label>}
                  {id != null && <div className="mt-1 w-full text-xs text-gray-600" aria-live={editando === chave ? 'polite' : undefined}>
                    {historico.length ? <>
                      <p className="font-medium text-gray-700">Últimas designações de {nome}</p>
                      <ul className="mt-1 space-y-0.5">
                        {historico.map(({ data, parte }, indice) => <li key={`${data}:${indice}`} className="break-words">
                          <time dateTime={data}>{formatDateBR(data)}</time> · {parte}
                        </li>)}
                      </ul>
                    </> : <p>Sem designações anteriores registradas.</p>}
                  </div>}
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
