'use client';

import { useId, useRef, useState } from 'react';
import { MAX_FIELD_MAP_BYTES } from '@/app/lib/field-map';

export function FieldMapLinks({ territoryId, map }) {
  if (!map) return null;
  const url = `/api/admin/servico-campo/mapas${territoryId ? `?territorio=${territoryId}` : ''}`;
  return <div className="space-y-1 min-w-0"><p className="text-xs text-gray-500 break-words">{map.nome} · {(map.tamanho / 1024 / 1024).toFixed(2)} MB</p><div className="flex flex-wrap gap-3 text-sm text-purple-700"><a className="underline" href={url} target="_blank" rel="noopener noreferrer">Visualizar mapa</a><a className="underline" href={`${url}${territoryId ? '&' : '?'}download=1`}>Baixar PDF</a></div></div>;
}

export function FieldMapAttachment({ territoryId, map, canEdit, onSaved }) {
  const id = useId();
  const inFlight = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [feedback, setFeedback] = useState('');
  async function upload(event) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || !canEdit || inFlight.current) return;
    setError('');
    setFeedback('');
    if (!/\.pdf$/i.test(file.name.trim())) { setError('Selecione um arquivo com extensão .pdf.'); return; }
    if (!file.size) { setError('O arquivo está vazio. Selecione outro PDF.'); return; }
    if (file.size > MAX_FIELD_MAP_BYTES) { setError('O arquivo ultrapassa 10 MB. Reduza o tamanho do PDF e tente de novo.'); return; }
    inFlight.current = true; setBusy(true);
    try {
      const form = new FormData(); form.append('arquivo', file);
      if (territoryId) form.append('territorio', String(territoryId));
      const response = await fetch('/api/admin/servico-campo/mapas', { method: 'POST', body: form });
      if (response.status === 413) throw new Error('O PDF excede o limite de envio da hospedagem. Reduza o tamanho do arquivo e tente novamente.');
      const result = await response.json().catch(() => null);
      if (!response.ok || !result?.mapa) throw new Error(result?.message || 'Não foi possível confirmar o envio do PDF.');
      await onSaved(result.mapa);
      setFeedback(`PDF salvo: ${result.mapa.nome}`);
    } catch (err) { setError(err.message); }
    finally { inFlight.current = false; setBusy(false); }
  }
  return <div className="space-y-2 min-w-0"><FieldMapLinks territoryId={territoryId} map={map} />{!map && <p className="text-sm text-gray-500">Nenhum PDF anexado.</p>}
    {canEdit && <div><label htmlFor={id} className="block text-sm text-gray-700 mb-1">{busy ? 'Salvando mapa…' : map ? 'Substituir mapa (PDF, até 10 MB)' : 'Adicionar mapa (PDF, até 10 MB)'}</label><input id={id} type="file" accept=".pdf,application/pdf" disabled={busy} onChange={upload} className="block max-w-full text-sm text-gray-600 file:mr-2 file:rounded-md file:border file:border-gray-300 file:bg-white file:px-3 file:py-2 file:text-gray-700 disabled:opacity-50" /></div>}
    {error && <p role="alert" className="text-sm text-red-700">{error}</p>}
    {feedback && <p role="status" className="text-sm text-green-700 break-words">{feedback}</p>}
  </div>;
}

