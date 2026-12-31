import { formatDateBR } from './date-format.js';
import { FIELD_MODES, fieldOutingTerritorySummary } from './field-service.js';

const POR_PAGINA = 200;
const semAcentos = 'aaaaaeeeeiiiiooooouuuucAAAAAEEEEIIIIOOOOOUUUUC';
const acentos = 'áàâãäéèêëíìîïóòôõöúùûüçÁÀÂÃÄÉÈÊËÍÌÎÏÓÒÔÕÖÚÙÛÜÇ';
const normalizarNomeSQL = coluna =>
  `trim(regexp_replace(lower(translate(${coluna}, '${acentos}', '${semAcentos}')), '[^[:alnum:]]+', ' ', 'g'))`;
const normalizar = texto => String(texto || '').normalize('NFD').replace(/\p{M}/gu, '')
  .toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const celula = valor => String(valor ?? '').replaceAll('|', '\\|').replace(/\s*\n\s*/g, ' · ').trim() || '—';

// Somente saídas já salvas em campo_saidas. Não inclui observações nem
// dados de moradores/revisitas.
export async function agendaCampoMuse(db, { inicio, fim, dirigente }, pagina = 1) {
  const termos = dirigente ? normalizar(dirigente).split(' ').filter(Boolean) : [];
  const filtro = termos.length
    ? `AND p.id IS NOT NULL AND concat_ws(' ', ${normalizarNomeSQL('p.nome_completo')},
        ${normalizarNomeSQL("coalesce(p.nome_chamado, '')")}) LIKE ALL($3::text[])`
    : '';
  const parametros = termos.length ? [inicio, fim, termos.map(termo => '%' + termo + '%')] : [inicio, fim];
  const base = `FROM campo_saidas s
    LEFT JOIN campo_locais l ON l.id = s.local_id
    LEFT JOIN publicadores p ON p.id = s.dirigente_publicador_id
    WHERE s.data BETWEEN $1::date AND $2::date ${filtro}`;
  const { rows: [{ total }] } = await db.query(`SELECT count(*)::int AS total ${base}`, parametros);
  const paginas = Math.max(1, Math.ceil(total / POR_PAGINA));
  const { rows: saidas } = await db.query(
    `SELECT s.id, s.data::text AS data, s.horario, s.modalidade, s.grupos, s.territorios,
       s.territorios_por_grupo, s.dirigente_unico, l.nome AS local,
       COALESCE(NULLIF(TRIM(p.nome_chamado), ''), p.nome_completo) AS dirigente
     ${base} ORDER BY s.data, s.horario, s.id LIMIT ${POR_PAGINA} OFFSET $${parametros.length + 1}`,
    [...parametros, (pagina - 1) * POR_PAGINA],
  );
  const periodo = inicio === fim ? formatDateBR(inicio) : `${formatDateBR(inicio)} a ${formatDateBR(fim)}`;
  const paginacao = { pagina, paginas, total, proximaPagina: pagina < paginas ? pagina + 1 : null };
  if (!saidas.length) {
    return { paginacao, texto: `Nenhuma saída de campo salva na agenda no período de ${periodo}` +
      (dirigente ? ` para o dirigente ${dirigente}` : '') +
      '. Saídas apenas planejadas e ainda não salvas não entram nesta consulta.' };
  }
  const territorioIds = [...new Set(saidas.flatMap(saida => saida.territorios || []))];
  const grupoIds = [...new Set(saidas.flatMap(saida => saida.grupos || []))];
  const territorios = territorioIds.length
    ? (await db.query('SELECT id, numero FROM campo_territorios WHERE id = ANY($1::int[])', [territorioIds])).rows : [];
  const grupos = grupoIds.length
    ? (await db.query('SELECT id, nome_grupo AS nome FROM grupos WHERE id = ANY($1::int[])', [grupoIds])).rows : [];
  const linhas = saidas.map(saida => {
    const territorio = saida.modalidade === 'territorio'
      ? fieldOutingTerritorySummary(saida, { territorios, grupos }) : '';
    return `| ${formatDateBR(saida.data)} | ${celula(saida.horario)} | ${celula(FIELD_MODES[saida.modalidade] || saida.modalidade)}` +
      ` | ${celula(saida.local)} | ${celula(saida.dirigente || 'A definir')} | ${celula(territorio)} |`;
  });
  const texto = `### Agenda de campo · ${periodo}\n\n` +
    `${total} ${total === 1 ? 'saída salva' : 'saídas salvas'} na agenda` +
    (dirigente ? ` para o dirigente ${dirigente}` : '') + '.\n\n' +
    '| Data | Horário | Saída | Local | Dirigente | Território |\n| --- | --- | --- | --- | --- | --- |\n' +
    linhas.join('\n') +
    '\n\nSomente saídas já salvas na agenda. Saídas apenas planejadas e ainda não salvas não entram nesta consulta.';
  return { texto, paginacao };
}
