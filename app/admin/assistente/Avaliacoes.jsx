'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { motivosAvaliacao } from '@/app/lib/assistente/avaliacoes';
import { consultasPermitidas, fraseDeConsulta, variantesDeConsulta } from '@/app/lib/assistente/interpretacoes';
import { podeConsultar } from '@/app/lib/assistente/politica';
import MensagemFormatada from './MensagemFormatada';

const api = '/api/admin/assistente';
const selecao = 'aria-pressed:border-purple-700 aria-pressed:bg-purple-700 aria-pressed:text-white aria-pressed:hover:bg-purple-800 aria-pressed:hover:text-white';
const dataBR = new Intl.DateTimeFormat('pt-BR', { dateStyle: 'short', timeStyle: 'short', timeZone: 'America/Sao_Paulo' });

export function AvaliarResposta({ mensagem, ocupado, erro, onClose, onSalvar }) {
  const [motivo, setMotivo] = useState(mensagem.detalhes?.motivo || '');
  const [correcao, setCorrecao] = useState(mensagem.detalhes?.correcao || '');
  const [compartilhar, setCompartilhar] = useState(mensagem.detalhes?.compartilhar || false);
  const comDetalhes = Boolean(motivo || correcao.trim() || compartilhar);
  return <Dialog open onOpenChange={aberto => { if (!aberto && !ocupado) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto bg-white text-gray-900 sm:max-w-lg">
      <DialogHeader>
        <DialogTitle>O que podemos melhorar?</DialogTitle>
        <DialogDescription>O super admin poderá revisar o motivo e a correção. A avaliação não muda as regras nem a escala.</DialogDescription>
      </DialogHeader>
      <form className="space-y-4 text-sm" onSubmit={event => {
        event.preventDefault();
        onSalvar(comDetalhes ? { motivo, correcao: correcao.trim(), compartilhar } : null);
      }}>
        <fieldset disabled={ocupado} className="space-y-3">
          <legend className="font-medium">Motivo</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {Object.entries(motivosAvaliacao).map(([id, texto]) => <button key={id} type="button" aria-pressed={motivo === id}
              onClick={() => setMotivo(motivo === id ? '' : id)}
              className={`rounded-lg border p-2.5 text-left hover:border-purple-400 ${selecao}`}>
              {texto}
            </button>)}
          </div>
          <label className="block font-medium">Correção sugerida (opcional)
            <textarea rows={3} maxLength={1000} value={correcao} onChange={event => setCorrecao(event.target.value)}
              placeholder={motivo === 'interpretacao' ? 'Dê um exemplo da pergunta e diga o que queria consultar. Evite nomes e dados pessoais.' : 'Descreva o que esperava receber. Evite dados pessoais.'}
              className="mt-1 w-full rounded-lg border border-gray-300 p-2 font-normal" />
          </label>
          <label className="flex items-start gap-2">
            <input type="checkbox" className="mt-1 accent-purple-700" checked={compartilhar} onChange={event => setCompartilhar(event.target.checked)} />
            Compartilhar também o texto desta resposta com o super admin
          </label>
          {compartilhar && <details><summary className="cursor-pointer text-purple-700">Conferir texto que será compartilhado</summary>
              <MensagemFormatada className="mt-2 max-h-48 overflow-auto break-words rounded-lg bg-gray-50 p-3 text-xs" conteudo={mensagem.content} />
          </details>}
        </fieldset>
        {comDetalhes && !motivo && <p role="status">Escolha um motivo para incluir detalhes.</p>}
        {erro && <p role="alert" className="text-red-700">{erro}</p>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" disabled={ocupado} onClick={onClose}>Cancelar</Button>
          <Button type="submit" disabled={ocupado || (comDetalhes && !motivo)} className="bg-purple-700 text-white hover:bg-purple-800">
            {ocupado ? 'Salvando…' : comDetalhes ? 'Salvar avaliação' : 'Salvar só o voto'}
          </Button>
        </div>
      </form>
    </DialogContent>
  </Dialog>;
}

async function consultar(url, opcoes) {
  const resposta = await fetch(url, { cache: 'no-store', ...opcoes });
  if (resposta.status === 204) return;
  const dados = await resposta.json().catch(() => null);
  if (!resposta.ok || !dados) throw new Error(dados?.message || 'Não foi possível consultar as avaliações.');
  return dados;
}

function RespostaAvaliada({ item }) {
  const [atual, setAtual] = useState('');
  const [erro, setErro] = useState('');
  const [carregando, setCarregando] = useState(false);

  async function conferir() {
    setCarregando(true);
    setAtual('');
    setErro('');
    try {
      const dados = await consultar(api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revisarAvaliacao: { id: item.id, versao: item.versao, conferirAgenda: true } }) });
      setAtual(dados.texto);
    } catch (error) {
      setErro(error.message);
    } finally {
      setCarregando(false);
    }
  }

  return <details className="min-w-0">
    <summary className="cursor-pointer py-1 font-medium text-purple-700">Ver resposta compartilhada</summary>
    <MensagemFormatada className="mt-1 max-h-72 overflow-auto break-words rounded-lg bg-gray-50 p-3" conteudo={item.resposta} />
    {item.conferirAgenda && <div className="mt-2 space-y-2">
      <Button type="button" variant="outline" size="sm" disabled={carregando} onClick={conferir}>
        {carregando ? 'Conferindo…' : 'Conferir na agenda'}
      </Button>
      {erro && <p role="alert" className="text-red-700">{erro}</p>}
      {atual && <div className="rounded-lg border border-purple-200 p-3">
        <p role="status" className="mb-2 text-xs font-medium text-purple-800">Agenda atual · mesmo período da consulta original</p>
        <MensagemFormatada className="max-h-72 overflow-auto break-words" conteudo={atual} />
      </div>}
    </div>}
  </details>;
}

