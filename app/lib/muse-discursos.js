import { randomUUID } from 'node:crypto';
import { todayInBrazil } from './alerts.js';
import { normalizarEscolhaSubstituto } from './assistente/politica.js';
import { formatDateBR } from './date-format.js';
import { isCalendarDate } from './meeting-calendar.js';
import { getCalendarContext, withCalendarState } from './meeting-calendar-service.js';
import { processarAcaoMuse } from './muse-acao.js';
import { buscarDiscursosDaReuniao, inserirDiscursoPublico } from './public-talk-save.js';

const tipo = 'discurso_publico';
const conflito = 'A prévia venceu ou a escala mudou. Confira a reunião e solicite nova prévia.';
const erro = (status, mensagem) => [status, { erro: mensagem }];
const textoValido = valor => typeof valor === 'string' && valor.trim().length > 0 &&
  valor.length <= 255 && !/[\u0000-\u001f]/u.test(valor);
const numeroValido = valor => Number.isInteger(valor) && valor > 0 && valor <= 2147483647;

export async function executarDiscursoMuse(db, titular, pedido, oferta, confirmar, hoje = todayInBrazil()) {
  if (confirmar) {
    if (oferta?.tipo !== tipo || oferta.id !== pedido.propostaId) return erro(409, conflito);
    if (oferta.confirmada) return [200, oferta.confirmada];
    if (oferta.expira <= Date.now() || oferta.pedido.data < hoje) return erro(409, conflito);
    pedido = oferta.pedido;
  }
  const campos = ['data', 'orador', 'tema', 'numeroTema', 'cantico', 'congregacao', 'presidente'];
  if (!pedido || Object.keys(pedido).some(campo => !campos.includes(campo)) ||
      !isCalendarDate(pedido.data) || pedido.data < hoje || pedido.data >= '9999-01-01')
    return erro(400, 'Informe a data da reunião de fim de semana, de hoje em diante.');
  if (!textoValido(pedido.orador) || !/\p{L}/u.test(pedido.orador))
    return erro(400, 'Qual é o nome do orador?');
  for (const campo of ['tema', 'congregacao', 'presidente']) {
    if (Object.hasOwn(pedido, campo) && !textoValido(pedido[campo])) return erro(400, 'Confira o campo ' + campo + '.');
  }
  if (['numeroTema', 'cantico'].some(campo => Object.hasOwn(pedido, campo) && !numeroValido(pedido[campo])) ||
      (pedido.tema && pedido.numeroTema)) return erro(400, 'Informe o título ou o número do tema e, se houver, o número do cântico.');

  const { rows: reunioes } = await db.query(`SELECT id, data, tipo, cancelada, motivo_cancelamento
    FROM reunioes_registro WHERE data = $1::date AND tipo = 'Fim de Semana' ORDER BY id FOR UPDATE`, [pedido.data]);
  const calendario = await getCalendarContext(db);
  const ativas = reunioes.map(r => withCalendarState(r, calendario)).filter(r => !r.cancelado);
  if (ativas.length !== 1) return confirmar ? erro(409, conflito) : erro(422, ativas.length
    ? 'Há mais de uma reunião de fim de semana nessa data. Confira o calendário.'
    : 'Não encontrei reunião ativa de fim de semana nessa data.');
  const [reuniao] = ativas;
  const existentes = await buscarDiscursosDaReuniao(db, reuniao.id, reuniao.data);
  if (existentes.rows.length) return erro(409, 'Já existe um discurso cadastrado nessa reunião. Confira na tela de Designações.');

  let tema = pedido.tema?.trim() ?? null;
  if (pedido.numeroTema) {
    const { rows: [cadastrado] } = await db.query('SELECT tema FROM temas_discursos WHERE numero = $1', [pedido.numeroTema]);
    if (!cadastrado) return confirmar ? erro(409, conflito) : erro(422, 'Número de tema sem cadastro. Informe o título do discurso.');
    tema = cadastrado.tema;
  }
  let presidente;
  if (pedido.presidente) {
    const { rows } = await db.query(`SELECT p.id, p.nome_completo, p.nome_chamado FROM publicadores p
      LEFT JOIN grupos g ON g.id = p.grupo_id WHERE g.id IS NULL OR g.ativo IS TRUE`);
    const nome = normalizarEscolhaSubstituto(pedido.presidente);
    const encontrados = rows.filter(p => nome && [p.nome_completo, p.nome_chamado]
      .some(valor => valor && normalizarEscolhaSubstituto(valor) === nome));
    if (encontrados.length !== 1) return confirmar ? erro(409, conflito) : erro(422, encontrados.length
      ? 'Há mais de um publicador com esse nome ou apelido. Informe o nome completo.'
      : 'Presidente não encontrado. Informe o nome completo ou o apelido cadastrado.');
    [presidente] = encontrados;
  }
  const discurso = {
    data: reuniao.data, reuniao_id: reuniao.id, orador: pedido.orador.trim(), tema, cantico: pedido.cantico ?? null,
    congregacao: pedido.congregacao?.trim() ?? null, presidente_id: presidente?.id ?? null,
  };
  const resumo = {
    data: discurso.data, orador: discurso.orador, tema, cantico: discurso.cantico,
    congregacao: discurso.congregacao, presidente: presidente?.nome_completo ?? null,
  };
  if (confirmar && (oferta.assinatura !== JSON.stringify([discurso, resumo]) || oferta.expira <= Date.now()))
    return erro(409, conflito);

  if (confirmar) {
    const salvo = await inserirDiscursoPublico(db, titular, discurso, 'muse');
    const resposta = { ...resumo, id: salvo.id, confirmada: true, texto: 'Discurso público registrado em ' + formatDateBR(discurso.data) + '.' };
    await db.query('UPDATE muse_piloto SET proposta = $1::jsonb WHERE publicador_id = $2',
      [JSON.stringify({ tipo, id: oferta.id, confirmada: resposta }), titular]);
    return [200, resposta];
  }
  const proposta = { tipo, id: randomUUID(), pedido, assinatura: JSON.stringify([discurso, resumo]), expira: Date.now() + 900000 };
  await db.query('UPDATE muse_piloto SET proposta = $1::jsonb WHERE publicador_id = $2', [JSON.stringify(proposta), titular]);
  return [200, { ...resumo, propostaId: proposta.id, expiraEm: new Date(proposta.expira).toISOString(), confirmada: false,
    texto: 'Mostre os dados da prévia e aguarde uma nova mensagem de confirmação.' }];
}

export function processarDiscursoMuse(request, confirmar) {
  return processarAcaoMuse(request, {
    confirmar, evento: confirmar ? 'confirmar_discurso' : 'preparar_discurso',
    acao: confirmar ? 'confirmarDiscursoPublico' : 'prepararDiscursoPublico',
    executar: (db, titular, pedido, oferta, gravar) => executarDiscursoMuse(db, titular, pedido, oferta, gravar),
    conflito, negado: 'A chave não permite registrar discursos públicos.',
    falha: 'Não foi possível verificar o cadastro do discurso público.',
  });
}
