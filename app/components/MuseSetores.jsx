'use client';

import { useEffect, useRef, useState } from 'react';
import { consultasPessoais, marcarRecurso, recursosMuse } from '@/app/lib/muse-acessos';

const pessoais = Object.keys(consultasPessoais);
const gerais = Object.entries(recursosMuse).filter(([op]) => !pessoais.includes(op));

const botao = 'rounded-lg border px-3 py-2 font-medium disabled:opacity-50';
const principal = botao + ' bg-purple-700 text-white';
const campo = 'w-full min-w-0 rounded-lg border bg-transparent p-2';
const teste = 'Use a ferramenta acesso do Controle de Publicadores agora e me diga se estou conectado e o que posso consultar.';

function formatarCodigo(valor) {
  const caracteres = valor.replace(/[^a-z0-9]/gi, '').toUpperCase().slice(0, 20);
  return caracteres.match(/.{1,4}/g)?.join('-') ?? '';
}

async function consultar(url, dados, signal) {
  const r = await fetch(url, {
    method: dados ? 'POST' : 'GET', cache: 'no-store', signal,
    headers: { 'Content-Type': 'application/json', 'X-Muse-Config': '1' },
    body: dados && JSON.stringify(dados),
  });
  const resultado = await r.json();
  if (!r.ok) throw new Error(resultado.erro || resultado.message || 'Falha ao consultar o Muse.');
  return resultado;
}

