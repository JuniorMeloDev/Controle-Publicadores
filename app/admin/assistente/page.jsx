'use client';

import { Suspense, useEffect, useEffectEvent, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Bot, Copy, History, ListChecks, LoaderCircle, MessageSquare, Paperclip, Pencil, Plus, Send, Square, ThumbsDown, ThumbsUp, Trash2, X } from 'lucide-react';
import { DashboardLayout } from '@/app/components/DashboardLayout';
import { useUserSession } from '@/app/components/UserSessionProvider';
import { Button } from '@/app/components/ui/button';
import { ConfirmationDialog } from '@/app/components/ui/confirmation-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/app/components/ui/dialog';
import { consultaNaoPermitida, podeConsultar } from '@/app/lib/assistente/politica';
import { nomeDeTratamento } from '@/app/lib/assistente/personalizacao';
import { ajudaAnexos, formatosAnexo, validarAnexos } from '@/app/lib/assistente/anexos';
import { textoParaCopiar } from '@/app/lib/assistente/markdownParser';
import MensagemFormatada from './MensagemFormatada';
import ExportarRelatorio from './ExportarRelatorio';
import RevisarPrivilegios from './RevisarPrivilegios';
import RevisarVidaMinisterio from './RevisarVidaMinisterio';
import RevisarImportacao from './RevisarImportacao';
import RevisarCampo from './RevisarCampo';
import { AvaliarResposta, PainelAvaliacoes } from './Avaliacoes';
import MinhasRegras from './MinhasRegras';
import RevisarSugestoesRegras from './RevisarSugestoesRegras';
import EditarEscalaPrivilegios from './EditarEscalaPrivilegios';

const api = '/api/admin/assistente';
const aceitarAnexos = Object.keys(formatosAnexo).map(extensao => `.${extensao}`).join(',');
const exemplos = [
  { acao: 'designacoes', rotulo: 'Consultar designações', pergunta: 'Quais são as próximas designações de ' },
  { acao: 'vida_ministerio', rotulo: 'Simular Vida e Ministério', pergunta: 'Simule as designações de Vida e Ministério da próxima semana.' },
  { acao: 'rodizio', rotulo: 'Revisar rodízio', pergunta: 'Quem está há mais tempo sem receber uma parte de Vida e Ministério?' },
  { acao: 'distribuicao', rotulo: 'Analisar distribuição', pergunta: 'Analise a distribuição de designações deste mês.' },
  { acao: 'confirmacoes', rotulo: 'Ver confirmações pendentes', pergunta: 'Quem ainda não respondeu esta semana?' },
  { acao: 'privilegios', rotulo: 'Preparar a escala', pergunta: 'Monte a prévia dos privilégios da próxima semana.' },
  { acao: 'substitutos', rotulo: 'Encontrar substitutos', pergunta: 'Quem pode substituir no privilégio de ' },
  { acao: 'agenda-campo', rotulo: 'Consultar agenda de campo', pergunta: 'Consulte a agenda de campo deste mês.' },
  { acao: 'metricas-campo', rotulo: 'Cobertura dos territórios', pergunta: 'Como está a cobertura dos territórios nos últimos quatro meses?' },
  { acao: 'metricas-campo', rotulo: 'Alertas de campo', pergunta: 'Mostre os alertas de campo.' },
  { acao: 'planejar-campo', rotulo: 'Planejar serviço de campo', pergunta: 'Monte a programação de campo do próximo mês.' },
];

async function consultar(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  if (response.ok) return response;
  const data = await response.json().catch(() => null);
  const error = new Error(data?.message || 'Não foi possível acessar o Assistente.');
  error.status = response.status;
  error.pergunta = data?.pergunta;
  throw error;
}

async function lerResposta(response, mostrarTrecho) {
  let buffer = '';
  let resultado;
  const fluxo = response.body.pipeThrough(new TextDecoderStream());
  for await (const trecho of fluxo) {
    buffer += trecho;
    const linhas = buffer.split('\n');
    buffer = linhas.pop();
    for (const linha of linhas) {
      const evento = JSON.parse(linha);
      if (evento.erro) {
        const error = new Error(evento.erro);
        error.status = evento.status;
        throw error;
      }
      if (evento.conversa) resultado = evento;
      if (evento.trecho) mostrarTrecho(evento.trecho);
    }
  }
  if (!resultado) throw new Error('A conexão foi interrompida. Confira o histórico antes de tentar novamente.');
  return resultado;
}

function textoDeBusca(valor) {
  return valor.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
}

