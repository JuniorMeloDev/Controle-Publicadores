'use client';

import { useEffect, useRef, useState } from 'react';
import { Bot, History, ListChecks, LoaderCircle, MessageSquare, Plus, Send, Trash2 } from 'lucide-react';
import { DashboardLayout } from '@/app/components/DashboardLayout';
import { useUserSession } from '@/app/components/UserSessionProvider';
import { Button } from '@/app/components/ui/button';
import { ConfirmationDialog } from '@/app/components/ui/confirmation-dialog';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { podeConsultar } from '@/app/lib/assistente/politica';
import { nomeDeTratamento } from '@/app/lib/assistente/personalizacao';
import MensagemFormatada from './MensagemFormatada';
import RevisarPrivilegios from './RevisarPrivilegios';

const api = '/api/admin/assistente';
const exemplos = [
  { acao: 'designacoes', rotulo: 'Consultar designações', pergunta: 'Quais são as próximas designações de ' },
  { acao: 'vida_ministerio', rotulo: 'Simular Vida e Ministério', pergunta: 'Simule as designações de Vida e Ministério da próxima semana.' },
  { acao: 'confirmacoes', rotulo: 'Ver confirmações pendentes', pergunta: 'Quem ainda não respondeu esta semana?' },
  { acao: 'privilegios', rotulo: 'Preparar a escala', pergunta: 'Monte a prévia dos privilégios da próxima semana.' },
  { acao: 'substitutos', rotulo: 'Encontrar substitutos', pergunta: 'Quem pode substituir no privilégio de ' },
];

