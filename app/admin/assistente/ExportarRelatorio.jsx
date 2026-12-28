'use client';

import { useState } from 'react';
import { Download, LoaderCircle } from 'lucide-react';
import { Button } from '@/app/components/ui/button';

export default function ExportarRelatorio({ conteudo, formatos }) {
  const [gerando, setGerando] = useState('');
  const [erro, setErro] = useState('');
  if (!formatos?.length && !/^\|.*\|\s*\n\|\s*---/m.test(conteudo)) return null;

  async function baixar(formato) {
    setGerando(formato);
    setErro('');
    try {
      const { baixarRelatorio } = await import('@/app/lib/assistente/arquivo-relatorio');
      await baixarRelatorio(conteudo, formato);
    } catch {
      setErro('Não foi possível gerar o arquivo. Tente novamente.');
    } finally {
      setGerando('');
    }
  }

  const botoes = <div className="mt-2 flex flex-wrap gap-2">
    {(formatos?.length ? formatos : ['pdf', 'xlsx']).map(formato => (
      <Button key={formato} type="button" size="sm" variant="outline" disabled={!!gerando} onClick={() => baixar(formato)}>
        {gerando === formato ? <LoaderCircle className="mr-1 size-4 animate-spin" /> : <Download className="mr-1 size-4" />}
        {gerando === formato ? 'Gerando…' : formato === 'pdf' ? 'Baixar PDF' : 'Baixar Excel (.xlsx)'}
      </Button>
    ))}
    {erro && <p role="alert" className="w-full text-red-700">{erro}</p>}
  </div>;
  if (formatos?.length) return botoes;
  return <details className="mt-3 text-xs">
    <summary className="w-fit cursor-pointer text-purple-700">Exportar esta resposta</summary>
    {botoes}
  </details>;
}
