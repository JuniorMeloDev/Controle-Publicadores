'use client';

import { useEffect, useState } from 'react';
import { MechanicalWeekModal } from '@/app/components/designacoes/MechanicalWeekModal';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { formatDateBR } from '@/app/lib/date-format';
import { addCalendarDays, calendarWeekStart } from '@/app/lib/meeting-calendar';

export default function EditarEscalaPrivilegios({ inicio, fim, onClose }) {
  const [dados, setDados] = useState(null);
  const [erro, setErro] = useState('');
  const [tentativa, setTentativa] = useState(0);
  const [reuniaoId, setReuniaoId] = useState(null);
  const [atribuicoes, setAtribuicoes] = useState({});

  useEffect(() => {
    const controller = new AbortController();
    async function carregar() {
      try {
        const params = new URLSearchParams({ editarPrivilegios: '1', inicio, fim });
        const response = await fetch(`/api/admin/assistente?${params}`, { cache: 'no-store', signal: controller.signal });
        const data = await response.json();
        if (!response.ok) throw new Error(data.message || 'Não foi possível carregar a escala.');
        if (controller.signal.aborted) return;
        const salvas = {};
        const pessoas = new Map(data.publicadores.map(pessoa => [pessoa.id, pessoa]));
        for (const atribuicao of data.atribuicoes) {
          salvas[atribuicao.reuniao_id] ||= {};
          salvas[atribuicao.reuniao_id][atribuicao.privilegio_tipo_id] = atribuicao.publicador_id;
          if (!pessoas.has(atribuicao.publicador_id)) {
            pessoas.set(atribuicao.publicador_id, { id: atribuicao.publicador_id, nome_chamado: atribuicao.nome_chamado, nome_completo: atribuicao.nome_completo });
          }
        }
        setAtribuicoes(salvas);
        setReuniaoId(data.reunioes[0]?.id);
        setDados({ ...data, publicadores: [...pessoas.values()] });
      } catch (error) {
        if (!controller.signal.aborted) setErro(error.message);
      }
    }
    carregar();
    return () => controller.abort();
  }, [inicio, fim, tentativa]);

  function atualizar(rows) {
    setAtribuicoes(anteriores => {
      const atualizadas = { ...anteriores };
      for (const row of rows) {
        atualizadas[row.reuniao_id] = { ...atualizadas[row.reuniao_id] };
        for (const atribuicao of row.assignments) atualizadas[row.reuniao_id][atribuicao.tipo_id] = atribuicao.publicador_id;
      }
      return atualizadas;
    });
    window.dispatchEvent(new Event('designacoes-atualizadas'));
  }

  const reuniao = dados?.reunioes.find(item => item.id === reuniaoId);
  if (reuniao) {
    const start = calendarWeekStart(reuniao.data);
    return <MechanicalWeekModal key={reuniao.id} week={{ start, end: addCalendarDays(start, 6), meetings: [reuniao] }}
      types={dados.tipos} publishers={dados.publicadores} savedAssignments={atribuicoes} canEdit onClose={onClose} onSaved={atualizar}
      navegarReunioes={{ reunioes: dados.reunioes, selecionar: setReuniaoId }} />;
  }

  return (
    <Dialog open onOpenChange={open => { if (!open) onClose(); }}>
      <DialogContent className="w-[calc(100%-2rem)] rounded-xl border-gray-200 bg-white text-gray-900">
        <DialogHeader>
          <DialogTitle>Editar Privilégios Mecânicos</DialogTitle>
          <DialogDescription>{formatDateBR(inicio)} a {formatDateBR(fim)}</DialogDescription>
        </DialogHeader>
        {erro ? <p role="alert" className="text-sm text-red-700">{erro}</p>
          : <p role="status" className="text-sm text-gray-600">{dados ? 'Nenhuma reunião ativa cadastrada nesse período.' : 'Carregando a escala…'}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Fechar</Button>
          {erro && <Button onClick={() => { setErro(''); setTentativa(numero => numero + 1); }}>Tentar novamente</Button>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