async function consultar(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  if (response.ok) return response;
  const data = await response.json().catch(() => null);
  const error = new Error(data?.message || 'Não foi possível acessar o Assistente.');
  error.status = response.status;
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

function Chat({ permissoes, nome }) {
  const [historico, setHistorico] = useState([]);
  const [ativa, setAtiva] = useState(null);
  const [mensagens, setMensagens] = useState([]);
  const [rascunho, setRascunho] = useState('');
  const [pendente, setPendente] = useState(null);
  const [ocupado, setOcupado] = useState(true);
  const [mostrandoHistorico, setMostrandoHistorico] = useState(false);
  const [paraExcluir, setParaExcluir] = useState(null);
  const [previa, setPrevia] = useState(null);
  const [regrasVisiveis, setRegrasVisiveis] = useState(null);
  const [confirmacao, setConfirmacao] = useState('');
  const [erro, setErro] = useState('');
  const [semAcesso, setSemAcesso] = useState(false);
  const operacao = useRef(null);
  const rolagem = useRef(null);
  const campo = useRef(null);
  const exemplosVisiveis = exemplos.filter(({ acao }) => podeConsultar(permissoes, acao));

  function mostrarErro(error) {
    setErro(error.message);
    if ([401, 403].includes(error.status)) {
      setSemAcesso(true);
      setHistorico([]);
      setMensagens([]);
      setAtiva(null);
      setRascunho('');
      setParaExcluir(null);
      setPrevia(null);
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
  }, [mensagens, pendente]);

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

  function enviar(event) {
    event.preventDefault();
    const pergunta = rascunho.trim();
    if (!pergunta) return;

    return executar(async signal => {
      setPendente({ pergunta, resposta: '' });
      setRascunho('');
      const response = await consultar(api, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ conversaId: ativa, mensagem: pergunta }),
        signal,
      });
      let resposta = '';
      const { conversa, previa: novaPrevia } = await lerResposta(response, trecho => {
        resposta += trecho;
        if (!signal.aborted) setPendente({ pergunta, resposta });
      });
      if (signal.aborted) return;
      setAtiva(conversa.id);
      setHistorico(lista => [conversa, ...lista.filter(item => item.id !== conversa.id)]);
      setMensagens(lista => [...lista, { role: 'user', content: pergunta }, { role: 'assistant', content: resposta }]);
      if (novaPrevia) setPrevia(novaPrevia);
    }, error => {
      if (![401, 403].includes(error.status)) setRascunho(pergunta);
      mostrarErro(error);
    });
  }

  function confirmarPrivilegios(alteracoes) {
    return executar(async signal => {
      const response = await consultar(api + '/confirmar-privilegios', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ comprovante: previa.comprovante, alteracoes }), signal,
      });
      const data = await response.json();
      if (signal.aborted) return;
      setPrevia(null);
      setConfirmacao(data.message);
    }, error => { throw error; });
  }

  function abrirRegras() {
    return executar(async signal => {
      const response = await consultar(api + '?regras=1', { signal });
      const { regras, mecanicas } = await response.json();
      if (!signal.aborted) setRegrasVisiveis({ exclusoes: regras || [], mecanicas: mecanicas || [] });
    }, error => setErro(error.message));
  }

  const conversaAtual = historico.find(conversa => conversa.id === ativa);

  return (
    <section className="mx-auto flex min-h-0 w-full max-w-7xl flex-1 flex-col overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
      <header className="flex shrink-0 items-center justify-between gap-2 border-b border-gray-200 px-4 py-3 sm:px-6">
        <h1 className="flex items-center gap-2 text-base font-semibold text-gray-900 sm:text-lg">
          <Bot className="size-5 text-purple-700" aria-hidden="true" /> Assistente
        </h1>
        <div className="flex items-center gap-1">
          {podeConsultar(permissoes, 'regras') && <Button type="button" size="sm" variant="outline"
            disabled={ocupado || semAcesso} onClick={abrirRegras}>
            <ListChecks aria-hidden="true" /> Minhas regras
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
          <ul className="min-h-0 flex-1 space-y-1 overflow-y-auto">
            {historico.map(conversa => (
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
                  {exemplosVisiveis.map(exemplo => <Button key={exemplo.acao} type="button" size="sm" variant="outline"
                    disabled={ocupado} onClick={() => { setRascunho(exemplo.pergunta); campo.current?.focus(); }}>
                    {exemplo.rotulo}
                  </Button>)}
                </div>}
              </div>
            )}
            {(mensagens.length > 0 || pendente) && <ol className="mx-auto max-w-3xl space-y-6 px-4 py-6 sm:px-6">
              {mensagens.map((msg, index) => <Mensagem key={index} {...msg} />)}
              {pendente && <>
                <Mensagem role="user" content={pendente.pergunta} />
                <Mensagem role="assistant" content={pendente.resposta} />
              </>}
            </ol>}
          </div>

          <form onSubmit={enviar} className="mx-auto w-full max-w-3xl shrink-0 px-3 pb-3 sm:px-6 sm:pb-5">
            {erro && <p role="alert" className="mb-2 rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">{erro}</p>}
            {confirmacao && <p role="status" className="mb-2 rounded-md bg-green-50 px-3 py-2 text-sm text-green-700">{confirmacao}</p>}
            <div className="flex items-end gap-2 rounded-xl border border-gray-300 bg-white p-2 focus-within:ring-2 focus-within:ring-purple-600">
              <textarea ref={campo} aria-label="Sua mensagem" placeholder="Escreva uma mensagem" rows={2} maxLength={4000}
                value={rascunho} onChange={event => setRascunho(event.target.value)} disabled={ocupado || semAcesso}
                onKeyDown={event => {
                  if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing) {
                    event.preventDefault();
                    event.currentTarget.form.requestSubmit();
                  }
                }}
                className="min-w-0 flex-1 resize-none rounded-md bg-transparent px-2 py-1 text-base text-gray-900 outline-none placeholder:text-gray-500" />
              <Button type="submit" size="icon" className="size-10 shrink-0 rounded-lg bg-purple-700 text-white hover:bg-purple-800"
                aria-label="Enviar mensagem" title="Enviar mensagem" disabled={ocupado || semAcesso || !rascunho.trim()}>
                {pendente ? <LoaderCircle className="animate-spin" /> : <Send />}
              </Button>
            </div>
          </form>
        </div>
      </div>
      {paraExcluir && <ConfirmationDialog destructive title="Excluir conversa?" description={paraExcluir.titulo}
        confirmLabel="Excluir" onConfirm={excluirConversa} onCancel={() => setParaExcluir(null)} />}
      {previa && <RevisarPrivilegios previa={previa} onClose={() => setPrevia(null)} onConfirm={confirmarPrivilegios} />}
      {regrasVisiveis && <Dialog open onOpenChange={aberto => { if (!aberto) setRegrasVisiveis(null); }}>
        <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] overflow-y-auto rounded-xl border-gray-200 bg-white text-gray-900">
          <DialogHeader>
            <DialogTitle>Minhas regras</DialogTitle>
            <DialogDescription className="text-gray-600">Regras que o Assistente aplica às sugestões da sua conta.</DialogDescription>
          </DialogHeader>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Exclusões de publicadores</h3>
            {regrasVisiveis.exclusoes.length ? <ul className="divide-y divide-gray-200">
              {regrasVisiveis.exclusoes.map(regra => <li key={regra.id} className="py-2 text-sm">{regra.nome}</li>)}
            </ul> : <p className="text-sm text-gray-600">Nenhuma exclusão salva.</p>}
          </div>
          <div>
            <h3 className="mb-2 text-sm font-semibold">Privilégios Mecânicos</h3>
            {regrasVisiveis.mecanicas.length ? <ul className="list-disc space-y-1 pl-5 text-sm">
              {regrasVisiveis.mecanicas.map((regra, indice) => <li key={indice}>{regra}</li>)}
            </ul> : <p className="text-sm text-gray-600">Nenhum bloco de regras salvo.</p>}
            <p className="mt-2 text-sm text-gray-600">Para cadastrar ou atualizar, envie o bloco completo no chat com o título “Insira estas regras para Privilégios Mecânicos”.</p>
          </div>
        </DialogContent>
      </Dialog>}
    </section>
  );
}

function Mensagem({ role, content }) {
  if (role === 'user') {
    return <li className="ml-auto w-fit max-w-[90%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-md bg-purple-50 px-4 py-3 text-sm text-purple-900">
      <span className="sr-only">Você: </span>{content}
    </li>;
  }

  return (
    <li className="flex items-start gap-2.5 text-sm text-gray-800">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-purple-50 text-purple-700"><Bot className="size-4" aria-hidden="true" /></span>
      <div className="min-w-0 flex-1 break-words pt-1.5">
        <span className="sr-only">Assistente: </span>
        {content ? <MensagemFormatada conteudo={content} /> : <p role="status" className="text-gray-600">Gerando resposta…</p>}
      </div>
    </li>
  );
}

export default function AssistentePage() {
  const { user } = useUserSession();
  const permissoes = user?.permissions;
  const chave = [user?.id, ...exemplos.map(({ acao }) => podeConsultar(permissoes, acao))].join(':');
  return <DashboardLayout contentClassName="flex min-h-0 flex-col"><Chat key={chave} permissoes={permissoes} nome={nomeDeTratamento(user)} /></DashboardLayout>;
}
