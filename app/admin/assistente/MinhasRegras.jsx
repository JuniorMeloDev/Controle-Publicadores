'use client';

import { useId, useState } from 'react';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/app/components/ui/tabs';

export default function MinhasRegras({ regras, onClose }) {
  const id = useId();
  const [guiaAtiva, setGuiaAtiva] = useState('exclusoes');
  const guias = [
    { id: 'exclusoes', nome: 'Exclusões de publicadores', textos: regras.exclusoes.map(regra => regra.nome) },
    { id: 'mecanicas', nome: 'Privilégios Mecânicos', textos: regras.mecanicas },
    { id: 'vida-ministerio', nome: 'Vida e Ministério', textos: regras.vidaMinisterio },
    { id: 'substituicoes', nome: 'Substituições', textos: regras.substituicoes?.nomes || [] },
    ...regras.setoriais.map(setor => ['vida_ministerio', 'privilegios_mecanicos'].includes(setor.id)
      ? { ...setor, nome: `Orientações de ${setor.nome}` } : setor),
  ];

  function navegarGuias(event) {
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
    const botoes = [...event.currentTarget.querySelectorAll('[role="tab"]')];
    const atual = botoes.indexOf(event.target);
    if (atual === -1) return;
    const proximo = { ArrowLeft: (atual + botoes.length - 1) % botoes.length,
      ArrowRight: (atual + 1) % botoes.length, Home: 0, End: botoes.length - 1 }[event.key];
    event.preventDefault();
    setGuiaAtiva(guias[proximo].id);
    botoes[proximo].focus();
  }

  return <Dialog open onOpenChange={aberto => { if (!aberto) onClose(); }}>
    <DialogContent className="flex max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl flex-col overflow-hidden rounded-xl border-gray-200 bg-white p-4 text-gray-900 sm:p-6">
      <DialogHeader className="shrink-0 pr-8 text-left">
        <DialogTitle>Regras do Assistente</DialogTitle>
        <DialogDescription>Estas regras valem para todas as contas com acesso ao Assistente, conforme a área permitida para cada conta.</DialogDescription>
      </DialogHeader>
      <Tabs value={guiaAtiva} onValueChange={setGuiaAtiva} className="flex min-h-0 flex-1 flex-col">
        <TabsList role="tablist" aria-label="Áreas das regras" onKeyDown={navegarGuias}
          className="grid h-auto max-h-[min(40dvh,15rem)] w-full shrink-0 grid-cols-[repeat(auto-fit,minmax(min(100%,max(8rem,28%)),1fr))] items-stretch gap-1 overflow-y-auto">
          {guias.map(guia => <TabsTrigger key={guia.id} value={guia.id} id={`${id}-tab-${guia.id}`}
            aria-controls={`${id}-painel-${guia.id}`} tabIndex={guiaAtiva === guia.id ? 0 : -1}
            className="min-h-10 min-w-0 whitespace-normal px-2 text-center [overflow-wrap:anywhere] aria-selected:bg-purple-100 aria-selected:text-purple-900">{guia.nome}</TabsTrigger>)}
        </TabsList>
        {guias.map(guia => <TabsContent key={guia.id} value={guia.id} id={`${id}-painel-${guia.id}`}
          aria-labelledby={`${id}-tab-${guia.id}`} tabIndex={0}
          className="mt-3 min-h-0 flex-1 space-y-3 overflow-y-auto rounded-lg border border-gray-200 p-3 sm:p-4">
          {guia.id === 'substituicoes' && guia.textos.length > 0 && <p className="text-sm font-semibold">
            {regras.substituicoes.exclusiva ? 'Lista exclusiva' : 'Ordem de prioridade'}
          </p>}
          {guia.textos.length ? <ul className="list-disc space-y-2 break-words pl-5 text-sm">
            {guia.textos.map((regra, indice) => <li key={indice}>{regra}</li>)}
          </ul> : (guia.id !== 'substituicoes' || !regras.substituicoes?.mesesRecentes) &&
            <p className="text-sm text-gray-600">{guia.id === 'exclusoes' ? 'Nenhuma exclusão salva.' : 'Nenhuma regra salva.'}</p>}
          {guia.id === 'substituicoes' && regras.substituicoes?.mesesRecentes && <p className="text-sm">
            <strong>Vida e Ministério</strong> · Prioriza quem tem mais partes registradas nos últimos {regras.substituicoes.mesesRecentes}
            {regras.substituicoes.mesesRecentes === 1 ? ' mês' : ' meses'}.
          </p>}
          {guia.id === 'vida-ministerio' && <p className="border-t border-gray-200 pt-3 text-sm text-gray-600">
            Envie cada regra pelo chat começando com “Adicione uma regra para Vida e Ministério”. Ela só será aplicada depois que o super admin aprovar a sugestão.
          </p>}
          {!['exclusoes', 'substituicoes', 'vida-ministerio', 'vida_ministerio', 'privilegios_mecanicos'].includes(guia.id) && <p className="border-t border-gray-200 pt-3 text-sm text-gray-600">
            Para acrescentar regras, comece a mensagem com “Adicione uma regra para {guia.nome}”.
          </p>}
          {guia.id === 'servico_campo' && <p className="text-sm text-gray-600">
            Use uma linha por configuração, como “Terça: 09:00 | Paulo César | 1”, “Sábado: 08:30”, “Sexta: inativa” ou “Intervalo mínimo: 10”.
            {' '}A regra “Prioridade dos territórios: 30, 60, 90” define após quantos dias sem conclusão os relatórios indicam atenção, prioridade e urgência. Essas faixas também orientam as novas sugestões de territórios do assistente.
          </p>}
          {guia.id === 'substituicoes' && <div className="space-y-2 border-t border-gray-200 pt-3 text-sm text-gray-600">
            <p>Digite a regra no chat. Para listas de nomes, use o nome chamado do publicador.</p>
            <ul className="space-y-2">
              <li><strong>Priorizar candidatos:</strong> “Priorize para substituições: Ana, Bia”.</li>
              <li><strong>Restringir à lista:</strong> “Use apenas para substituições: Ana, Bia”.</li>
              <li><strong>Priorizar pelo histórico:</strong> “Priorize nas substituições quem mais fez partes nos últimos 3 meses”.</li>
              <li><strong>Remover a lista:</strong> “Limpe a lista de substituições”.</li>
              <li><strong>Remover o critério de histórico:</strong> “Remova a prioridade por histórico nas substituições”.</li>
            </ul>
            <p>O Assistente aplica a lista depois de verificar as regras e a disponibilidade para a designação.</p>
          </div>}
        </TabsContent>)}
      </Tabs>
    </DialogContent>
  </Dialog>;
}
