'use client';

import { useEffect, useState } from 'react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';

const api = '/api/admin/estudantes';

export default function EstudantesDialog({ podeEditar, onClose, onConverter }) {
  const [estudantes, setEstudantes] = useState(null);
  const [nomeCompleto, setNomeCompleto] = useState('');
  const [nomeChamado, setNomeChamado] = useState('');
  const [salvando, setSalvando] = useState(false);
  const [erro, setErro] = useState('');
  const [aviso, setAviso] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    (async () => {
      try {
        const resposta = await fetch(api, { cache: 'no-store', signal: controller.signal });
        const dados = await resposta.json();
        if (!resposta.ok) throw new Error(dados.message || 'Não foi possível carregar os estudantes.');
        setEstudantes(dados);
      } catch (error) {
        if (!controller.signal.aborted) setErro(error.message);
      }
    })();
    return () => controller.abort();
  }, []);

  async function cadastrar(event) {
    event.preventDefault();
    setSalvando(true);
    setErro('');
    setAviso('');
    try {
      const resposta = await fetch(api, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ nome_completo: nomeCompleto, nome_chamado: nomeChamado }),
      });
      const dados = await resposta.json();
      if (!resposta.ok) throw new Error(dados.message || 'Não foi possível cadastrar o estudante.');
      setEstudantes(atuais => [...(atuais || []), dados].sort((a, b) => a.nome_completo.localeCompare(b.nome_completo, 'pt-BR')));
      setNomeCompleto('');
      setNomeChamado('');
      setAviso('Estudante cadastrado.');
    } catch (error) {
      setErro(error.message);
    } finally {
      setSalvando(false);
    }
  }

  const inputClass = 'min-h-10 w-full rounded-md border border-gray-300 bg-white px-3 text-sm text-gray-900 focus-visible:outline-2 focus-visible:outline-purple-600';
  return <Dialog open onOpenChange={aberto => { if (!aberto && !salvando) onClose(); }}>
    <DialogContent className="max-h-[85dvh] w-[calc(100%-2rem)] max-w-lg overflow-y-auto rounded-xl border-gray-200 bg-white text-gray-900">
      <DialogHeader className="pr-6 text-left">
        <DialogTitle>Estudantes</DialogTitle>
        <DialogDescription>Use este cadastro para as partes de estudante em Vida e Ministério.</DialogDescription>
      </DialogHeader>
      {podeEditar && <form onSubmit={cadastrar} className="grid gap-3 border-b border-gray-200 pb-4">
        <label className="grid gap-1 text-sm">Nome completo
          <input className={inputClass} value={nomeCompleto} onChange={event => setNomeCompleto(event.target.value)} required maxLength={255} disabled={salvando} />
        </label>
        <label className="grid gap-1 text-sm">Nome chamado
          <input className={inputClass} value={nomeChamado} onChange={event => setNomeChamado(event.target.value)} required maxLength={255} disabled={salvando} />
        </label>
        <Button type="submit" className="justify-self-start bg-purple-700 text-white hover:bg-purple-800"
          disabled={salvando || !estudantes || !nomeCompleto.trim() || !nomeChamado.trim()}>
          {salvando ? 'Cadastrando…' : 'Cadastrar estudante'}
        </Button>
      </form>}
      {erro && <p role="alert" className="text-sm text-red-700">{erro}</p>}
      {aviso && <p role="status" className="text-sm text-gray-700">{aviso}</p>}
      {!estudantes && !erro && <p role="status" className="text-sm text-gray-600">Carregando estudantes…</p>}
      {estudantes?.length === 0 && <p className="text-sm text-gray-600">Nenhum estudante cadastrado.</p>}
      {!!estudantes?.length && <ul className="divide-y divide-gray-200">
        {estudantes.map(estudante => <li key={estudante.id} className="flex flex-wrap items-center justify-between gap-2 py-3">
          <div className="min-w-0 break-words">
            <p className="text-sm font-medium">{estudante.nome_completo}</p>
            {estudante.nome_chamado !== estudante.nome_completo && <p className="text-sm text-gray-600">{estudante.nome_chamado}</p>}
          </div>
          {podeEditar && <Button type="button" size="sm" variant="outline" disabled={salvando} onClick={() => onConverter(estudante)}>
            Converter em publicador
          </Button>}
        </li>)}
      </ul>}
    </DialogContent>
  </Dialog>;
}
