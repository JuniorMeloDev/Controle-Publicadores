import { buildFieldOutingMessage, buildTerritoryMessage } from './field-service-share.js';
import { formatDateBR } from './date-format.js';
import { FIELD_MODES, fieldMapUrl, fieldOutingTerritorySummary } from './field-service.js';
import { responsavelDasRegrasDoAssistente } from './assistente/regras.js';
import { lerRegrasSetoriais, setoresComRegras } from './assistente/regras-setoriais.js';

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
export async function agendaCampoMuse(db, { inicio, fim, dirigente, incluirDistribuicao }, pagina = 1) {
  let contexto = {};
  if (incluirDistribuicao) {
    const setor = setoresComRegras.find(item => item.id === 'servico_campo');
    const [salvas] = await lerRegrasSetoriais(db, await responsavelDasRegrasDoAssistente(db), [setor]);
    const { rows: mapa } = await db.query(`SELECT t.numero, t.periodo, g.nome_grupo AS grupo
      FROM campo_territorios t LEFT JOIN grupos g ON g.id=t.mapa_grupo_id
      WHERE t.ativo ORDER BY g.nome_grupo NULLS LAST, t.numero`);
    contexto = { distribuicao: { regras: salvas?.textos || [], mapa,
      criterio: 'No fim de semana, use o mapa para distribuir territórios pelos grupos participantes. Territórios sem grupo podem preencher vagas. O dirigente único pode ser qualquer publicador. A entrega vai ao dirigente no próprio grupo e ao superintendente nos demais.' } };
  }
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
    return { ...contexto, paginacao, texto: `Nenhuma saída de campo salva na agenda no período de ${periodo}` +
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
  return { ...contexto, texto, paginacao, saidas: saidas.map(s => ({
    id: s.id, data: s.data, horario: s.horario, modalidade: s.modalidade, local: s.local, dirigente: s.dirigente,
    grupos: s.grupos.map(id => grupos.find(g => g.id === id)?.nome).filter(Boolean),
    territorios: s.territorios.map(id => territorios.find(t => t.id === id)?.numero).filter(Boolean),
  })) };
}

function googleMaps(valor) {
  if (!valor) return null;
  try {
    const url = new URL(fieldMapUrl(valor));
    if (url.protocol !== 'https:' || url.port) return null;
    const host = url.hostname;
    if ((host === 'share.google' && url.pathname.length > 1) || host === 'maps.app.goo.gl' || (host === 'goo.gl' && url.pathname.startsWith('/maps/')) ||
        /^maps\.google\.com(?:\.br)?$/.test(host) ||
        (/^(?:www\.)?google\.com(?:\.br)?$/.test(host) && /^\/maps(?:\/|$)/.test(url.pathname)))
      return url.href;
  } catch { /* Um endereço inválido não impede o envio do cartão. */ }
  return null;
}

async function carregarMapas(db, valores, porId, appUrl) {
  const { rows } = await db.query(`SELECT t.id, t.numero, t.mapa_url, t.mapa_share_token,
    (t.mapa_layout IS NOT NULL OR t.limites IS NOT NULL OR EXISTS (
      SELECT 1 FROM campo_mapas m WHERE m.territorio_id=t.id AND m.chave IS NOT NULL
    )) AS disponivel
    FROM campo_territorios t WHERE t.ativo=TRUE AND t.${porId ? 'id' : 'numero'}=ANY($1::int[])`, [valores]);
  const base = URL.canParse(appUrl) ? new URL(appUrl) : null;
  const origem = base?.protocol === 'https:' && !base.username && !base.password ? base.origin : null;
  return rows.map(t => {
    const token = t.mapa_share_token;
    const cartao = t.disponivel && typeof token === 'string' && /^[A-Za-z0-9_-]{43}$/.test(token);
    const mapa = cartao && origem ? origem + '/mapa-territorio/' + token : null;
    const localizacao = googleMaps(t.mapa_url);
    const avisos = [];
    if (!mapa) avisos.push(cartao ? 'Configure o endereço HTTPS do aplicativo para abrir o mapa.' : 'Mapa compartilhável indisponível.');
    if (!localizacao) avisos.push('Localização do Google Maps indisponível.');
    return { id: t.id, numero: t.numero, ...(mapa && { mapa }), ...(localizacao && { localizacao }),
      ...(avisos.length && { aviso: avisos.join(' ') }) };
  });
}

export async function mapasTerritoriosMuse(db, numeros, appUrl = process.env.APP_URL) {
  const itens = await carregarMapas(db, numeros, false, appUrl);
  const mapas = numeros.map(numero => {
    const item = itens.find(t => t.numero === numero);
    if (!item) return { numero, aviso: 'Território ativo não encontrado. Confira o número.' };
    const { id: _id, ...mapa } = item;
    return mapa;
  });
  const texto = mapas.map(m => {
    const mensagem = buildTerritoryMessage({ numero: m.numero, mapa_url: m.localizacao }, m.mapa);
    return m.mapa || m.localizacao ? mensagem : mensagem + '\n' + m.aviso;
  }).join('\n\n');
  return { mapas, texto };
}

// O cartão da saída usa somente os campos compartilháveis, sem anotações internas.
export async function mensagemSaidaMuse(db, saidaId, appUrl = process.env.APP_URL) {
  const { rows: [s] } = await db.query(`SELECT s.data::text AS data, s.horario, s.modalidade, s.grupos,
      s.territorios, s.territorios_por_grupo, s.dirigente_unico, s.dirigente_publicador_id,
      COALESCE(NULLIF(TRIM(p.nome_chamado), ''), p.nome_completo) AS dirigente
    FROM campo_saidas s
    LEFT JOIN publicadores p ON p.id=s.dirigente_publicador_id WHERE s.id=$1`, [saidaId]);
  if (!s) return { texto: 'Não encontrei essa saída na agenda. Qual a data e o horário?' };
  const grupos = s.grupos.length
    ? (await db.query('SELECT id, nome_grupo AS nome FROM grupos WHERE id = ANY($1::int[])', [s.grupos])).rows : [];
  const itens = s.modalidade === 'territorio' && s.territorios.length
    ? await carregarMapas(db, s.territorios, true, appUrl) : [];
  if (s.modalidade === 'territorio' && s.territorios.some(id => !itens.some(t => t.id === id)))
    return { texto: 'Há um território removido ou inativo nessa saída. Confira a distribuição no aplicativo antes de compartilhar.' };
  const dados = {
    grupos,
    publicadores: [{ id: s.dirigente_publicador_id, nome: s.dirigente }],
    territorios: itens.map(t => ({ id: t.id, numero: t.numero, mapa_url: t.localizacao })),
  };
  const links = Object.fromEntries(itens.map(t => [t.id, t.mapa]));
  return { texto: buildFieldOutingMessage(s, dados, links) };
}
