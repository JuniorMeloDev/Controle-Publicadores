import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { extrairEscalaPdf, normalizarEscala } from './escalaPdf.js';
import { nomeDeTratamento } from './personalizacao.js';
import { getCalendarContext, withCalendarState } from '../meeting-calendar-service.js';
import { isEligibleForMechanicalType, isMechanicalTypeApplicable, listarPublicadoresMecanicos } from '../mechanical-assignments.js';
import { colunasLegadas } from '../mechanical-assignment-save.js';
import { findVisitInWeek, getVisitTuesday } from '../meeting-visits.js';

const audience = 'assistente:importar-privilegios';
const assinatura = previa => createHash('sha256').update(JSON.stringify(previa)).digest('hex');
const diaDaSemana = new Intl.DateTimeFormat('pt-BR', { weekday: 'long', timeZone: 'UTC' });

function agrupar(itens, chave) {
  const grupos = new Map();
  for (const item of itens) {
    const id = chave(item);
    if (!grupos.has(id)) grupos.set(id, []);
    grupos.get(id).push(item);
  }
  return grupos;
}

export function pedidoDeImportacao(pergunta) {
  const texto = normalizarEscala(pergunta);
  if (/\b(?:nao|sem)\b.{0,24}\b(?:import\w*|inser\w*|cadastr\w*|salv\w*|lanc\w*|registr\w*)\b/.test(texto)) return false;
  return /\b(?:import\w*|inser\w*|cadastr\w*|salv\w*|lancar|lance|registr\w*)\b/.test(texto) &&
    /\b(?:designacoes|programacao|escala|privilegios|pdf|anexos?)\b/.test(texto);
}

export function comprovanteImportacao(previa, id, publicadorId) {
  return jwt.sign({ conversaId: id, assinatura: assinatura(previa) }, process.env.JWT_SECRET, {
    algorithm: 'HS256', subject: String(publicadorId), audience, expiresIn: '15m',
  });
}

export function verificarImportacao(token, id, publicadorId) {
  if (typeof token !== 'string' || token.length > 1024) return null;
  try {
    const dados = jwt.verify(token, process.env.JWT_SECRET, { algorithms: ['HS256'], subject: String(publicadorId), audience });
    return dados.conversaId === id && /^[a-f\d]{64}$/.test(dados.assinatura) ? dados.assinatura : null;
  } catch {
    return null;
  }
}

export function correspondeImportacao(previa, esperada) {
  return assinatura(previa) === esperada;
}

function correspondeTrechos(consulta, nome) {
  const partes = normalizarEscala(nome).split(' ');
  if (consulta[0] !== partes[0]) return false;
  let anterior = 0;
  return consulta.slice(1).every(termo => {
    anterior = partes.findIndex((parte, i) => i > anterior && (termo.length === 1 ? parte.startsWith(termo) : parte === termo));
    return anterior !== -1;
  });
}

function encontrarPessoas(nome, pessoas) {
  const consulta = normalizarEscala(nome);
  const exatas = pessoas.filter(pessoa => normalizarEscala(pessoa.nome_completo) === consulta);
  if (exatas.length) return exatas;
  const termos = consulta.split(' ');
  return pessoas.filter(pessoa => normalizarEscala(pessoa.nome_chamado || '') === consulta || correspondeTrechos(termos, pessoa.nome_completo));
}

function motivoSemReuniao(data, calendario) {
  if (!calendario) return 'Reunião ainda não cadastrada.';
  const config = calendario.configs.get(data.slice(0, 4));
  const dia = normalizarEscala(diaDaSemana.format(new Date(`${data}T12:00:00Z`)));
  const visita = findVisitInWeek(calendario.events, data);
  const tercaDaVisita = visita && data === getVisitTuesday(visita.data);
  const tipo = tercaDaVisita || dia === normalizarEscala(config?.dia_meio_semana || '') ? 'Meio de Semana'
    : dia === normalizarEscala(config?.dia_fim_semana || '') ? 'Fim de Semana' : null;
  const estado = withCalendarState({ data, tipo }, calendario);
  if (estado.cancelado) return `Sem reunião. ${estado.motivo_cancelamento}`;
  if (tipo) return `Reunião de ${tipo.toLowerCase()} prevista no calendário e ainda não cadastrada.`;
  if (config?.dia_meio_semana && config.dia_fim_semana) {
    return `Fora dos dias de reunião configurados (${config.dia_meio_semana} e ${config.dia_fim_semana}).`;
  }
  return 'Reunião ainda não cadastrada. O calendário não informa o motivo.';
}

