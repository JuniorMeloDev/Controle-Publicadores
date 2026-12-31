'use client';

import { escoposTerritorio } from '@/app/lib/muse';
import { useState } from 'react';
import { ChevronDown, Search, Users } from 'lucide-react';
import { recursosMuse } from '@/app/lib/muse-acessos';
import { REFUSAL_ASSIGNMENT_TYPES } from '@/app/lib/assignment-refusal-responsibles';

const normalizar = valor => valor.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const botao = 'rounded-lg border px-3 py-2 text-sm font-medium disabled:opacity-50';

async function requisitar(dados) {
  const r = await fetch('/api/admin/muse/acessos', {
    method: dados ? 'PUT' : 'GET', cache: 'no-store',
    headers: { 'Content-Type': 'application/json', 'X-Muse-Config': '1' },
    body: dados && JSON.stringify(dados),
  });
  const resultado = await r.json();
  if (!r.ok) throw new Error(resultado.erro || resultado.message || 'Falha ao consultar acessos.');
  return resultado;
}

export default function MuseAccessPanel() {
  const [aberto, setAberto] = useState(false);
  const [perfis, setPerfis] = useState([]);
  const [busca, setBusca] = useState('');
  const [id, setId] = useState(null);
  const [marcados, setMarcados] = useState([]);
  const [ocupado, setOcupado] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');
  const perfil = perfis.find(p => p.id === id);
  const planejados = perfis.filter(p => p.salvos.length).length;
  const visiveis = perfis.filter(p => normalizar(p.nome + ' ' + (p.apelido || '')).includes(normalizar(busca)));
  const alterado = perfil && (perfil.salvos.length !== marcados.length || marcados.some(item => !perfil.salvos.includes(item)));

  function selecionar(p) {
    setId(p?.id ?? null);
    setMarcados(p?.salvos.filter(op => p.disponiveis.includes(op)) ?? []);
    setErro('');
    setAviso('');
  }

  async function carregar() {
    setOcupado(true);
    setBusca('');
    selecionar(null);
    try {
      const resultado = await requisitar();
      setPerfis(resultado.perfis);
    } catch (e) { setErro(e.message); }
    finally { setOcupado(false); }
  }

  function marcar(op, valor) {
    const lista = new Set(marcados);
    if (valor) {
      lista.add(op);
      if (escoposTerritorio.includes(op)) lista.add('territorios_campo');
      if (op === 'editar_campo') lista.add('agenda_campo');
      if (op === 'gravar_vida_ministerio') lista.add('sugerir_vida_ministerio');
      if (op.startsWith('substituir:')) lista.add(op.replace('substituir:', 'sugerir:'));
    } else {
      lista.delete(op);
      if (op === 'territorios_campo') escoposTerritorio.forEach(item => lista.delete(item));
      if (op === 'agenda_campo') lista.delete('editar_campo');
      if (op === 'sugerir_vida_ministerio') lista.delete('gravar_vida_ministerio');
      if (op.startsWith('sugerir:')) lista.delete(op.replace('sugerir:', 'substituir:'));
    }
    setMarcados([...lista]);
    setAviso('');
  }

  async function salvar() {
    setOcupado(true);
    setErro('');
    try {
      const resultado = await requisitar({ id, recursos: marcados, revisao: perfil.revisao });
      setPerfis(lista => lista.map(p => p.id === id ? resultado.perfil : p));
      selecionar(resultado.perfil);
      setAviso('Planejamento salvo. A conta continua sem conexão com o Muse.');
    } catch (e) { setErro(e.message); }
    finally { setOcupado(false); }
  }

  return <section className="rounded-xl border">
    <button type="button" aria-expanded={aberto} disabled={ocupado} className="flex w-full items-center gap-3 p-4 text-left"
      onClick={() => { if (!aberto && !perfis.length) carregar(); setAberto(!aberto); }}>
      <Users size={19} className="text-purple-600" />
      <span className="flex-1 font-semibold">Acessos ao Muse</span>
      <span className="text-xs font-medium">Piloto fechado</span>
      <ChevronDown size={18} className={aberto ? 'rotate-180' : ''} />
    </button>
    {aberto && <div className="space-y-4 border-t p-4">
      <p>Planeje o acesso dos demais publicadores. Só a sua conta pode conectar o Muse durante o piloto. Salvar aqui não cria chaves nem altera as permissões do aplicativo.</p>
      <div className="grid min-w-0 gap-4 lg:grid-cols-[minmax(220px,1fr)_2fr]">
        <div className="min-w-0 space-y-2">
          <label className="flex items-center gap-2 rounded-lg border px-3">
            <Search size={16} /><input aria-label="Buscar publicador" placeholder="Nome ou apelido" className="min-w-0 flex-1 bg-transparent" value={busca} onChange={e => setBusca(e.target.value)} />
          </label>
          <div className="flex items-center justify-between text-xs">
            <span>{planejados} com planejamento</span>
            <button type="button" disabled={ocupado || alterado} onClick={carregar} className="underline disabled:opacity-50">Recarregar</button>
          </div>
          <div className="max-h-72 divide-y overflow-auto rounded-lg border">
            {visiveis.map(p => <button key={p.id} type="button" disabled={ocupado || (alterado && p.id !== id)}
              aria-pressed={p.id === id} onClick={() => { if (p.id !== id) selecionar(p); }}
              className="block w-full p-3 text-left hover:bg-purple-500/10 aria-pressed:bg-purple-500/15 disabled:opacity-50">
              <span className="block break-words font-medium">{p.nome}</span>
              <span className="text-xs">{p.salvos.length ? 'Planejado' : p.disponiveis.length ? 'Sem seleção' : 'Sem permissões compatíveis'}</span>
            </button>)}
            {!visiveis.length && <p className="p-3">{ocupado ? 'Carregando…' : 'Nenhum publicador encontrado.'}</p>}
          </div>
        </div>
        {!perfil ? <p className="rounded-lg border border-dashed p-5">Selecione um publicador para conferir os recursos disponíveis.</p> :
          <div className="min-w-0 space-y-3">
            <h4 className="font-semibold">{perfil.nome}</h4>
            <p>{perfil.areas.length ? 'Responsável por ' + perfil.areas.map(area => REFUSAL_ASSIGNMENT_TYPES[area]).join(', ') : 'Sem área atribuída em Alertas.'}</p>
            <p className="text-xs">Opções bloqueadas dependem da Gestão de Acessos e dos responsáveis por recusas em Configurações → Alertas.</p>
            {perfil.salvos.some(op => !perfil.disponiveis.includes(op)) && <p role="alert">Há permissões que deixaram de estar disponíveis. Salve para removê-las do planejamento.</p>}
            <fieldset className="grid gap-2 sm:grid-cols-2" disabled={ocupado}>
              <legend className="sr-only">Recursos planejados</legend>
              {Object.entries(recursosMuse).map(([op, label]) => <label key={op} className="flex items-center gap-2 rounded-lg border p-3 has-[:disabled]:opacity-50">
                <input type="checkbox" className="accent-purple-700" disabled={!perfil.disponiveis.includes(op)}
                  checked={marcados.includes(op)} onChange={e => marcar(op, e.target.checked)} />{label}
              </label>)}
            </fieldset>
            <div className="flex flex-wrap gap-2">
              <button type="button" className={botao + ' bg-purple-700 text-white'} disabled={ocupado || !alterado} onClick={salvar}>Salvar planejamento</button>
              <button type="button" className={botao} disabled={ocupado || !marcados.length} onClick={() => { setMarcados([]); setAviso(''); }}>Desmarcar tudo</button>
              {alterado && <button type="button" className={botao} disabled={ocupado} onClick={() => selecionar(null)}>Cancelar</button>}
            </div>
          </div>}
      </div>
      {erro && <p role="alert" className="text-red-600">{erro}</p>}
      {aviso && <p role="status">{aviso}</p>}
    </div>}
  </section>;
}