function ConcluirRevisao({ item, salvando, revisar, podeEnsinar }) {
  const [nota, setNota] = useState('');
  return <div className="space-y-2 border-t border-gray-200 pt-3">
    <label className="block text-xs font-medium">Nota interna da revisão (opcional)
      <textarea className="mt-1 w-full rounded-lg border border-gray-300 p-2 text-sm font-normal" rows={2} maxLength={1000}
        placeholder="O que foi conferido e qual seria a resposta correta?" value={nota}
        onChange={event => setNota(event.target.value)} disabled={salvando} />
    </label>
    <div className="flex flex-wrap gap-2">
      <Button size="sm" type="button" variant="outline" disabled={salvando} onClick={() => revisar(item, undefined, nota)}>
        Marcar como revisada
      </Button>
      {podeEnsinar && <Button size="sm" type="button" className="bg-purple-700 text-white hover:bg-purple-800"
        disabled={salvando} onClick={() => revisar(item, undefined, nota, true)}>Revisar e ensinar</Button>}
    </div>
  </div>;
}

function Interpretacao({ item, permissoes, salvar, salvando, aberto }) {
  const [frase, setFrase] = useState(item.frase || '');
  const [consulta, setConsulta] = useState(item.consulta || '');
  const [erro, setErro] = useState('');
  const normalizada = fraseDeConsulta(frase);
  const variantes = variantesDeConsulta(normalizada);
  const opcoes = Object.entries(consultasPermitidas).filter(([, opcao]) => podeConsultar(permissoes, opcao.acao));
  const destino = opcoes.find(([id]) => id === consulta)?.[1];
  const mudou = normalizada !== item.frase || consulta !== item.consulta;
  if (!opcoes.length && !item.frase) return null;

  async function aplicar(dados) {
    setErro('');
    try {
      await salvar(dados);
    } catch (error) {
      setErro(error.message);
    }
  }

  return <div className="rounded-lg bg-purple-50 p-3">
    {item.frase && <p className="mb-2 break-words text-purple-900">
      <strong>Ativa</strong> · “{item.frase}” → {consultasPermitidas[item.consulta]?.titulo}
    </p>}
    <details open={aberto || undefined}>
      <summary className="cursor-pointer font-medium text-purple-800">{item.frase ? 'Editar ou desativar' : 'Ensinar uma pergunta ao assistente'}</summary>
      <form className="mt-3 space-y-3" onSubmit={event => {
        event.preventDefault();
        if (normalizada && destino && mudou) aplicar({ frase: normalizada, consulta });
      }}>
        <label className="block">Pergunta genérica, sem nomes ou dados pessoais
          <input value={frase} maxLength={140} onChange={event => setFrase(event.target.value)} disabled={salvando}
            className="mt-1 block w-full rounded-md border border-gray-300 bg-white p-2" placeholder="Quem falta responder?" />
        </label>
        {frase && !normalizada && <p className="text-xs text-red-800">Use pelo menos duas palavras, sem números, dados cadastrais ou comandos de alteração.</p>}
        <label className="block">Consulta que o assistente deve fazer
          <select value={consulta} onChange={event => setConsulta(event.target.value)} disabled={salvando}
            className="mt-1 block w-full rounded-md border border-gray-300 bg-white p-2">
            <option value="">Selecione uma consulta</option>
            {opcoes.map(([id, opcao]) => <option key={id} value={id}>{opcao.titulo}</option>)}
          </select>
        </label>
        {normalizada && destino && <p aria-live="polite" className="break-words rounded-lg bg-white p-2">
          “{normalizada}” → <strong>{destino.titulo}</strong>
        </p>}
        {destino && variantes.grupo === consulta && <div className="text-xs text-gray-700">
          <p className="font-medium">Outras formas reconhecidas</p>
          <ul className="list-disc pl-5">{variantes.exemplos.map(exemplo => <li key={exemplo}>{exemplo}?</li>)}</ul>
        </div>}
        <p className="text-xs text-gray-700">O assistente reconhece variações de escrita e pedidos como “por favor”. Uma frase exata tem prioridade. As permissões continuam valendo. Editar ou remover o voto desativa a associação.</p>
        {erro && <p role="alert" className="text-red-700">{erro}</p>}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="sm" className="bg-purple-700 text-white hover:bg-purple-800" disabled={salvando || !normalizada || !destino || !mudou}>
            {item.frase ? 'Salvar alteração' : 'Ativar interpretação'}
          </Button>
          {item.frase && <Button type="button" size="sm" variant="outline" disabled={salvando} onClick={() => aplicar(null)}>Desativar</Button>}
        </div>
      </form>
    </details>
  </div>;
}

