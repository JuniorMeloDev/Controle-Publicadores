import { meetingVisitors, validateMeetingVisitors } from './meeting-visitors.js';
import { randomUUID } from 'node:crypto';
import { todayInBrazil } from './alerts.js';
import { isCalendarDate } from './meeting-calendar.js';
import { getCalendarContext, withCalendarState } from './meeting-calendar-service.js';
import { registerAuditLog } from './audit-log.js';
import { acessoMuse, auditarMuse, autenticarMuse, hashMuse, lerPedidoMuse, poolMuse, respostaMuse } from './muse-server.js';

const conflito = 'A prévia venceu ou os dados mudaram. Confira a lista e peça nova confirmação.';
const normalizar = nome => (nome || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const campos = (item, permitidos) => item && typeof item === 'object' && !Array.isArray(item) &&
  Object.keys(item).length === permitidos.length && permitidos.every(k => Object.hasOwn(item, k));

export function validarPresencas(pedido, hoje) {
  if (!pedido || Object.keys(pedido).some(k => !['data', 'pessoas', 'visitantes'].includes(k)) ||
      !isCalendarDate(pedido.data) || pedido.data < '1900-01-01' || pedido.data > hoje)
    return 'Qual é a data da reunião? Escolha hoje ou uma data anterior.';
  if (Object.hasOwn(pedido, 'visitantes')) {
    const v = pedido.visitantes;
    if (!v || !['total', 'acrescentar'].includes(v.modo))
      return 'A quantidade de visitantes é o total ou deve ser somada à atual?';
    const modos = Object.keys(v).filter(k => k !== 'modo');
    if (!modos.length || modos.some(k => !['presencial', 'zoom'].includes(k)))
      return 'Quantos visitantes estavam presencialmente e quantos pelo Zoom?';
    if (modos.some(k => !Number.isSafeInteger(v[k]) || v[k] < 0 || v[k] > 2147483647))
      return 'Informe quantidades inteiras e não negativas de visitantes.';
    if (!Object.hasOwn(pedido, 'pessoas')) return;
  }
  if (!Array.isArray(pedido.pessoas) || !pedido.pessoas.length || pedido.pessoas.length > 200)
    return 'Quais publicadores estiveram presentes? Envie até 200 nomes por vez.';
  for (const p of pedido.pessoas) {
    if (!campos(p, ['nome', 'modalidade']) || typeof p.nome !== 'string' || p.nome.length > 150 || !/\p{L}/u.test(p.nome))
      return 'Qual é o nome ou apelido de cada publicador e como participou?';
    if (!['Presencial', 'Zoom'].includes(p.modalidade)) return 'Quem participou presencialmente e quem participou pelo Zoom?';
  }
}

export function identificarPresencas(pessoas, cadastro) {
  const lista = new Map();
  const nomes = cadastro.map(p => ({ p, termos: [normalizar(p.nome_completo), normalizar(p.nome_chamado)].filter(Boolean) }));
  for (const { nome, modalidade } of pessoas) {
    const busca = normalizar(nome);
    const partes = busca.split(' ');
    const exatos = nomes.filter(item => item.termos.includes(busca));
    const opcoes = exatos.length && partes.length > 1 ? exatos : nomes.filter(item =>
      item.termos.some(n => n === busca || (n.startsWith(partes[0] + ' ') && partes.every(t => n.split(' ').includes(t)))));
    if (!opcoes.length) return { erro: 'Não encontrei “' + nome + '” entre os publicadores ativos. Qual é o nome completo ou apelido cadastrado?' };
    if (opcoes.length > 1) return { erro: 'Qual destes publicadores é “' + nome + '”? Informe o nome completo ou apelido exclusivo.',
      opcoes: opcoes.slice(0, 8).map(({ p }) => p.nome_completo + (p.nome_chamado ? ' (' + p.nome_chamado + ')' : '')) };
    const { p } = opcoes[0];
    if (lista.has(p.id) && lista.get(p.id).modalidade !== modalidade)
      return { erro: p.nome_completo + ' aparece nas duas modalidades. Participou presencialmente ou pelo Zoom?' };
    if (p.modalidade && p.modalidade !== modalidade)
      return { erro: p.nome_completo + ' já consta como ' + p.modalidade + '. Deseja manter esse registro e prosseguir com os demais? Para mudar a modalidade, use a tela de Reuniões.' };
    lista.set(p.id, { id: p.id, nome: p.nome_completo, modalidade, existente: Boolean(p.modalidade) });
  }
  return { itens: [...lista.values()] };
}

export function previaVisitantes(reuniao, pedido) {
  const anterior = meetingVisitors(reuniao);
  const calcular = (valor, atual) => valor === undefined ? atual : pedido.modo === 'acrescentar' ? atual + valor : valor;
  const depois = validateMeetingVisitors({
    visitantes_presencial: calcular(pedido.presencial, anterior.visitantes_presencial),
    visitantes_zoom: calcular(pedido.zoom, anterior.visitantes_zoom),
  });
  return { modo: pedido.modo, anterior, depois };
}

async function executar(db, titular, pedido, oferta, confirmar, registros, abrir) {
  const hoje = todayInBrazil();
  if (confirmar) {
    if (oferta?.tipo !== 'presencas' || oferta.id !== pedido.propostaId) return [409, { erro: conflito }];
    if (oferta.confirmada) return [200, { confirmada: true, total: oferta.total, visitantes: oferta.visitantes, texto: 'Registro já confirmado. Nada foi somado novamente.' }];
    if (oferta.expira <= Date.now()) return [409, { erro: conflito }];
    pedido = oferta.pedido;
  }
  if (abrir && (!campos(pedido, ['data']) || !isCalendarDate(pedido.data) || pedido.data < '1900-01-01' || pedido.data > hoje))
    return [400, { erro: 'Qual é a data da reunião? Escolha hoje ou uma data anterior.' }];
  const erro = !abrir && validarPresencas(pedido, hoje);
  if (erro) return [400, { erro }];
  if ((pedido.pessoas && !registros.includes('registrar_presencas')) ||
      (pedido.visitantes && !registros.includes('registrar_visitantes')))
    return [403, { erro: 'Verifique as permissões de presenças individuais e de visitantes da chave.' }];
  const { rows } = await db.query(`SELECT id,data,tipo,cancelada,motivo_cancelamento,visitantes,visitantes_presencial,visitantes_zoom
    FROM reunioes_registro
    WHERE data=$1::date ORDER BY id FOR UPDATE`, [pedido.data]);
  const calendario = await getCalendarContext(db);
  const ativas = rows.map(r => withCalendarState(r, calendario)).filter(r => !r.cancelado);
  if (ativas.length !== 1) return [confirmar ? 409 : 422, { erro: confirmar ? conflito : ativas.length
    ? 'Há mais de uma reunião nessa data. Confira a reunião na tela do aplicativo.'
    : 'Não encontrei reunião ativa nessa data. Qual é a data correta?' }];
  const reuniao = ativas[0];
  if (abrir) {
    const link = URL.canParse(process.env.APP_URL) && new URL('/admin/reunioes/' + reuniao.id + '?modo=compacto', process.env.APP_URL);
    if (!link || link.protocol !== 'https:' || link.username || link.password)
      return [503, { erro: 'Configure o endereço público HTTPS do aplicativo.' }];
    return [200, {
      data: pedido.data, reuniao: reuniao.tipo, link: link.href,
      texto: 'Envie o link oficial da reunião. Entre no aplicativo, marque apenas Presencial ou Zoom e confira os visitantes. Ao finalizar, quem ficar sem marcação contará como ausente.',
    }];
  }
  let visitantes;
  if (pedido.visitantes) {
    try { visitantes = previaVisitantes(reuniao, pedido.visitantes); }
    catch { return [422, { erro: 'O total de visitantes excede o limite permitido. Confira as quantidades.' }]; }
  }
  const mudou = visitantes && (visitantes.anterior.visitantes_presencial !== visitantes.depois.visitantes_presencial ||
    visitantes.anterior.visitantes_zoom !== visitantes.depois.visitantes_zoom);
  const cadastro = pedido.pessoas ? await db.query(`SELECT p.id,p.nome_completo,p.nome_chamado,a.modalidade
    FROM publicadores p LEFT JOIN grupos g ON g.id=p.grupo_id
    LEFT JOIN assistencia_detalhe a ON a.publicador_id=p.id AND a.reuniao_id=$1
    WHERE g.id IS NULL OR g.ativo IS TRUE ORDER BY p.nome_completo,p.id`, [reuniao.id]) : { rows: [] };
  const resultado = identificarPresencas(pedido.pessoas ?? [], cadastro.rows);
  if (resultado.erro) return confirmar ? [409, { erro: conflito }] : [422, resultado];
  const itens = resultado.itens;
  const assinatura = hashMuse(JSON.stringify([reuniao.id, reuniao.tipo, itens, visitantes]));
  const novas = itens.filter(item => !item.existente);
  if (!confirmar) {
    const proposta = novas.length || mudou ? { tipo: 'presencas', id: randomUUID(), expira: Date.now() + 900000,
      pedido, assinatura } : null;
    await db.query('UPDATE muse_piloto SET proposta=$1::jsonb WHERE publicador_id=$2', [proposta && JSON.stringify(proposta), titular]);
    return [200, { data: pedido.data, reuniao: reuniao.tipo, confirmada: false, total: novas.length, visitantes,
      pessoas: itens.map(({ nome, modalidade, existente }) => ({ nome, modalidade, existente })),
      ...(proposta && { propostaId: proposta.id, expiraEm: new Date(proposta.expira).toISOString() }),
      texto: proposta ? 'Mostre a reunião, os nomes e as modalidades informadas. Para visitantes, mostre os totais por modalidade antes e depois. Peça confirmação em nova mensagem. Nada foi gravado.'
        : 'Os dados informados já estão registrados. Nenhuma alteração necessária.' }];
  }
  if ((!novas.length && !mudou) || assinatura !== oferta.assinatura) return [409, { erro: conflito }];
  // Adição parcial. Não feche a lista nem acione relatórios de faltas por uma presença isolada.
  if (novas.length) {
    const gravadas = await db.query(`INSERT INTO assistencia_detalhe (reuniao_id,publicador_id,modalidade)
      SELECT $1, pessoa, modo FROM unnest($2::int[], $3::text[]) AS lista(pessoa,modo)
      ON CONFLICT (reuniao_id,publicador_id) DO NOTHING`,
    [reuniao.id, novas.map(p => p.id), novas.map(p => p.modalidade)]);
    if (gravadas.rowCount !== novas.length) return [409, { erro: conflito }];
  }
  if (mudou) {
    const v = visitantes.depois;
    const atualizado = await db.query(`UPDATE reunioes_registro SET visitantes=$1, visitantes_presencial=$2,
      visitantes_zoom=$3 WHERE id=$4`, [v.visitantes, v.visitantes_presencial, v.visitantes_zoom, reuniao.id]);
    if (atualizado.rowCount !== 1) return [409, { erro: conflito }];
  }
  await registerAuditLog(db, { userId: titular, action: 'muse_presencas_registradas', entity: 'reuniao',
    entityId: String(reuniao.id), details: { origem: 'muse', data: pedido.data, visitantes,
      presencas: novas.map(({ id, modalidade }) => ({ publicador_id: id, modalidade })) } });
  await db.query('UPDATE muse_piloto SET proposta=$1::jsonb WHERE publicador_id=$2',
    [JSON.stringify({ tipo: 'presencas', id: oferta.id, confirmada: true, total: novas.length, visitantes }), titular]);
  if (oferta.expira <= Date.now()) return [409, { erro: conflito }];
  return [200, { confirmada: true, total: novas.length, visitantes, data: pedido.data, reuniao: reuniao.tipo,
    texto: 'Assistência atualizada. Os demais registros foram preservados. A lista não foi encerrada pelo Muse.' }];
}

export async function processarPresencasMuse(request, confirmar, abrir = false) {
  const auth = request.headers.get('authorization') || '';
  if (!/^Bearer muse_[0-9a-f]{64}$/.test(auth)) return respostaMuse({ erro: 'Chave inválida.' }, 401);
  const hash = hashMuse(auth.slice(7));
  const pedido = await lerPedidoMuse(request, confirmar ? 4096 : 131072);
  if (!pedido || (confirmar && (!campos(pedido, ['propostaId', 'confirmar']) || pedido.confirmar !== true ||
      typeof pedido.propostaId !== 'string'))) return respostaMuse({ erro: 'Pedido inválido. Confira os dados da prévia.' }, 400);
  const evento = abrir ? 'abrir_presencas' : confirmar ? 'confirmar_presencas' : 'preparar_presencas';
  let db;
  try {
    db = await poolMuse.connect();
    const piloto = await autenticarMuse(db, hash);
    if (!piloto) return respostaMuse({ erro: 'Chave inválida ou expirada.' }, 401);
    if (piloto.consultas > 30) return respostaMuse({ erro: 'Aguarde o próximo minuto.' }, 429);
    await db.query('BEGIN ISOLATION LEVEL SERIALIZABLE');
    await db.query("SET LOCAL statement_timeout = '10s'");
    const { rows: [atual] } = await db.query(`SELECT p.proposta,p.publicador_id,p.escopos,a.super_admin
      FROM muse_piloto p JOIN acessos_app a USING(publicador_id)
      WHERE p.publicador_id=$1 AND p.chave_hash=$2 AND p.expira_em>clock_timestamp()
      AND a.super_admin IS TRUE FOR UPDATE OF p FOR SHARE OF a`, [piloto.publicador_id, hash]);
    const acesso = atual && await acessoMuse(db, atual);
    let [status, body] = acesso?.acoes?.includes(abrir ? 'abrirListaPresencas' : confirmar ? 'confirmarPresencas' : 'prepararPresencas')
      ? await executar(db, piloto.publicador_id, pedido, atual.proposta, confirmar, acesso.registros, abrir)
      : [403, { erro: 'Sem permissão para registrar presenças.' }];
    if (status === 200 && !(await db.query('SELECT 1 FROM muse_piloto WHERE publicador_id=$1 AND expira_em>clock_timestamp()', [piloto.publicador_id])).rows.length) {
      status = 401;
      body = { erro: 'Chave expirada.' };
    }
    if (status !== 200) await db.query('ROLLBACK');
    await auditarMuse(db, evento, status);
    if (status === 200) await db.query('COMMIT');
    return respostaMuse(body, status);
  } catch (e) {
    await db?.query('ROLLBACK').catch(() => {});
    const status = ['40001', '23505', '40P01'].includes(e.code) ? 409 : 503;
    if (db) await auditarMuse(db, evento, status).catch(() => {});
    return respostaMuse({ erro: status === 409 ? conflito : 'Não foi possível verificar as presenças. Confira a reunião antes de tentar novamente.' }, status);
  } finally { db?.release(); }
}