export default function MuseSetores({ admin = false }) {
  const url = '/api/admin/muse/' + (admin ? 'setores' : 'meus-setores');
  const [lista, setLista] = useState(null);
  const [aguardando, setAguardando] = useState(false);
  const [eventos, setEventos] = useState(null);
  const [atualizando, setAtualizando] = useState(false);
  async function atualizarDiagnostico() {
    setAtualizando(true);
    try {
      const resultado = await consultar(url + '?diagnostico=1');
      setEventos(resultado.eventos ?? null);
    } catch { setEventos(null); }
    finally { setAtualizando(false); }
  }
  const campoMensagem = useRef(null);
  const mensagem = [
    'Crie um conector personalizado para o servidor MCP remoto do Controle de Publicadores.',
    '',
    'Nome: Controle de Publicadores',
    'Transporte: Streamable HTTP',
    'URL: ' + (lista?.endereco || ''),
    'Autenticação: OAuth',
    '',
    'Se já houver uma conexão, teste a ferramenta acesso antes de pedir uma nova autorização. Se necessário, mostre o link para eu autorizar minha conta no site.',
    'Depois de conectar, use a ferramenta acesso. Mostre a mensagem de boas-vindas completa nesta conversa, explicando tudo o que você pode consultar por mim com um exemplo de pergunta para cada assunto. Não mostre nomes técnicos.',
  ].join('\n');
  const [perfil, setPerfil] = useState(null);
  const [busca, setBusca] = useState('');
  const [codigo, setCodigo] = useState('');
  const codigoInvalido = /[^0-9A-F-]/.test(codigo);

  function digitarCodigo(evento) {
    const input = evento.target;
    const valor = formatarCodigo(input.value);
    const posicao = formatarCodigo(input.value.slice(0, input.selectionStart)).length;
    // Preserve o cursor ao corrigir um grupo ou apagar um hífen automático.
    input.value = valor;
    input.setSelectionRange(posicao, posicao);
    setCodigo(valor);
    setErro('');
    setAviso('');
  }
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const [ocupado, setOcupado] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    consultar(url, null, controller.signal).then(setLista).catch(e => {
      if (!controller.signal.aborted) setErro(e.message);
    });
    return () => controller.abort();
  }, [url]);

  const acompanhar = aguardando || (lista?.conexao && !lista.conexao.verificado_em);
  useEffect(() => {
    if (admin || ocupado) return;
    const controller = new AbortController();
    let timer, emCurso = false, tentativas = 0;
    async function verificar() {
      if (document.hidden || emCurso || controller.signal.aborted) return;
      clearTimeout(timer);
      emCurso = true;
      try {
        const atual = await consultar(url, null, controller.signal);
        if (controller.signal.aborted) return;
        setLista(atual);
        if (atual.conexao) {
          setAguardando(false);
          setAviso('');
        }
      } catch {
        // Uma falha de rede não significa que o usuário foi desconectado.
      } finally {
        emCurso = false;
        if (acompanhar && !controller.signal.aborted && ++tentativas < 12)
          timer = setTimeout(verificar, 5000);
      }
    }
    if (acompanhar) timer = setTimeout(verificar, 4000);
    document.addEventListener('visibilitychange', verificar);
    window.addEventListener('pageshow', verificar);
    return () => {
      clearTimeout(timer);
      controller.abort();
      document.removeEventListener('visibilitychange', verificar);
      window.removeEventListener('pageshow', verificar);
    };
  }, [url, admin, ocupado, acompanhar]);

  async function enviar(dados) {
    setErro('');
    setAviso('');
    setOcupado(true);
    try {
      const resposta = await consultar(url, dados);
      if (dados?.acao === 'desconectar') setAguardando(false);
      if (resposta.codigo) {
        const setor = resposta.setores.find(s => dados.acao === 'criar'
          ? s.nome === dados.nome.trim() : s.id === dados.id);
        setLista({ ...resposta, nomePerfil: setor?.nome });
      } else setLista(resposta);
      setPerfil(null);
      setCodigo('');
      setAviso(!dados ? (admin ? 'Conexões atualizadas.' : resposta.conexao ? '' : 'Aguardando autorização no Muse.') :
        dados.acao === 'desconectar' ? 'Muse desconectado.' : admin ? 'Perfis atualizados.' : 'Perfil ativado nesta conta.');
    } catch (e) { setErro(e.message); }
    finally { setOcupado(false); }
  }

  function editar(item) {
    setBusca('');
    setErro('');
    setAviso('');
    setPerfil(item && { ...item, membros: item.membros.filter(id => lista.pessoas.some(p => p.id === id)) });
  }

  async function copiar() {
    try {
      const titulo = lista.nomePerfil ? 'Muse · Perfil ' + lista.nomePerfil : 'Muse';
      await navigator.clipboard.writeText(titulo + '\n\nNo Controle de Publicadores, abra Minhas configurações → Muse. Cole este código e toque em Ativar perfil.\n\n' + lista.codigo);
      setAviso('Convite copiado.');
    } catch { setErro('Copie o código manualmente.'); }
  }

  return <section className={admin ? 'space-y-4' : 'space-y-3 rounded-xl border border-gray-200 bg-white p-4 text-sm'}>
    <h2 className="text-lg font-semibold">{admin ? 'Perfis por setor' : 'Muse'}</h2>
    {admin && <details className="rounded-lg border p-3" onToggle={e => {
      if (e.currentTarget.open) atualizarDiagnostico();
    }}>
      <summary className="cursor-pointer font-medium">Diagnóstico da conexão</summary>
      <p className="my-2">Últimas etapas recebidas de todas as contas nas últimas 24 horas. Compare pelo horário da tentativa.</p>
      <button type="button" className={botao} disabled={atualizando} onClick={atualizarDiagnostico}>
        {atualizando ? 'Atualizando…' : 'Atualizar diagnóstico'}
      </button>
      {!atualizando && !eventos?.length && <p>{eventos ? 'Nenhuma etapa de autorização registrada.' : 'Diagnóstico indisponível.'}</p>}
      <ul className="divide-y">{eventos?.map((item, i) => <li className="break-words py-2" key={i}>
        <strong>{new Date(item.instante).toLocaleString('pt-BR')} · {item.etapa}</strong>
        <p>{item.resultado}</p>
        {item.origem && <p className="text-xs">{item.origem}</p>}
      </li>)}</ul>
    </details>}
    <p className="text-gray-500">{admin
      ? 'Só as pessoas selecionadas podem ativar o código. As permissões de cada conta e as responsabilidades em Alertas continuam valendo.'
      : 'Ative um perfil com o código recebido do administrador. Você pode adicionar mais de um perfil.'}</p>
    <p>O conector por setor permite apenas consultas. Permissões de edição ficam reservadas para uma etapa futura.</p>
    {!lista && !erro && <p>Carregando perfis…</p>}
    {lista && !admin && <>
      <form className="flex flex-wrap gap-2" onSubmit={e => { e.preventDefault(); enviar({ codigo }); }}>
        <input className={campo + ' flex-1 basis-48'} aria-label="Código de ativação" placeholder="Código de ativação" autoComplete="off"
          value={codigo} onChange={digitarCodigo} autoCapitalize="characters" spellCheck={false}
          aria-invalid={codigoInvalido} aria-describedby="muse-formato" disabled={ocupado} />
        <button className={principal} disabled={ocupado || codigoInvalido || codigo.length !== 24}>Ativar perfil</button>
        <p id="muse-formato" className="w-full text-xs text-gray-500" aria-live="polite">
          {codigoInvalido ? 'Confira o código. Use apenas números de 0 a 9 e letras de A a F.' : 'Digite os 5 grupos de 4 caracteres. Os hífens aparecem automaticamente.'}
        </p>
      </form>
      {!!lista.setores.length && <>
        <div className="flex flex-wrap gap-2">{lista.setores.map(s => <span className="rounded-full bg-purple-100 px-3 py-1 text-purple-900" key={s.id}>{s.nome}</span>)}</div>
        <details><summary className="cursor-pointer">Consultas disponíveis ({lista.consultas.length})</summary>
          <ul className="list-disc pl-5">{lista.consultas.map(op => <li key={op}>{recursosMuse[op]}</li>)}</ul>
        </details>
        {!lista.consultas.length && <p>Peça ao administrador para verificar suas permissões de consulta.</p>}
        {!!lista.consultas.length && !lista.conexao && <div className="space-y-3 rounded-lg border border-purple-300 p-3">
          <h3 className="font-semibold">Conectar ao Muse</h3>
          <p>Cole a mensagem em uma nova conversa no Muse. Abra o link de autorização e confirme sua conta no site. Nunca envie sua senha no chat.</p>
          {lista.endereco ? <>
            <label className="block font-medium">Mensagem para o Muse
              <textarea ref={campoMensagem} readOnly value={mensagem} rows={10}
                className={campo + ' mt-2 block font-normal'} onFocus={e => e.target.select()} />
            </label>
            <button type="button" className={principal} onClick={async () => {
              try {
                await navigator.clipboard.writeText(mensagem);
                setAguardando(true);
                setAviso('Mensagem copiada. Cole no Muse.');
                setErro('');
              } catch {
                campoMensagem.current?.focus();
                campoMensagem.current?.select();
                setAviso('');
                setErro('Não foi possível copiar automaticamente. Use a opção Copiar no texto selecionado.');
              }
            }}>Copiar mensagem para o Muse</button>
          </> : <p>O administrador precisa configurar o endereço público HTTPS.</p>}
          <button type="button" className={botao} disabled={ocupado} onClick={() => enviar()}>Verificar conexão</button>
        </div>}
      </>}
      {lista.conexao && <div className="space-y-3 rounded-xl border p-4">
        <div role="status">
          {!lista.consultas.length ? <strong>Sem consultas habilitadas</strong>
            : lista.conexao.pendente ? <><strong>Autorização salva</strong><p>Volte ao Muse para concluir a conexão.</p></>
            : lista.conexao.verificado_em ? <>
              <strong className="text-base text-green-600">✓ Muse conectado · Conexão testada</strong>
              <p>Última consulta bem-sucedida em {new Date(lista.conexao.verificado_em).toLocaleString('pt-BR')}.</p>
            </> : <><strong>✓ Muse conectado</strong><p>Aguardando a primeira consulta.</p></>}
        </div>
        {!lista.conexao.pendente && <p>{lista.conexao.expira_em ? 'Autorização válida até ' + new Date(lista.conexao.expira_em).toLocaleDateString('pt-BR')
          : 'Conexão sem vencimento. Você ou o super admin pode desconectar a qualquer momento.'}</p>}
        {!!lista.consultas.length && !lista.conexao.verificado_em && <>
          <p>Se o Muse não responder, envie esta mensagem antes de reconectar.</p>
          <blockquote className="border-l-2 border-purple-400 pl-3">{teste}</blockquote>
          <button type="button" className={principal} onClick={async () => {
            try {
              await navigator.clipboard.writeText(teste);
              setAviso('Teste copiado. Cole na conversa do Muse.');
              setErro('');
            } catch { setErro('Selecione e copie a mensagem de teste acima.'); }
          }}>Copiar mensagem de teste</button>
          <button type="button" className={botao} disabled={ocupado} onClick={() => enviar()}>Verificar conexão</button>
        </>}
        <button type="button" className={botao + ' text-red-600'} disabled={ocupado}
          onClick={() => { if (window.confirm('Encerrar o acesso do Muse nesta conta?')) enviar({ acao: 'desconectar' }); }}>Desconectar</button>
      </div>}
    </>}
    {lista && admin && <fieldset disabled={ocupado} className="min-w-0 space-y-3">
      {lista.codigo ? <div className="space-y-3 rounded-xl border border-purple-300 p-4">
        <h3 className="break-words text-base font-semibold">Código de ativação{lista.nomePerfil && ' · ' + lista.nomePerfil}</h3>
        <p>Este código não vence. Ele vale até você renová-lo ou excluir o perfil. Copie agora, pois ele só aparece uma vez.</p>
        <code className="block break-all font-bold">{lista.codigo}</code>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={principal} onClick={copiar}>Copiar convite</button>
          <button type="button" className={botao} onClick={() => { setLista({ ...lista, codigo: null }); setAviso(''); }}>Concluir</button>
        </div>
      </div> : !perfil ? <>
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer font-medium">Conexões individuais ({lista.conexoes.length})</summary>
          <p className="my-2">Desconectar encerra o acesso em todos os setores. Para impedir uma nova autorização, remova a pessoa dos perfis.</p>
          <button type="button" className={botao} onClick={() => enviar()}>Atualizar conexões</button>
          {lista.conexoes.map(p => <div key={p.id} className="flex flex-wrap items-center justify-between gap-2 py-2">
            <span>{p.nome}</span>
            <button type="button" className={botao + ' text-red-600'} onClick={() => {
              if (window.confirm('Desconectar o Muse de ' + p.nome + ' em todos os setores?'))
                enviar({ acao: 'desconectar', id: p.id });
            }}>Desconectar</button>
          </div>)}
        </details>
        <button type="button" className={principal} onClick={() => editar({ nome: '', recursos: [], membros: [], ativos: [] })}>Criar perfil</button>
        {lista.setores.map(s => <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-gray-200 p-4">
          <div className="min-w-0 break-words"><strong>{s.nome}</strong>
            <p>{s.ativos.length} de {s.membros.length} pessoas ativaram · {s.recursos.length} permissões</p>
          </div>
          <div className="flex flex-wrap gap-2">
            <button type="button" className={botao} onClick={() => editar(s)}>Gerenciar</button>
            <button type="button" className={botao} onClick={() => {
              if (window.confirm('Invalidar o código anterior de ' + s.nome + '? Quem já ativou mantém o perfil.'))
                enviar({ acao: 'renovar', id: s.id, revisao: s.revisao });
            }}>Renovar código</button>
          </div>
        </div>)}
      </> : <>
        <label className="block">Nome do perfil
          <input className={campo} maxLength={80} placeholder="Ex. Som e vídeo" value={perfil.nome} onChange={e => setPerfil({ ...perfil, nome: e.target.value })} />
        </label>
        <fieldset className="min-w-0 space-y-3 rounded-xl border border-purple-300 p-4">
          <legend className="px-1 font-semibold">Publicador · Consultas básicas</legend>
          <p>Visão Geral, dados pessoais e saídas de campo do fim de semana para o próprio grupo ou para toda a congregação. Outros perfis ativos podem ampliar o acesso.</p>
          <button type="button" className={botao} onClick={() => {
            if (perfil.recursos.some(op => !pessoais.includes(op)) &&
                !window.confirm('Substituir as permissões deste perfil pelas consultas básicas de publicador?')) return;
            setPerfil({ ...perfil, nome: perfil.nome.trim() || 'Publicador', recursos: pessoais });
          }}>Usar modelo Publicador</button>
          <div className="grid gap-3 sm:grid-cols-2">
            {Object.entries(consultasPessoais).map(([op, nome]) => <label key={op} className="flex items-center gap-2">
              <input type="checkbox" checked={perfil.recursos.includes(op)}
                onChange={e => setPerfil({ ...perfil, recursos: marcarRecurso(perfil.recursos, op, e.target.checked) })} />{nome}
            </label>)}
          </div>
        </fieldset>
        <details className="rounded-lg border p-3">
          <summary className="cursor-pointer font-medium">Congregação e setores ({perfil.recursos.filter(op => !pessoais.includes(op)).length})</summary>
          <div className="mt-2 grid gap-2 sm:grid-cols-2">
            {gerais.map(([op, nome]) => <label key={op} className="flex items-center gap-2 py-1">
              <input type="checkbox" checked={perfil.recursos.includes(op)}
                onChange={e => setPerfil({ ...perfil, recursos: marcarRecurso(perfil.recursos, op, e.target.checked) })} />{nome}
            </label>)}
          </div>
        </details>
        <h3 className="font-medium">Pessoas autorizadas ({perfil.membros.length})</h3>
        <input aria-label="Buscar pessoa" placeholder="Nome ou apelido" className={campo} value={busca} onChange={e => setBusca(e.target.value)} />
        <div className="max-h-56 overflow-auto">
          {lista.pessoas.filter(p => (p.nome + ' ' + (p.apelido || '')).toLowerCase().includes(busca.trim().toLowerCase())).map(p =>
            <label key={p.id} className="flex items-center gap-2 py-2">
              <input type="checkbox" checked={perfil.membros.includes(p.id)} onChange={e => setPerfil({ ...perfil,
                membros: e.target.checked ? [...perfil.membros, p.id] : perfil.membros.filter(id => id !== p.id) })} />
              {p.nome}{perfil.ativos.includes(p.id) && ' · Ativado'}
            </label>)}
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" className={principal} disabled={!perfil.nome.trim() || !perfil.recursos.length}
            onClick={() => {
              const removidos = perfil.ativos.filter(id => !perfil.membros.includes(id));
              if (!removidos.length || window.confirm('Remover este perfil de ' + removidos.length + ' conta(s) que já ativaram?'))
                enviar({ ...perfil, acao: perfil.id ? 'editar' : 'criar' });
            }}>{perfil.id ? 'Salvar alterações' : 'Criar e gerar código'}</button>
          <button type="button" className={botao} onClick={() => editar(null)}>Cancelar</button>
          {perfil.id && <button type="button" className={botao + ' text-red-600'} onClick={() => {
            if (window.confirm('Excluir o perfil ' + perfil.nome + ' e seus vínculos com todas as contas?'))
              enviar({ acao: 'excluir', id: perfil.id, revisao: perfil.revisao });
          }}>Excluir perfil</button>}
        </div>
      </>}
    </fieldset>}
    {erro && <p role="alert" className="text-red-600">{erro}</p>}
    {aviso && <p role="status">{aviso}</p>}
  </section>;
}
