'use client';

import { useEffect, useState } from 'react';
import { Check, LoaderCircle, X } from 'lucide-react';
import { Button } from '@/app/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/app/components/ui/dialog';

async function consultar(url, options) {
  const response = await fetch(url, { cache: 'no-store', ...options });
  const data = await response.json().catch(() => null);
  if (!response.ok) throw new Error(data?.message || 'Não foi possível revisar as sugestões.');
  return data;
}

export default function RevisarSugestoesRegras({ onClose }) {
  const [sugestoes, setSugestoes] = useState([]);
  const [carregando, setCarregando] = useState(true);
  const [ocupada, setOcupada] = useState(null);
  const [erro, setErro] = useState('');
  const [mensagem, setMensagem] = useState('');

  useEffect(() => {
    let ativa = true;
    consultar('/api/admin/assistente?sugestoesRegras=1')
      .then(data => { if (ativa) setSugestoes(data.sugestoes); })
      .catch(error => { if (ativa) setErro(error.message); })
      .finally(() => { if (ativa) setCarregando(false); });
    return () => { ativa = false; };
  }, []);

  async function decidir(sugestao, decisao) {
    setOcupada(sugestao.id);
    setErro('');
    setMensagem('');
    try {
      const data = await consultar('/api/admin/assistente', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ revisarSugestao: { id: sugestao.id, decisao } }),
      });
      setSugestoes(lista => lista.filter(item => item.id !== sugestao.id));
      setMensagem(data.message);
    } catch (error) {
      setErro(error.message);
    } finally {
      setOcupada(null);
    }
  }

  return <Dialog open onOpenChange={aberto => { if (!aberto && !ocupada) onClose(); }}>
    <DialogContent className="flex max-h-[85dvh] w-[calc(100%-2rem)] max-w-2xl flex-col overflow-hidden rounded-xl border-gray-200 bg-white p-4 text-gray-900 sm:p-6">
      <DialogHeader className="shrink-0 pr-8 text-left">
        <DialogTitle>Revisar regras de Vida e Ministério</DialogTitle>
        <DialogDescription>
          Cada regra aprovada será compartilhada com a congregação e usada nas próximas sugestões.
        </DialogDescription>
      </DialogHeader>
      {erro && <p role="alert" className="rounded-md bg-red-50 p-3 text-sm text-red-700">{erro}</p>}
      {mensagem && <p role="status" className="rounded-md bg-green-50 p-3 text-sm text-green-700">{mensagem}</p>}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto">
        {carregando && <p role="status" className="text-sm text-gray-600">Carregando sugestões…</p>}
        {!carregando && !sugestoes.length && !erro && <p className="text-sm text-gray-600">Não há sugestões pendentes.</p>}
        {sugestoes.map(sugestao => <article key={sugestao.id} className="space-y-3 rounded-lg border border-gray-200 p-4">
          <div>
            <p className="whitespace-pre-wrap break-words text-sm font-medium text-gray-900">{sugestao.texto}</p>
            <p className="mt-1 text-xs text-gray-600">Sugerida por {sugestao.solicitante}</p>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button type="button" size="sm" variant="outline" disabled={Boolean(ocupada)}
              onClick={() => decidir(sugestao, 'rejeitar')}>
              {ocupada === sugestao.id ? <LoaderCircle className="animate-spin" /> : <X aria-hidden="true" />}
              Rejeitar
            </Button>
            <Button type="button" size="sm" disabled={Boolean(ocupada)}
              className="bg-purple-700 text-white hover:bg-purple-800"
              onClick={() => decidir(sugestao, 'aprovar')}>
              {ocupada === sugestao.id ? <LoaderCircle className="animate-spin" /> : <Check aria-hidden="true" />}
              Aprovar regra
            </Button>
          </div>
        </article>)}
      </div>
    </DialogContent>
  </Dialog>;
}