export function PainelAvaliacoes({ onClose, prepararRegra, permissoes }) {
  const [painel, setPainel] = useState(null);
  const [revisadas, setRevisadas] = useState(false);
  const [ativas, setAtivas] = useState(false);
  const [ensinar, setEnsinar] = useState(null);
  const [pagina, setPagina] = useState(0);
  const [versao, setVersao] = useState(0);
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');

  function atualizar(novaPagina = pagina, novoFiltro = revisadas, soAtivas = ativas, abrir = null) {
    setEnsinar(abrir);
    setPainel(null);
    setErro('');
    setAtivas(soAtivas);
    setPagina(novaPagina);
    setRevisadas(novoFiltro);
    setVersao(v => v + 1);
  }

  useEffect(() => {
    const controller = new AbortController();
    consultar(api + '?avaliacoes=1&revisadas=' + Number(revisadas) + '&ativas=' + Number(ativas) + '&pagina=' + pagina, { signal: controller.signal })
      .then(dados => { if (!controller.signal.aborted) setPainel(dados); })
      .catch(error => { if (!controller.signal.aborted) setErro(error.message); });
    return () => controller.abort();
  }, [pagina, revisadas, ativas, versao]);

  async function revisar(item, interpretacao, nota, abrir = false) {
    setSalvando(true);
    setErro('');
    try {
      await consultar(api, { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revisarAvaliacao: { id: item.id, versao: item.versao, interpretacao, nota } }) });
      if (abrir) return atualizar(0, true, false, item.id);
      atualizar(interpretacao !== undefined ? 0 : painel.itens.length === 1 && pagina ? pagina - 1 : pagina);
    } catch (error) {
      if (interpretacao !== undefined) throw error;
      setErro(error.message);
    } finally {
      setSalvando(false);
    }
  }

  const grupos = painel?.grupos || [];
  const total = grupos.reduce((n, grupo) => n + grupo.total, 0);
  const positivas = grupos.find(grupo => grupo.util)?.total || 0;
  const pendentes = grupos.reduce((n, grupo) => n + grupo.pendentes, 0);

  return <Dialog open onOpenChange={aberto => { if (!aberto && !salvando) onClose(); }}>
    <DialogContent className="max-h-[90dvh] overflow-y-auto bg-white text-gray-900 sm:max-w-2xl">
      <DialogHeader>
        <DialogTitle>Avaliações do assistente</DialogTitle>
        <DialogDescription>O painel mostra os votos atuais. Apenas respostas compartilhadas e permitidas aparecem aqui.</DialogDescription>
      </DialogHeader>
      {erro && <p role="alert" className="text-sm text-red-700">{erro}</p>}
      {!painel && !erro && <p role="status">Carregando avaliações…</p>}
      {erro && <Button type="button" variant="outline" onClick={() => atualizar()}>Atualizar painel</Button>}
      {painel && <>
        <div className="grid grid-cols-3 gap-2 rounded-xl bg-purple-50 p-3 text-center text-xs text-purple-900">
          {[[total ? Math.round(100 * positivas / total) + '%' : '—', 'Positivas'], [positivas, 'Úteis'], [total - positivas, 'Pouco úteis']].map(([valor, titulo]) =>
            <div key={titulo}><strong className="block text-xl">{valor}</strong>{titulo}</div>)}
        </div>
        {total === 0 ? <p className="text-sm">Nenhuma avaliação recebida.</p> : <>
          {total > positivas && <section className="space-y-2 text-sm">
            <h3 className="font-semibold">Motivos de avaliações negativas</h3>
            {grupos.filter(grupo => !grupo.util).map(grupo => <div key={grupo.motivo || 'sem'} className="flex items-center gap-3">
              <span className="flex-1">{motivosAvaliacao[grupo.motivo] || 'Sem motivo informado'}</span>
              <div className="h-1.5 w-1/4 overflow-hidden rounded bg-gray-100"><div className="h-full bg-purple-500" style={{ width: (100 * grupo.total / (total - positivas)) + '%' }} /></div>
              <span>{grupo.total}</span>
            </div>)}
          </section>}
          <div className="flex flex-wrap gap-2 border-t pt-3">
            {[false, true].map(valor => <Button key={String(valor)} type="button" variant="outline" size="sm" disabled={salvando}
              className={selecao} aria-pressed={!ativas && revisadas === valor} onClick={() => atualizar(0, valor, false)}>
              {valor ? 'Revisadas' : 'Pendentes · ' + pendentes}
            </Button>)}
            <Button type="button" variant="outline" size="sm" disabled={salvando} aria-pressed={ativas}
              className={selecao} onClick={() => atualizar(0, true, true)}>Interpretações ativas</Button>
          </div>
          <p className="text-xs text-gray-600">{revisadas
            ? 'Você pode associar uma pergunta a uma consulta nas avaliações de interpretação, resposta incorreta ou incompleta.'
            : 'A nota fica visível apenas para super admins. Revisar e ensinar abre uma etapa separada para aprovar a interpretação.'}</p>
          {!painel.itens.length && <p className="text-sm text-gray-600">{ativas ? 'Nenhuma interpretação ativa.' : revisadas ? 'Nenhuma avaliação revisada.' : 'Nenhuma avaliação pendente.'}</p>}
          {painel.itens.map(item => <article key={item.id} className="min-w-0 space-y-2 rounded-xl border border-gray-200 p-3 text-sm">
            <div className="flex flex-wrap justify-between gap-1">
              <strong>{motivosAvaliacao[item.motivo] || 'Sem motivo informado'}</strong>
              <time className="text-xs text-gray-500" dateTime={item.data}>{dataBR.format(new Date(item.data))}</time>
            </div>
            {item.correcao && <p className="whitespace-pre-wrap break-words"><strong>Correção sugerida</strong><br />{item.correcao}</p>}
            {item.resposta && <RespostaAvaliada item={item} />}
            {item.nota && <p className="whitespace-pre-wrap break-words rounded-lg bg-gray-50 p-3"><strong>Nota interna da revisão</strong><br />{item.nota}</p>}
            {revisadas && ['interpretacao', 'incorreta', 'incompleta'].includes(item.motivo) &&
              <Interpretacao item={item} aberto={ensinar === item.id} permissoes={permissoes} salvando={salvando} salvar={dados => revisar(item, dados)} />}
            {item.correcao && ['regra', 'publicador'].includes(item.motivo) && prepararRegra &&
              <button type="button" disabled={salvando} className="text-left text-purple-700 underline" onClick={() => prepararRegra(item.correcao)}>
                Preparar rascunho de regra de Vida e Ministério
              </button>}
            {!revisadas && <ConcluirRevisao item={item} salvando={salvando} revisar={revisar}
              podeEnsinar={['interpretacao', 'incorreta', 'incompleta'].includes(item.motivo) &&
                Object.values(consultasPermitidas).some(opcao => podeConsultar(permissoes, opcao.acao))} />}
          </article>)}
          {(pagina > 0 || painel.mais) && <div className="flex items-center justify-between text-sm">
            <Button size="sm" variant="outline" disabled={salvando || !pagina} onClick={() => atualizar(pagina - 1)}>Anterior</Button>
            Página {pagina + 1}
            <Button size="sm" variant="outline" disabled={salvando || !painel.mais} onClick={() => atualizar(pagina + 1)}>Próxima</Button>
          </div>}
        </>}
      </>}
    </DialogContent>
  </Dialog>;
}