function Chat({ permissoes, nome, isSuperAdmin }) {
  const [historico, setHistorico] = useState([]);
  const [busca, setBusca] = useState('');
  const [ativa, setAtiva] = useState(null);
  const [mensagens, setMensagens] = useState([]);
  const [rascunho, setRascunho] = useState('');
  const [recusaParaReenviar, setRecusaParaReenviar] = useState(null);
  const [arquivos, setArquivos] = useState([]);
  const [usarAnexos, setUsarAnexos] = useState(true);
  const [pendente, setPendente] = useState(null);
  const [ocupado, setOcupado] = useState(true);
  const [mostrandoHistorico, setMostrandoHistorico] = useState(false);
  const [paraExcluir, setParaExcluir] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [importacao, setImportacao] = useState(null);
  const [edicaoPrivilegios, setEdicaoPrivilegios] = useState(null);
  const [regrasVisiveis, setRegrasVisiveis] = useState(null);
  const [revisarRegras, setRevisarRegras] = useState(false);
  const [avaliando, setAvaliando] = useState(null);
  const [painelAberto, setPainelAberto] = useState(false);
  const [confirmacao, setConfirmacao] = useState('');
  const [erro, setErro] = useState('');
  const [semAcesso, setSemAcesso] = useState(false);
  const operacao = useRef(null);
  const rolagem = useRef(null);
  const campo = useRef(null);
  const seletorArquivos = useRef(null);
  const recusaId = useSearchParams().get('substituir');
  const recusaProcessada = useRef(null);
  const exemplosVisiveis = exemplos.filter(({ acao }) => podeConsultar(permissoes, acao));
  const ultimaMensagemComAnexos = mensagens.findLast(msg => msg.anexos?.length);

  function mostrarErro(error) {
    setErro(error.message);
    if ([401, 403].includes(error.status)) {
      setSemAcesso(true);
      setHistorico([]);
      setMensagens([]);
      setAtiva(null);
      setRascunho('');
      setRecusaParaReenviar(null);
      setArquivos([]);
      setParaExcluir(null);
      setPrevia(null);
      setImportacao(null);
      setEdicaoPrivilegios(null);
      setRegrasVisiveis(null);
      setConfirmacao('');
      setMostrandoHistorico(false);
    }
  }

  useEffect(() => {
    const controller = new AbortController();
    operacao.current = controller;
    async function carregar() {
      try {
        const response = await consultar(api, { signal: controller.signal });
        const data = await response.json();
        if (!controller.signal.aborted) setHistorico(data.conversas);
      } catch (error) {
        if (!controller.signal.aborted) mostrarErro(error);
      } finally {
        if (!controller.signal.aborted) {
          operacao.current = null;
          setOcupado(false);
        }
      }
    }
    carregar();
    return () => operacao.current?.abort();
  }, []);

  useEffect(() => {
    if (rolagem.current) rolagem.current.scrollTop = rolagem.current.scrollHeight;
  }, [ativa, mensagens.length, pendente]);

  async function executar(acao, aoFalhar = mostrarErro) {
    if (operacao.current || semAcesso) return;
    const controller = new AbortController();
    operacao.current = controller;
    setOcupado(true);
    setErro('');
    setConfirmacao('');
    try {
      await acao(controller.signal);
    } catch (error) {
      if (!controller.signal.aborted) aoFalhar(error);
    } finally {
      if (!controller.signal.aborted) {
        operacao.current = null;
        setOcupado(false);
        setPendente(null);
      }
    }
  }

  function novaConversa() {
    setAtiva(null);
    setMensagens([]);
    setRascunho('');
    setRecusaParaReenviar(null);
    setArquivos([]);
    setUsarAnexos(true);
    setErro('');
    setConfirmacao('');
    setMostrandoHistorico(false);
  }

  function abrirConversa(id) {
    return executar(async signal => {
      const response = await consultar(api + '?id=' + id, { signal });
      const { conversa } = await response.json();
      if (signal.aborted) return;
      setAtiva(conversa.id);
      setMensagens(conversa.mensagens);
      setRascunho('');
      setRecusaParaReenviar(null);
      setArquivos([]);
      setUsarAnexos(true);
      setMostrandoHistorico(false);
    });
  }

  function excluirConversa() {
    const id = paraExcluir.id;
    return executar(async signal => {
      await consultar(api + '?id=' + id, { method: 'DELETE', signal });
      if (signal.aborted) return;
      setHistorico(lista => lista.filter(conversa => conversa.id !== id));
      if (ativa === id) novaConversa();
    }, error => {
      if ([401, 403].includes(error.status)) mostrarErro(error);
      else throw error;
    });
  }

  function adicionarArquivos(event) {
    const selecionados = Array.from(event.target.files);
    event.target.value = '';
    if (!selecionados.length) return;
    const lista = [...arquivos];
    for (const arquivo of selecionados) {
      if (!lista.some(item => item.name === arquivo.name && item.size === arquivo.size && item.lastModified === arquivo.lastModified)) {
        lista.push(arquivo);
      }
    }
    const falha = validarAnexos(lista);
    setErro(falha || '');
    if (!falha) setArquivos(lista);
  }

  function enviar(event) {
    event.preventDefault();
    const pergunta = rascunho.trim();
    if (!pergunta && !arquivos.length) return;
    const recusa = !arquivos.length && recusaParaReenviar?.pergunta === pergunta ? recusaParaReenviar.id : null;
    return enviarMensagem(pergunta, recusa);
  }

  function enviarMensagem(pergunta, recusa = null) {
    const anexos = recusa ? [] : arquivos.map(arquivo => arquivo.name);
    let opcoes = {
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(recusa ? { recusaId: recusa } : { conversaId: ativa, mensagem: pergunta, usarAnexos }),
    };
    if (!recusa && arquivos.length) {
      const body = new FormData();
      if (ativa) body.set('conversaId', ativa);
      body.set('mensagem', pergunta);
      for (const arquivo of arquivos) body.append('anexos', arquivo);
      opcoes = { body };
    }

    return executar(async signal => {
      if (recusa) novaConversa();
      setPendente({ pergunta, resposta: '', anexos });
      setRascunho('');
      setRecusaParaReenviar(null);
      setArquivos([]);
      const response = await consultar(api, { ...opcoes, method: 'POST', signal });
      let resposta = '';
      const { conversa, pergunta: perguntaRecebida, substituicao, sugestoes, formatos, previa: novaPrevia, importacao: novaImportacao, edicaoPrivilegios: novaEdicao } = await lerResposta(response, trecho => {
        resposta += trecho;
        if (!signal.aborted) setPendente({ pergunta, resposta, anexos });
      });
      if (signal.aborted) return;
      setAtiva(conversa.id);
      setHistorico(lista => [conversa, ...lista.filter(item => item.id !== conversa.id)]);
      setMensagens(lista => [...lista, { role: 'user', content: perguntaRecebida || pergunta, anexos, anexosReutilizaveis: anexos.length > 0 }, { role: 'assistant', content: resposta, substituicao, sugestoes, formatos, mensagemId: conversa.mensagemId }]);
      if (anexos.length) setUsarAnexos(true);
      if (novaPrevia) setPrevia(novaPrevia);
      if (novaImportacao) setImportacao(novaImportacao);
      if (novaEdicao) setEdicaoPrivilegios(novaEdicao);
    }, error => {
      if (error.message === consultaNaoPermitida) {
        setErro(error.message);
        return;
      }
      if (![401, 403].includes(error.status)) {
        setRascunho(error.pergunta || pergunta);
        if (recusa) {
          if (!error.status || error.status >= 500) setRecusaParaReenviar({ id: recusa, pergunta: error.pergunta || pergunta });
        } else setArquivos(arquivos);
      }
      mostrarErro(error);
    });
  }

  const enviarRecusa = useEffectEvent(id => enviarMensagem('', id));
  useEffect(() => {
    if (!recusaId) {
      recusaProcessada.current = null;
      return;
    }
    if (ocupado || semAcesso || !permissoes?.pages?.assistente || recusaProcessada.current === recusaId) return;
    recusaProcessada.current = recusaId;
    const url = new URL(window.location.href);
    url.searchParams.delete('substituir');
    window.history.replaceState(null, '', url);
    enviarRecusa(recusaId);
  }, [recusaId, ocupado, semAcesso, permissoes]);

  function confirmarSubstituicao(oferta) {
    return executar(async signal => {
      await consultar(api + '/confirmar-substituicao', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ conversaId: ativa, ofertaId: oferta.id, autorizarExcecao: oferta.excecao }),
      });
      if (signal.aborted) return;
      setMensagens(lista => lista.map(msg => msg.substituicao?.id === oferta.id
        ? { ...msg, substituicao: { ...msg.substituicao, confirmada: true } } : msg));
      window.dispatchEvent(new Event('designacoes-atualizadas'));
    });
  }

  function confirmarPrevia(rota, alteracoes) {
    return executar(async signal => {
      const response = await consultar(api + rota, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comprovante: previa.comprovante, alteracoes }), signal,
      });
      const data = await response.json();
      if (signal.aborted) return;
      setPrevia(null);
      setConfirmacao(data.message);
      window.dispatchEvent(new Event('designacoes-atualizadas'));
    }, error => { throw error; });
  }

  function confirmarPrivilegios(alteracoes) {
    return confirmarPrevia('/confirmar-privilegios', alteracoes);
  }

  function confirmarVidaMinisterio(alteracoes) {
    return confirmarPrevia('/confirmar-vida-ministerio', alteracoes);
  }

  function abrirImportacao() {
    return executar(async signal => {
      const response = await consultar(api + '/importar-privilegios', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ conversaId: ativa }), signal,
      });
      const { previa } = await response.json();
      if (!signal.aborted) setImportacao(previa);
    }, error => setErro(error.message));
  }

  function confirmarImportacao(selecao) {
    return executar(async signal => {
      const response = await consultar(api + '/importar-privilegios', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversaId: ativa, comprovante: importacao.comprovante, selecao }), signal,
      });
      const { message } = await response.json();
      if (signal.aborted) return;
      setImportacao(null);
      setConfirmacao(message);
    }, error => { throw error; });
  }

  function abrirRegras() {
    return executar(async signal => {
      const response = await consultar(api + '?regras=1', { signal });
      const { regras, mecanicas, vidaMinisterio, setoriais, substituicoes } = await response.json();
      if (!signal.aborted) {
        setRegrasVisiveis({ exclusoes: regras || [], mecanicas: mecanicas || [], vidaMinisterio: vidaMinisterio || [], setoriais: setoriais || [], substituicoes });
      }
    }, error => setErro(error.message));
  }

  function avaliar(mensagemId, avaliacao, detalhes = null) {
    return executar(async signal => {
      await consultar(api, { method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversaId: ativa, mensagemId, avaliacao, detalhes }) });
      if (signal.aborted) return;
      setMensagens(lista => lista.map(msg => msg.mensagemId === mensagemId ? { ...msg, util: avaliacao, detalhes } : msg));
      setAvaliando(null);
      setConfirmacao(avaliacao === null ? 'Avaliação removida.' : 'Avaliação registrada.');
    });
  }

  function editarPergunta(texto) {
    setRecusaParaReenviar(null);
    setRascunho(texto);
    campo.current?.focus();
  }

  function interromperResposta() {
    if (!pendente || !operacao.current) return;
    operacao.current.abort();
    operacao.current = null;
    setPendente(null);
    setOcupado(false);
    setRascunho(pendente.pergunta);
    setConfirmacao('Resposta interrompida. Confira o histórico antes de reenviar.');
  }

  const conversaAtual = historico.find(conversa => conversa.id === ativa);
  const termo = textoDeBusca(busca);
  const conversasVisiveis = termo ? historico.filter(item => textoDeBusca(item.titulo).includes(termo)) : historico;

  return (
    <section className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <header className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-gray-200 px-4 py-3 sm:px-6">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <h1 className="flex items-center gap-2 text-base font-semibold text-gray-900 sm:text-lg">
            <Bot className="size-5 text-purple-700" aria-hidden="true" /> Assistente
          </h1>
          {!semAcesso && (isSuperAdmin || podeConsultar(permissoes, 'regras-vida-ministerio')) && <Dialog>
            <DialogTrigger asChild>
              <button type="button" className="text-xs text-gray-600 underline decoration-dotted underline-offset-4 hover:text-purple-700">
                Como adicionar uma regra
              </button>
            </DialogTrigger>
            <DialogContent className="w-[calc(100%-2rem)] max-w-md rounded-xl border-gray-200 bg-white text-gray-900">
              <DialogHeader className="pr-6 text-left">
                <DialogTitle>Adicionar uma regra</DialogTitle>
                <DialogDescription>No chat, informe a área e escreva o que o Assistente deve seguir.</DialogDescription>
              </DialogHeader>
              <p className="rounded-md bg-gray-100 p-3 text-sm">Adicione uma regra para [área]: [descreva a regra]</p>
              <div className="space-y-1 text-sm">
                <p className="font-medium">Exemplo</p>
                <p className="text-gray-600">Adicione uma regra para Vida e Ministério: Não repita publicadores em semanas seguidas.</p>
              </div>
              <p className="text-sm text-gray-600">O Assistente confirma o que entendeu antes de prosseguir. O envio depende das permissões da sua conta, e algumas regras precisam da aprovação do super admin.</p>
            </DialogContent>
          </Dialog>}
        </div>
        <div className="flex flex-wrap items-center gap-1">
          {isSuperAdmin && <Button type="button" size="sm" variant="outline" aria-label="Avaliações do assistente"
            disabled={ocupado || semAcesso} onClick={() => setPainelAberto(true)}>
            <ThumbsUp aria-hidden="true" /> <span className="hidden sm:inline">Avaliações</span>
          </Button>}
          {isSuperAdmin && <Button type="button" size="sm" variant="outline"
            aria-label="Aprovar regras pendentes" disabled={ocupado || semAcesso} onClick={() => setRevisarRegras(true)}>
            <ListChecks aria-hidden="true" /> <span className="hidden sm:inline">Aprovar regras</span>
          </Button>}
          {isSuperAdmin && <Button type="button" size="sm" variant="outline"
            disabled={ocupado || semAcesso} onClick={abrirRegras}>
            <ListChecks aria-hidden="true" /> Regras do Assistente
          </Button>}
          <Button size="sm" variant="outline" aria-label="Histórico" aria-expanded={mostrandoHistorico} aria-controls="historico-assistente"
            className="md:hidden" disabled={semAcesso} onClick={() => setMostrandoHistorico(valor => !valor)}>
            <History /> <span className="hidden min-[400px]:inline">Histórico</span>
          </Button>
          <Button size="icon" variant="outline" className="md:hidden" aria-label="Nova conversa" title="Nova conversa" onClick={novaConversa} disabled={ocupado || semAcesso}>
            <Plus />
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1">
        <aside id="historico-assistente" aria-label="Histórico de conversas"
          className={`${mostrandoHistorico ? 'flex' : 'hidden'} w-full shrink-0 flex-col bg-gray-50 p-3 md:flex md:w-56 md:border-r md:border-gray-200 lg:w-64`}>
          <Button variant="outline" className="h-10 justify-start bg-white text-gray-900" onClick={novaConversa} disabled={ocupado || semAcesso}>
            <Plus /> Nova conversa
          </Button>
          <h2 className="px-2 pb-2 pt-5 text-xs font-semibold text-gray-600">Conversas</h2>
          {!historico.length && <p className="px-2 text-sm text-gray-500">{ocupado ? 'Carregando…' : 'Nenhuma conversa salva.'}</p>}
          {historico.length > 0 && <input type="search" aria-label="Buscar por título" placeholder="Buscar por título"
            className="mb-2 w-full rounded-md border border-gray-200 bg-white px-3 py-2 text-sm focus-visible:outline-purple-600"
            value={busca} onChange={event => setBusca(event.target.value)} />}
          {termo && historico.length > 0 && !conversasVisiveis.length && <p role="status" className="px-2 text-sm text-gray-500">Nenhuma conversa encontrada.</p>}
          <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {conversasVisiveis.map(conversa => (
              <li key={conversa.id} className={`flex items-center gap-1 rounded-lg ${ativa === conversa.id ? 'bg-purple-50 text-purple-900' : 'text-gray-700 hover:bg-white'}`}>
                <button type="button" aria-current={ativa === conversa.id ? 'true' : undefined} title={conversa.titulo}
                  disabled={ocupado} onClick={() => abrirConversa(conversa.id)}
                  className="flex min-w-0 flex-1 items-center gap-2 rounded-md p-2 text-left text-sm outline-offset-[-2px] disabled:opacity-60">
                  <MessageSquare className="size-4 shrink-0" aria-hidden="true" />
                  <span className="truncate">{conversa.titulo}</span>
                </button>
                <Button size="icon" variant="ghost" className="shrink-0 text-gray-500 hover:bg-red-50 hover:text-red-700"
                  aria-label={`Excluir conversa ${conversa.titulo}`} title="Excluir conversa" disabled={ocupado}
                  onClick={() => setParaExcluir(conversa)}>
                  <Trash2 />
                </Button>
              </li>
            ))}
          </ul>
          {mostrandoHistorico && erro && <p role="alert" className="px-2 py-1 text-sm text-red-700 md:hidden">{erro}</p>}
        </aside>

        <div className={`${mostrandoHistorico ? 'hidden' : 'flex'} min-w-0 flex-1 flex-col md:flex`}>
          {conversaAtual && (
            <h2 className="truncate border-b border-gray-100 px-4 py-2.5 text-sm font-medium text-gray-700 sm:px-6" title={conversaAtual.titulo}>
              {conversaAtual.titulo}
            </h2>
          )}
          <div ref={rolagem} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {!mensagens.length && !pendente && !semAcesso && (
              <div className="mx-auto flex h-full max-w-xl flex-col items-center justify-center px-5 py-8 text-center">
                <div className="mb-4 grid size-12 place-items-center rounded-2xl bg-purple-50 text-purple-700">
                  <Bot className="size-6" aria-hidden="true" />
                </div>
                <h2 className="text-xl font-semibold text-gray-900 sm:text-2xl">
                  {nome ? `Olá, ${nome}! Como posso ajudar?` : 'Olá! Como posso ajudar?'}
                </h2>
                <p className="mt-2 text-sm text-gray-600">
                  {exemplosVisiveis.length ? 'Consulte a escala da congregação e prepare sugestões conforme o seu acesso.' : 'Faça uma pergunta ou peça ajuda para escrever, resumir ou organizar suas ideias.'}
                </p>
                {exemplosVisiveis.length > 0 && <div className="mt-4 flex flex-wrap justify-center gap-2">
                  {exemplosVisiveis.map(exemplo => <Button key={exemplo.rotulo} type="button" size="sm" variant="outline"
                    disabled={ocupado} onClick={() => { setRascunho(exemplo.pergunta); campo.current?.focus(); }}>
                    {exemplo.rotulo}
                  </Button>)}
                </div>}
              </div>
            )}
            {(mensagens.length > 0 || pendente) && <ol className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
              {mensagens.map((msg, index) => <Mensagem key={ativa + '-' + index} {...msg} ocupado={ocupado}
                avaliar={avaliar} detalhar={() => { setErro(''); setAvaliando(msg); }}
                editar={editarPergunta} comRascunho={Boolean(rascunho || arquivos.length)} confirmarSubstituicao={confirmarSubstituicao} />)}
              {pendente && <>
                {(pendente.pergunta || pendente.anexos.length > 0) && <Mensagem role="user" content={pendente.pergunta} anexos={pendente.anexos} />}
                <Mensagem role="assistant" content={pendente.resposta}
                  status={pendente.anexos.length || (usarAnexos && ultimaMensagemComAnexos?.anexosReutilizaveis) ? 'Lendo os anexos…' : undefined} />
              </>}
              {!ocupado && !rascunho && !arquivos.length && mensagens.at(-1)?.sugestoes?.length > 0 &&
                <li className="flex flex-wrap gap-2 pl-10" aria-label="Continuar a consulta">
                  {mensagens.at(-1).sugestoes.map(texto => <Button key={texto} type="button" size="sm" variant="outline"
                    onClick={() => editarPergunta(texto)}>{texto}</Button>)}
                </li>}
            </ol>}
          </div>

          <form onSubmit={enviar} className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 sm:px-6 sm:pb-5">
            {erro && <div className="mb-2 flex flex-wrap items-center justify-between gap-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
              <p role="alert">{erro}</p>
              {recusaParaReenviar && <Button type="button" variant="outline" size="sm" className="bg-white" disabled={ocupado}
                onClick={() => enviarMensagem(recusaParaReenviar.pergunta, recusaParaReenviar.id)}>Tentar novamente</Button>}
            </div>}
            {confirmacao && <p role="status" className="mb-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{confirmacao}</p>}
            <div className="rounded-xl border border-gray-300 bg-white p-2 focus-within:ring-2 focus-within:ring-purple-600">
              {arquivos.length > 0 && <>
                <ul aria-label="Arquivos selecionados" className="mb-2 flex max-h-28 flex-wrap gap-1.5 overflow-y-auto px-1">
                  {arquivos.map((arquivo, index) => <li key={index} className="flex min-w-0 max-w-full items-center gap-1.5 rounded-md bg-purple-50 pl-2 text-xs text-purple-900">
                    <Paperclip className="size-3.5 shrink-0" aria-hidden="true" />
                    <span className="truncate" title={arquivo.name}>{arquivo.name}</span>
                    <Button type="button" variant="ghost" size="icon" className="size-7 shrink-0" disabled={ocupado || semAcesso}
                      aria-label={`Remover ${arquivo.name}`} onClick={() => setArquivos(lista => lista.filter((_, posicao) => posicao !== index))}>
                      <X className="size-3.5" aria-hidden="true" />
                    </Button>
                  </li>)}
                </ul>
                <p className="mb-2 px-1 text-xs text-gray-600">Os arquivos serão analisados pela IA. O envio mais recente fica disponível nesta conversa.</p>
              </>}
              {!arquivos.length && !pendente && ultimaMensagemComAnexos && (
                <div className="mb-2 flex flex-wrap items-center justify-between gap-2 px-1 text-xs text-gray-600">
                  {ultimaMensagemComAnexos.anexosReutilizaveis ? (
                    <label className="inline-flex max-w-full items-center gap-2">
                      <input type="checkbox" checked={usarAnexos} disabled={ocupado || semAcesso}
                        onChange={event => setUsarAnexos(event.target.checked)} className="accent-purple-700" />
                      <span className="truncate" title={ultimaMensagemComAnexos.anexos.join(', ')}>Usar anexos da conversa</span>
                    </label>
                  ) : <p>Para reler o anexo antigo, envie o arquivo novamente.</p>}
                  {ultimaMensagemComAnexos.anexosReutilizaveis && podeConsultar(permissoes, 'privilegios') &&
                    ultimaMensagemComAnexos.anexos.filter(nome => /\.pdf$/i.test(nome)).length === 1 && (
                    <Button type="button" size="sm" variant="outline" disabled={ocupado || semAcesso} onClick={abrirImportacao}>
                      Importar escala do PDF
                    </Button>
                  )}
                </div>
              )}
              <div className="flex items-end gap-2">
                <input ref={seletorArquivos} type="file" accept={aceitarAnexos} multiple hidden
                  disabled={ocupado || semAcesso} onChange={adicionarArquivos} />
                <span id="ajuda-anexos" className="sr-only">{ajudaAnexos}</span>
                <Button type="button" size="icon" variant="ghost" className="size-10 shrink-0 text-gray-600 hover:text-purple-700"
                  aria-label="Anexar arquivos" aria-describedby="ajuda-anexos" title={`Anexar arquivos. ${ajudaAnexos}`}
                  disabled={ocupado || semAcesso} onClick={() => seletorArquivos.current?.click()}>
                  <Paperclip aria-hidden="true" />
                </Button>
                <textarea ref={campo} aria-label="Sua mensagem" placeholder="Escreva uma mensagem" rows={2} maxLength={4000}
                  value={rascunho} onChange={event => setRascunho(event.target.value)} disabled={ocupado || semAcesso}
                  onKeyDown={event => {
                    if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                      event.preventDefault();
                      event.currentTarget.form.requestSubmit();
                    }
                  }}
                  className="min-w-0 flex-1 resize-none rounded-md bg-transparent px-2 py-1 text-base text-gray-900 outline-none placeholder:text-gray-500" />
                {pendente?.resposta && !pendente.anexos.length ? <Button type="button" size="icon" variant="outline"
                  className="size-10 shrink-0 rounded-lg" aria-label="Interromper resposta" title="Interromper resposta" onClick={interromperResposta}>
                  <Square className="size-4 fill-current" />
                </Button> : <Button type="submit" size="icon" className="size-10 shrink-0 rounded-lg bg-purple-700 text-white hover:bg-purple-800"
                  aria-label="Enviar mensagem" title="Enviar mensagem" disabled={ocupado || semAcesso || (!rascunho.trim() && !arquivos.length)}>
                  {pendente ? <LoaderCircle className="animate-spin" /> : <Send />}
                </Button>}
              </div>
            </div>
          </form>
        </div>
      </div>
      {paraExcluir && <ConfirmationDialog destructive title="Excluir conversa?" description={paraExcluir.titulo}
        confirmLabel="Excluir" onConfirm={excluirConversa} onCancel={() => setParaExcluir(null)} />}
      {previa?.tipo === 'territorio' && <ConfirmationDialog title="Confirmar alteração de território?"
        description={<span className="block max-h-[50vh] overflow-y-auto whitespace-pre-line">{previa.texto}</span>}
        confirmLabel="Confirmar" onCancel={() => setPrevia(null)} onConfirm={() => confirmarPrevia('/confirmar-campo', [])} />}
      {previa?.tipo === 'campo' && <RevisarCampo previa={previa} onClose={() => setPrevia(null)}
        onConfirm={selecao => confirmarPrevia('/confirmar-campo', selecao)} />}
      {previa?.tipo === 'vida_ministerio' && <RevisarVidaMinisterio previa={previa} onClose={() => setPrevia(null)} onConfirm={confirmarVidaMinisterio} />}
      {previa && !['campo', 'territorio', 'vida_ministerio'].includes(previa.tipo) && <RevisarPrivilegios previa={previa} onClose={() => setPrevia(null)} onConfirm={confirmarPrivilegios} />}
      {importacao && <RevisarImportacao previa={importacao} onClose={() => setImportacao(null)} onConfirm={confirmarImportacao} />}
      {edicaoPrivilegios && <EditarEscalaPrivilegios {...edicaoPrivilegios} onClose={() => setEdicaoPrivilegios(null)} />}
      {avaliando && !semAcesso && <AvaliarResposta mensagem={avaliando} ocupado={ocupado} erro={erro}
        onClose={() => setAvaliando(null)} onSalvar={detalhes => avaliar(avaliando.mensagemId, false, detalhes)} />}
      {isSuperAdmin && painelAberto && <PainelAvaliacoes permissoes={permissoes} onClose={() => setPainelAberto(false)}
        prepararRegra={!rascunho && !arquivos.length && !ultimaMensagemComAnexos?.anexosReutilizaveis && podeConsultar(permissoes, 'regras-vida-ministerio')
          ? texto => {
            setPainelAberto(false);
            setMostrandoHistorico(false);
            editarPergunta('Adicione uma regra para Vida e Ministério:\n' + texto);
          } : null} />}
      {isSuperAdmin && regrasVisiveis && <MinhasRegras regras={regrasVisiveis} onClose={() => setRegrasVisiveis(null)} />}
      {isSuperAdmin && revisarRegras && <RevisarSugestoesRegras onClose={() => setRevisarRegras(false)} />}
    </section>
  );
}

