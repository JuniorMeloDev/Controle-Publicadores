export const colunasAssistencia = ['Reuniões', 'Presencial', 'Zoom', 'Visitantes', 'Total', 'Média'];
export const coresAssistencia = ['#8B5CF6', '#0EA5E9', '#10B981'];

// O chat e o PDF usam as mesmas médias, sem arredondar cada segmento da barra.
export function graficoAssistencia(colunas, linhas) {
  if (!['Mês', 'Ano', 'Tipo de reunião', 'Data'].includes(colunas[0]) ||
      colunas.slice(1).join('|') !== colunasAssistencia.join('|') || !linhas.length) return null;
  const dados = linhas.map(([nome, n, p, z, v, total, media]) => ({
    nome, media, valores: Number(n) ? [p, z, v].map(x => Number(x) / Number(n)) : [],
    mediaExata: Number(n) ? Number(total) / Number(n) : 0,
  }));
  const maximo = Math.max(...dados.map(d => d.mediaExata));
  if (!Number.isFinite(maximo) || maximo <= 0 || dados.some(d =>
    d.valores.some(x => !Number.isFinite(x) || x < 0 || x > maximo))) return null;
  return { dados, maximo, series: colunasAssistencia.slice(1, 4) };
}