export function montarPreviaImportacao(escala, estado) {
  const { reunioes, tipos, pessoas, atribuicoes, calendario } = estado;
  const { vagas, ...periodo } = escala;
  const reunioesPorDia = agrupar(reunioes, item => item.data);
  const tiposPorNome = agrupar(tipos, item => normalizarEscala(item.nome));
  const atribuidas = agrupar(atribuicoes, item => `${item.reuniao_id}:${item.tipo_id}`);
  const nomes = new Map(pessoas.map(pessoa => [pessoa.id, nomeDeTratamento(pessoa) || `Publicador #${pessoa.id}`]));
  const vagasRepetidas = agrupar(vagas, vaga => `${vaga.data}:${vaga.privilegio}`);
  const catalogo = {};
  const opcoesElegiveis = (candidatos, tipo) => candidatos.filter(pessoa =>
    isEligibleForMechanicalType(pessoa, tipo, undefined, { exigirDataBatismo: false }))
    .map(pessoa => ({ id: pessoa.id, nome: nomes.get(pessoa.id) }))
    .sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR') || a.id - b.id);
  const linhas = vagas.map((vaga, indice) => {
    const item = { ...vaga, id: indice };
    const bloquear = motivo => ({ ...item, motivo });
    if (vagasRepetidas.get(`${vaga.data}:${vaga.privilegio}`).length > 1) return bloquear('Privilégio repetido na mesma data no PDF.');
    const doDia = reunioesPorDia.get(vaga.data) || [];
    if (!doDia.length) return bloquear(motivoSemReuniao(vaga.data, calendario));
    const ativas = doDia.filter(reuniao => !reuniao.cancelado);
    if (!ativas.length) {
      const motivos = [...new Set(doDia.map(reuniao => reuniao.motivo_cancelamento).filter(Boolean))];
      return bloquear(motivos.length ? motivos.join(' · ') : 'A reunião foi cancelada.');
    }
    if (ativas.length !== 1) return bloquear('Há mais de uma reunião ativa nessa data.');
    const [reuniao] = ativas;
    const opcoesTipo = tiposPorNome.get(normalizarEscala(vaga.privilegio)) || [];
    if (opcoesTipo.length !== 1) return bloquear('Privilégio ativo não identificado no cadastro.');
    const [tipo] = opcoesTipo;
    const encontrados = encontrarPessoas(vaga.nome, pessoas);
    const ocupantes = new Set((atribuidas.get(`${reuniao.id}:${tipo.id}`) || []).map(a => a.publicador_id));
    const coluna = colunasLegadas[tipo.nome];
    if (coluna && reuniao[coluna]) ocupantes.add(reuniao[coluna]);
    if (ocupantes.size) {
      const [ocupante] = ocupantes;
      const atual = [...ocupantes].sort((a, b) => a - b).map(id => nomes.get(id) || `Publicador #${id}`).join(', ');
      const identica = ocupantes.size === 1 && encontrados.length === 1 && encontrados[0].id === ocupante;
      return { ...bloquear(identica ? 'Já consta na escala.' : 'Conflito com designação existente.'), atual };
    }
    if (!isMechanicalTypeApplicable(tipo, reuniao)) return bloquear('Privilégio indisponível para esse tipo de reunião.');
    if (!encontrados.length) {
      catalogo[tipo.id] ??= opcoesElegiveis(pessoas, tipo);
      if (!catalogo[tipo.id].length) return bloquear('Nome não encontrado e nenhum publicador elegível disponível.');
      return { ...item, reuniaoId: reuniao.id, tipoId: tipo.id, privilegio: tipo.nome, usarCatalogo: true, publicadorId: null };
    }
    const opcoes = opcoesElegiveis(encontrados, tipo);
    if (!opcoes.length) return bloquear('Publicador sem elegibilidade para esse privilégio.');
    const certa = encontrados.length === 1 && [encontrados[0].nome_completo, encontrados[0].nome_chamado || '']
      .some(nome => normalizarEscala(nome) === normalizarEscala(vaga.nome));
    return { ...item, reuniaoId: reuniao.id, tipoId: tipo.id, privilegio: tipo.nome, opcoes,
      publicadorId: opcoes.length === 1 ? opcoes[0].id : null, revisarNome: !certa };
  });
  return { ...periodo, catalogo, linhas: linhas.sort((a, b) => a.data.localeCompare(b.data) || a.id - b.id) };
}

export async function prepararImportacao(db, entrada, { bloquear = false, signal } = {}) {
  const pdfs = entrada?.filter(parte => parte.mime_type === 'application/pdf') || [];
  if (pdfs.length !== 1) return { erro: 'Envie um único PDF com a escala de Privilégios Mecânicos para importar.' };
  const escala = await extrairEscalaPdf(pdfs[0], signal);
  if (escala.erro) return escala;
  const datas = [...new Set(escala.vagas.map(vaga => vaga.data))];
  const colunas = Object.values(colunasLegadas).join(', ');
  const { rows } = await db.query(`SELECT id, data, tipo, cancelada, motivo_cancelamento, ${colunas} FROM reunioes_registro
    WHERE data = ANY($1::date[]) ORDER BY id ${bloquear ? 'FOR UPDATE' : ''}`, [datas]);
  const [calendario, tipos, pessoas, atribuicoes] = await Promise.all([
    getCalendarContext(db),
    db.query('SELECT id, nome FROM privilegios_tipos WHERE ativo = TRUE ORDER BY id'),
    listarPublicadoresMecanicos(db),
    db.query(`SELECT reuniao_id, privilegio_tipo_id AS tipo_id, publicador_id FROM reunioes_privilegios
      WHERE reuniao_id = ANY($1::int[]) AND publicador_id IS NOT NULL`, [rows.map(reuniao => reuniao.id)]),
  ]);
  const estado = { reunioes: rows.map(reuniao => withCalendarState(reuniao, calendario)), tipos: tipos.rows, pessoas, atribuicoes: atribuicoes.rows, calendario };
  return { previa: montarPreviaImportacao(escala, estado) };
}

export function selecionarImportacao(previa, selecao) {
  if (!Array.isArray(selecao) || !selecao.length || selecao.length > previa.linhas.length) return null;
  const porId = new Map(previa.linhas.map(linha => [linha.id, linha]));
  const ids = new Set();
  const vagas = [];
  for (const escolha of selecao) {
    const vaga = porId.get(escolha?.id);
    const opcoes = vaga?.usarCatalogo ? previa.catalogo[vaga.tipoId] : vaga?.opcoes;
    if (!opcoes?.some(pessoa => pessoa.id === escolha.publicadorId) || ids.has(vaga.id)) return null;
    ids.add(vaga.id);
    vagas.push({ ...vaga, publicadorId: escolha.publicadorId });
  }
  return vagas;
}