function Mensagem({ role, content, formatos, anexos = [], status = 'Gerando resposta…', substituicao, ocupado, confirmarSubstituicao, editar, comRascunho, mensagemId, util, avaliar, detalhar }) {
  const [copia, setCopia] = useState('');
  async function copiar() {
    try {
      await navigator.clipboard.writeText(textoParaCopiar(content, window.location.origin));
      setCopia('Copiado');
    } catch {
      setCopia('Selecione o texto para copiar.');
    }
  }
  if (role === 'user') {
    return <li className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-md bg-purple-50 px-4 py-3 text-sm text-purple-900">
      <span className="sr-only">Você: </span>
      {anexos.length > 0 && <ul aria-label="Anexos da mensagem" className="space-y-1">
        {anexos.map((nome, index) => <li key={index} className="flex items-start gap-1.5">
          <Paperclip className="mt-0.5 size-4 shrink-0" aria-hidden="true" /><span className="min-w-0 break-all">{nome}</span>
        </li>)}
      </ul>}
      {content && <p className={anexos.length ? 'mt-2' : undefined}>{content}</p>}
      {editar && content && !anexos.length && <button type="button" disabled={ocupado || comRascunho}
        title={comRascunho ? 'Conclua ou limpe o rascunho primeiro' : 'Editar e enviar como nova pergunta'}
        className="ml-auto mt-1 flex items-center gap-1 py-1 text-xs text-purple-700 hover:underline disabled:opacity-50"
        onClick={() => editar(content)}><Pencil className="size-3.5" /> Editar pergunta</button>}
    </li>;
  }

  return (
    <li className="flex items-start gap-2.5 text-sm text-gray-800">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-purple-50 text-purple-700"><Bot className="size-4" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1 break-words pt-1.5">
        <span className="sr-only">Assistente: </span>
        {content ? <MensagemFormatada conteudo={content} /> : <p role="status" className="text-gray-600">{status}</p>}
        {editar && content && <ExportarRelatorio conteudo={content} formatos={formatos} />}
        {editar && content && <div className="mt-2 flex items-center gap-1 text-xs text-gray-600">
          <button type="button" className="mr-2 flex items-center gap-1.5 py-1 hover:text-purple-700"
            onClick={copiar} onBlur={() => setCopia('')}><Copy className="size-3.5" /><span aria-live="polite">{copia || 'Copiar resposta'}</span></button>
          {mensagemId && [true, false].map(valor => {
            const Icone = valor ? ThumbsUp : ThumbsDown;
            const rotulo = valor ? 'Resposta útil' : 'Resposta pouco útil';
            return <button key={rotulo} type="button" disabled={ocupado} aria-label={rotulo} aria-pressed={util === valor}
              title={util === valor ? 'Remover avaliação' : rotulo}
              className="rounded-md p-2 hover:bg-gray-100 aria-pressed:bg-purple-700 aria-pressed:text-white aria-pressed:hover:bg-purple-800"
              onClick={() => !valor && util !== false ? detalhar() : avaliar(mensagemId, util === valor ? null : valor)}><Icone className="size-4" /></button>;
          })}
          {mensagemId && util === false && <button type="button" disabled={ocupado} className="text-purple-700 hover:underline"
            onClick={detalhar}>Editar avaliação</button>}
        </div>}
        {substituicao?.confirmada ? <p role="status" className="mt-3 text-sm font-medium text-green-700">
          Troca confirmada. {substituicao.nome} está na escala.
        </p> : substituicao && <Button type="button" size="sm" className="mt-3 min-h-9 bg-purple-700 text-white hover:bg-purple-800"
          disabled={ocupado} onClick={() => confirmarSubstituicao(substituicao)}>
          {substituicao.excecao ? 'Confirmar troca com exceção' : 'Confirmar troca'}
        </Button>}
      </div>
    </li>
  );
}

export default function AssistentePage() {
  const { user } = useUserSession();
  const permissoes = user?.permissions;
  const isSuperAdmin = user?.isSuperAdmin === true;
  const chave = JSON.stringify([user?.id, isSuperAdmin, permissoes]);
  return <DashboardLayout contentClassName="flex min-h-0 flex-col">
    <Suspense fallback={null}>
      <Chat key={chave} permissoes={permissoes} nome={nomeDeTratamento(user)} isSuperAdmin={isSuperAdmin} />
    </Suspense>
  </DashboardLayout>;
}
