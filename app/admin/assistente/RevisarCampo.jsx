'use client';

import { useState } from 'react';
import { FieldBatchDialog, BatchField, fieldControl } from '@/app/components/designacoes/FieldBatchDialog';
import { FIELD_MODES, fieldOutingTerritorySummary } from '@/app/lib/field-service';
import { formatDateBR } from '@/app/lib/date-format';

export default function RevisarCampo({ previa, onClose, onConfirm }) {
  const [dirigentes, setDirigentes] = useState(() => previa.rows.map(row => row.dirigente_publicador_id));
  const [selecionadas, setSelecionadas] = useState(() => previa.rows.map(row =>
    Boolean(row.dirigente_publicador_id) && (row.modalidade !== 'territorio' || row.territorios.length > 0)));
  const selecao = selecionadas.flatMap((marcada, indice) => marcada ? [{ indice, dirigente: dirigentes[indice] }] : []);
  const semTerritorio = previa.rows.filter(row => row.modalidade === 'territorio' && !row.territorios.length).length;
  return <FieldBatchDialog title="Revisar programação de campo"
    description={`Escolha as saídas e confira seus dirigentes. O intervalo entre usos de um território é de ${previa.intervalo} dias.`}
    onClose={onClose} onSave={() => onConfirm(selecao)} saveLabel="Salvar na agenda"
    disabled={!selecao.length || selecao.some(item => !item.dirigente)}>
    {previa.territorios.length > 0 && previa.inicioCobertura && <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">Critérios e histórico dos territórios sugeridos ({previa.territorios.length})</summary>
      <p className="mt-2">
        Entre os territórios permitidos, têm preferência os que têm menos reservas de hoje até o fim da programação.
        A seguir vêm os sem histórico, urgentes, prioritários, em atenção e recentes.
      </p>
      <p className="mt-2">
        Na mesma faixa, têm preferência os que tiveram menos conclusões de {formatDateBR(previa.inicioCobertura)} a {formatDateBR(previa.fimCobertura)}.
        Em caso de empate, o assistente considera um registro de “Não trabalhado” após a última conclusão e depois a conclusão mais antiga.
      </p>
      <ul className="mt-3 divide-y">
        {previa.territorios.map(t => <li key={t.id} className="py-2">
          <strong>Território {t.numero} · {t.faixa}</strong>
          <p>{t.total === 1 ? '1 conclusão' : `${t.total} conclusões`} no período
            {t.ultima && ` · Última em ${formatDateBR(t.ultima)}`}
            {t.semTrabalho && ` · Não trabalhado em ${formatDateBR(t.semTrabalho)}`}</p>
        </li>)}
      </ul>
    </details>}
    {semTerritorio > 0 && <p className="text-sm">
      {semTerritorio === 1 ? 'Uma saída ficou' : `${semTerritorio} saídas ficaram`} sem sugestão de território. A disponibilidade considera as pendências, as reservas e o intervalo entre usos.
    </p>}
    {previa.avisos.length > 0 && <details className="rounded-md bg-amber-50 p-3 text-sm text-amber-900">
      <summary className="cursor-pointer">{previa.avisos.length} aviso(s) da programação</summary>
      <ul className="mt-2 list-disc space-y-1 pl-5">{previa.avisos.map((texto, i) => <li key={i}>{texto}</li>)}</ul>
    </details>}
    {previa.rows.map((row, indice) => {
      const sabado = new Date(`${row.data}T12:00:00Z`).getUTCDay() === 6;
      const publicadores = sabado ? previa.publicadores.filter(pessoa => previa.superintendentes.includes(pessoa.id)) : previa.publicadores;
      const titulo = `${row.data.split('-').reverse().join('/')} · ${row.horario} · ${FIELD_MODES[row.modalidade]}`;
      return <section key={`${row.data}-${row.horario}-${indice}`} className="grid gap-3 rounded-lg border p-3 sm:grid-cols-2">
        <div>
          <label className="flex items-center gap-2 text-sm font-medium">
            <input type="checkbox" checked={selecionadas[indice]}
              onChange={event => setSelecionadas(atual => atual.map((marcada, i) => i === indice ? event.target.checked : marcada))} />
            {titulo}
          </label>
          {row.modalidade === 'territorio' && <p className="mt-1 whitespace-pre-line pl-5 text-sm text-gray-600">
            {fieldOutingTerritorySummary(row, previa) || 'Território a definir'}
          </p>}
        </div>
        <BatchField label={sabado ? 'Superintendente de grupo' : 'Dirigente'}>
          <select className={fieldControl} value={dirigentes[indice] || ''} onChange={event => setDirigentes(atual =>
            atual.map((id, i) => i === indice ? Number(event.target.value) || null : id))}>
            <option value="">A definir</option>
            {publicadores.map(pessoa => <option key={pessoa.id} value={pessoa.id}>{pessoa.nome}</option>)}
          </select>
        </BatchField>
      </section>;
    })}
  </FieldBatchDialog>;
}
