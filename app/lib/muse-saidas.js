import { randomUUID } from 'node:crypto';
import { todayInBrazil } from './alerts.js';
import { registerAuditLog } from './audit-log.js';
import { hashMuse } from './muse-server.js';
import { processarAcaoMuse } from './muse-acao.js';
import { fieldTerritoryResponsible } from './field-territory-responsibility.js';
import { fieldError, mutateFieldService, readFieldService } from './field-service-server.js';
import { fieldDate, validateFieldRecord, fieldOutingTerritorySummary, usesSingleFieldLeader } from './field-service.js';
import { generateFieldSchedule } from './field-planner.js';
import { responsavelDasRegrasDoAssistente } from './assistente/regras.js';
import { chaveDaRegraDeCampo, lerRegrasSetoriais, limitesDePrioridade, setoresComRegras } from './assistente/regras-setoriais.js';
import { prioridadeDosTerritorios } from './assistente/campo.js';

const conflito = 'A prévia expirou ou a agenda mudou. Consulte a agenda e confirme uma nova prévia.';
const normalizar = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
const nome = s => typeof s === 'string' && s.trim() && s.length <= 150;
const lista = (v, teste) => Array.isArray(v) && v.length <= 100 && v.every(teste);
const inteiro = n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

export function validarSaidaMuse(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p) || !['criar', 'alterar', 'excluir'].includes(p.acao)) return 'Deseja criar, alterar ou excluir uma saída?';
  const criar = p.acao === 'criar';
  if (criar ? 'id' in p : !inteiro(p.id)) return 'Consulte a agenda e use o ID apenas para alterar ou excluir.';
  const campos = ['data', 'horario', 'modalidade', 'dirigente', 'local', 'grupos', 'territorios', 'territoriosPorGrupo', 'sugerirPorGrupo'];
  const aceitos = criar ? ['acao', 'semanas', ...campos] : p.acao === 'alterar' ? ['acao', 'id', ...campos] : ['acao', 'id'];
  if (Object.keys(p).some(k => !aceitos.includes(k))) return 'Confira os campos permitidos para esta operação.';
  if (p.acao === 'alterar' && !campos.some(k => k in p)) return 'O que deseja alterar nessa saída?';
  if (criar && (!p.data || !p.modalidade)) return 'Qual a data e a modalidade da saída?';
  if ('semanas' in p && (!inteiro(p.semanas) || p.semanas > 12)) return 'Por quantas semanas, de 1 a 12?';
  if (['dirigente', 'local'].some(k => k in p && p[k] !== null && !nome(p[k]))) return 'Qual o nome do dirigente ou do local?';
  if ('grupos' in p && !lista(p.grupos, nome)) return 'Quais os nomes dos grupos?';
  if ('territorios' in p && !lista(p.territorios, inteiro)) return 'Quais os números dos territórios?';
  if ('sugerirPorGrupo' in p && typeof p.sugerirPorGrupo !== 'boolean') return 'Confira a opção de sugerir territórios por grupo.';
  if (p.sugerirPorGrupo && (p.territoriosPorGrupo || p.territorios || p.semanas > 1)) return 'Para sugerir por grupo, informe uma única saída e deixe os territórios para o aplicativo escolher.';
  if ('territoriosPorGrupo' in p && (!lista(p.territoriosPorGrupo, item =>
    item && typeof item === 'object' && !Array.isArray(item) && Object.keys(item).length === 2 &&
    nome(item.grupo) && lista(item.territorios, inteiro)))) return 'Informe o grupo e os números dos territórios de cada grupo.';
}

function resolver(itens, valor, tipo) {
  if (valor === null) return null;
  const chave = normalizar(valor);
  const ativos = itens.filter(i => i.ativo !== false);
  const exatos = ativos.filter(i => [i.nome, i.apelido].some(n => n && normalizar(n) === chave));
  const opcoes = exatos.length ? exatos : ativos.filter(i =>
    [i.nome, i.apelido].some(n => n && normalizar(n).startsWith(chave + ' ')));
  if (opcoes.length !== 1) throw fieldError((opcoes.length ? 'Há mais de uma opção' : 'Não encontrei cadastro ativo') +
    ' para ' + tipo + ' “' + valor + '”. Qual é o nome completo?', 422);
  return opcoes[0].id;
}

async function planejar(db, p, hoje) {
  await db.query('SELECT pg_advisory_xact_lock(73428191)');
  let anterior;
  if (p.id) {
    anterior = (await db.query('SELECT s.*, data::text AS data FROM campo_saidas s WHERE id=$1 FOR UPDATE', [p.id])).rows[0];
    if (!anterior) throw fieldError('Saída não encontrada. Confira a agenda.', 404);
    if (anterior.data < hoje) throw fieldError('A saída já passou. O histórico foi preservado.', 409);
    const vinculos = await db.query(`SELECT 1 FROM campo_saida_resultados WHERE saida_id=$1
      UNION ALL SELECT 1 FROM campo_designacoes WHERE observacoes=$2 AND
      (data_conclusao IS NOT NULL OR data_transferencia IS NOT NULL OR data_devolucao IS NOT NULL
       OR designacao_anterior_id IS NOT NULL OR cardinality(quadras_concluidas)>0) LIMIT 1`,
    [p.id, 'Entrega registrada pela saída ' + p.id + '.']);
    anterior.entregas = (await db.query('SELECT id,territorio_id,publicador_id FROM campo_designacoes WHERE observacoes=$1 ORDER BY id', ['Entrega registrada pela saída ' + p.id + '.'])).rows;
    if (vinculos.rows.length) throw fieldError('Essa saída tem resultados ou entregas vinculadas. Confira o histórico no aplicativo.', 409);
  }
  const pessoas = (await db.query(`SELECT p.id, p.nome_completo AS nome, p.nome_chamado AS apelido,
    COALESCE(g.ativo, true) AS ativo FROM publicadores p LEFT JOIN grupos g ON g.id=p.grupo_id`)).rows;
  const locais = (await db.query('SELECT id, nome, ativo FROM campo_locais')).rows;
  const grupos = (await db.query('SELECT id, nome_grupo AS nome, ativo FROM grupos')).rows;
  const territorios = (await db.query('SELECT id, numero, ativo, mapa_grupo_id FROM campo_territorios')).rows;
  const descrever = r => {
    const dirigente = pessoas.find(i => i.id === r.dirigente_publicador_id);
    return {
      data: r.data, horario: r.horario, modalidade: r.modalidade,
      dirigente: dirigente?.nome || dirigente?.apelido || 'A definir',
      local: locais.find(i => i.id === r.local_id)?.nome || 'A definir',
      grupos: r.grupos.map(id => grupos.find(i => i.id === id)?.nome || 'Grupo removido'),
      territorios: fieldOutingTerritorySummary(r, { grupos, territorios }),
      territoriosPorGrupo: Object.entries(r.territorios_por_grupo || {}).filter(([, ids]) => ids.length)
        .map(([id, ids]) => ({ grupo: grupos.find(g => g.id === Number(id))?.nome || 'Grupo removido',
          territorios: ids.map(territorio => territorios.find(t => t.id === territorio)?.numero).filter(Boolean) })),
    };
  };
  const antes = anterior && descrever(anterior);
  if (p.acao === 'excluir') return { anterior, antes, body: { entity: 'saidas', action: 'delete', id: p.id } };
  const input = { ...anterior, observacoes: anterior?.observacoes ?? '', semanas: p.semanas ?? 1 };
  for (const k of ['data', 'horario', 'modalidade']) if (k in p) input[k] = p[k];
  if (typeof input.data !== 'string' || input.data < hoje) throw fieldError('Escolha uma data de hoje em diante.');
  if ('dirigente' in p) input.dirigente_publicador_id = resolver(pessoas, p.dirigente, 'dirigente');
  if ('local' in p) input.local_id = resolver(locais, p.local, 'local');
  let regras = new Map();
  if (p.sugerirPorGrupo || (p.acao === 'criar' && !input.horario)) {
    const dias = ['domingo', 'segunda', 'terca', 'quarta', 'quinta', 'sexta', 'sabado'];
    const dia = dias[new Date(fieldDate(input.data) + 'T12:00:00Z').getUTCDay()];
    const setor = setoresComRegras.find(item => item.id === 'servico_campo');
    const responsavel = await responsavelDasRegrasDoAssistente(db);
    const [salvas] = await lerRegrasSetoriais(db, responsavel, [setor]);
    regras = new Map((salvas?.textos || []).map(linha => [chaveDaRegraDeCampo(linha), linha.slice(linha.indexOf(':') + 1).trim()]).filter(([chave]) => chave));
    const [horario = '', dirigente = ''] = (regras.get(dia) || '').split('|').map(item => item.trim());
    if (!input.horario && /^inativ[oa]$/i.test(horario)) throw fieldError('O dia está inativo nas regras de campo. Informe um horário para uma saída excepcional.', 422);
    input.horario ||= normalizar(horario) === 'pos reuniao' ? 'Pós reunião' : horario;
    if (!input.horario) throw fieldError('Qual é o horário? O dia ainda não tem horário nas regras de Serviço de Campo.', 422);
    if (!input.dirigente_publicador_id && dirigente && !('dirigente' in p)) input.dirigente_publicador_id = resolver(pessoas, dirigente, 'dirigente');
  }
  if (p.grupos) input.grupos = p.grupos.map(n => resolver(grupos, n, 'grupo'));
  const resolverTerritorio = numero => {
    const t = territorios.find(t => t.numero === numero && t.ativo);
    if (!t) throw fieldError('Qual o território correto? O número ' + numero + ' não está ativo.', 422);
    return t.id;
  };
  if (p.territorios) input.territorios = p.territorios.map(resolverTerritorio);
  if (p.grupos && new Set(input.grupos).size !== input.grupos.length)
    throw fieldError('Há grupos repetidos. Quais devem participar?', 422);
  if (p.territorios && new Set(input.territorios).size !== input.territorios.length)
    throw fieldError('Há números de território repetidos. Quais devem ser usados?', 422);
  if (input.modalidade !== 'territorio' && input.territorios?.length)
    throw fieldError('Essa modalidade não usa territórios. Deseja retirar os territórios da saída?', 422);
  if (!p.territoriosPorGrupo && !p.sugerirPorGrupo && Object.keys(input.territorios_por_grupo ?? {}).length &&
      (p.grupos || p.territorios || !usesSingleFieldLeader(input)))
    throw fieldError('Esta mudança afeta a distribuição por grupo. Ajuste os territórios no aplicativo.', 409);
  let avisos = [];
  if (p.sugerirPorGrupo || p.territoriosPorGrupo) {
    if (!usesSingleFieldLeader(input)) throw fieldError('A distribuição por grupo é usada em saídas de território com dirigente único no fim de semana.', 422);
    if (!input.grupos?.length && !p.grupos) input.grupos = grupos.filter(g => g.ativo !== false).map(g => g.id);
    if (!input.grupos?.length) throw fieldError('Informe os grupos participantes.', 422);
    input.territorios = p.territorios ? input.territorios : [];
  }
  if (p.territoriosPorGrupo) {
    const pares = p.territoriosPorGrupo.map(item => [resolver(grupos, item.grupo, 'grupo'), item.territorios.map(resolverTerritorio)]);
    if (new Set(pares.map(([grupo]) => grupo)).size !== pares.length) throw fieldError('Informe cada grupo uma única vez.', 422);
    input.territorios_por_grupo = Object.fromEntries(pares);
  }
  if (p.sugerirPorGrupo) {
    const data = fieldDate(input.data);
    const dia = new Date(data + 'T12:00:00Z').getUTCDay();
    const quantidade = regras.get(dia === 6 ? 'sabado' : 'domingo')?.split('|')[2]?.trim();
    const snapshot = await readFieldService(db, { planejamento: true });
    if (anterior) {
      snapshot.saidas = snapshot.saidas.filter(saida => saida.id !== anterior.id);
      const entregasDaSaida = new Set(anterior.entregas.map(entrega => entrega.id));
      snapshot.designacoes = snapshot.designacoes.filter(entrega => !entregasDaSaida.has(entrega.id));
    }
    const intervalo = Number((regras.get('intervalo minimo') || '10').replace(/\s+dias?$/iu, ''));
    if (!Number.isInteger(intervalo) || intervalo < 10 || intervalo > 365) throw fieldError('Confira o intervalo mínimo nas regras de Serviço de Campo.', 422);
    const prioridade = regras.get('prioridade dos territorios');
    const limites = limitesDePrioridade(prioridade && `Prioridade dos territórios: ${prioridade}`);
    if (!limites) throw fieldError('Confira os limites de prioridade nas regras de Serviço de Campo.', 422);
    const { ordenarTerritorios } = await prioridadeDosTerritorios(db, snapshot, hoje, data, limites);
    let sugestao;
    try {
      sugestao = generateFieldSchedule(snapshot, { inicio: data, fim: data, intervalo, ordenarTerritorios, usarTerritoriosSemGrupo: true,
        regras: [{ ...input, territorios_por_grupo: {}, dia, quantidade: Number(quantidade || 1), reservarPorGrupo: true }] });
    } catch (error) { throw fieldError(error.message, 422); }
    input.territorios_por_grupo = sugestao.rows[0].territorios_por_grupo;
    avisos = sugestao.warnings;
  }
  let record;
  try { record = validateFieldRecord('saidas', input); }
  catch (e) { throw fieldError(e.message); }
  for (const [grupo, ids] of Object.entries(p.territoriosPorGrupo ? record.territorios_por_grupo : {})) {
    if (ids.some(id => territorios.some(t => t.id === id && t.mapa_grupo_id != null && t.mapa_grupo_id !== Number(grupo)))) {
      throw fieldError('Um território está vinculado a outro grupo no mapa. Confira a distribuição.', 422);
    }
  }
  if (p.territoriosPorGrupo && record.territorios.length <
    (p.territorios?.length || 0) + Object.values(record.territorios_por_grupo).flat().length) {
    throw fieldError('Um território aparece na lista avulsa e na distribuição por grupo.', 422);
  }
  if (anterior?.dirigente_id && !anterior.dirigente_publicador_id && !('dirigente' in p))
    throw fieldError('Confira o dirigente do cadastro anterior antes de alterar a saída.', 422);
  if (anterior && Object.keys(record).every(k => k === 'semanas' || JSON.stringify(record[k]) === JSON.stringify(anterior[k])))
    throw fieldError('A saída já está assim. Qual informação deseja mudar?', 422);
  if (record.territorios.length && !record.dirigente_publicador_id) throw fieldError('Quem vai dirigir? Salvar com território registra a entrega automaticamente.', 422);
  const entregas = [];
  for (const id of record.territorios) {
    const fila = anterior?.acompanhamento?.[id]?.queued;
    const numero = territorios.find(t => t.id === id)?.numero;
    const anteriorMesmo = anterior?.dirigente_publicador_id === record.dirigente_publicador_id && anterior.entregas.find(d => d.territorio_id === id);
    const responsavel = anteriorMesmo?.publicador_id || await fieldTerritoryResponsible(db, record, id);
    if (!fila) {
      const conflito = await db.query(`SELECT id FROM campo_designacoes WHERE territorio_id=$1
        AND ($2::text IS NULL OR observacoes IS DISTINCT FROM $2) AND (COALESCE(data_conclusao,data_transferencia,data_devolucao) IS NULL
          OR COALESCE(data_conclusao,data_transferencia,data_devolucao)>$3)`,
      [id, anterior ? 'Entrega registrada pela saída ' + p.id + '.' : null, record.data]);
      if (conflito.rows.length) throw fieldError('O território ' + numero + ' já tem entrega nesse período. Confira as pendências antes de programar.', 409);
    }
    entregas.push({ numero, responsavel, nome: pessoas.find(p => p.id === responsavel)?.nome, fila: Boolean(fila) });
  }
  const body = { entity: 'saidas', action: 'save', record };
  const { dates } = await mutateFieldService(db, body, { validateOutingOnly: true });
  return { anterior, antes, entregas, depois: descrever(record), datas: dates, avisos, body };
}

async function executarCampo(db, titular, pedido, oferta, confirmar) {
  if (confirmar) {
    if (oferta?.tipo !== 'campo' || oferta.id !== pedido.propostaId) return [409, { erro: conflito }];
    if (oferta.confirmada) return [200, oferta.resultado];
    if (oferta.expira <= Date.now()) return [409, { erro: conflito }];
    pedido = oferta.pedido;
  }
  const erro = validarSaidaMuse(pedido);
  if (erro) return [400, { erro }];
  const plano = await planejar(db, pedido, todayInBrazil());
  const assinatura = hashMuse(JSON.stringify(plano));
  const salvar = proposta => db.query('UPDATE muse_piloto SET proposta=$1::jsonb WHERE publicador_id=$2',
    [JSON.stringify(proposta), titular]);
  if (!confirmar) {
    const proposta = { tipo: 'campo', id: randomUUID(), expira: Date.now() + 900000, pedido, assinatura };
    await salvar(proposta);
    return [200, { confirmada: false, propostaId: proposta.id, expiraEm: new Date(proposta.expira).toISOString(),
      acao: pedido.acao, id: pedido.id, antes: plano.antes, depois: plano.depois, datas: plano.datas, avisos: plano.avisos,
      texto: (plano.entregas?.length ? plano.entregas.map(e => (e.fila ? 'Reserva' : 'Entrega automática') + ' do território ' + e.numero + ' para ' + e.nome).join('\n') + (plano.datas.length > 1 ? '\nAs datas seguintes ficam reservadas até encerrar a entrega anterior.' : '') + '\n' : '') +
        (plano.anterior?.entregas?.some(d => !plano.body.record?.territorios.includes(d.territorio_id)) ? 'As entregas retiradas sem progresso serão liberadas. ' : '') +
        (plano.depois?.dirigente && plano.depois.dirigente !== 'A definir' ? 'O dirigente poderá receber o aviso da saída conforme as regras da congregação. ' : '') +
        'Nada foi gravado. Mostre a ação, os dados anteriores e novos e todas as datas. Aguarde confirmação explícita em nova mensagem.' }];
  }
  if (assinatura !== oferta.assinatura) return [409, { erro: conflito }];
  const { id, ids } = await mutateFieldService(db, plano.body);
  await registerAuditLog(db, { userId: titular, action: 'muse_campo_' + pedido.acao, entity: 'campo_saidas',
    entityId: String(id), details: { origem: 'muse', ids, entregas: plano.entregas, antes: plano.antes, depois: plano.depois, datas: plano.datas } });
  if (oferta.expira <= Date.now()) return [409, { erro: conflito }];
  const resultado = { confirmada: true, acao: pedido.acao, ids, texto: 'Agenda de campo atualizada.' };
  await salvar({ tipo: 'campo', id: oferta.id, confirmada: true, resultado });
  return [200, resultado, pedido.acao === 'excluir' ? [] : ids];
}

export function processarCampoMuse(request, confirmar, aposGravar) {
  return processarAcaoMuse(request, {
    confirmar, conflito, aposGravar, executar: executarCampo,
    evento: confirmar ? 'confirmar_campo' : 'preparar_campo',
    acao: confirmar ? 'confirmarSaidaCampo' : 'prepararSaidaCampo',
    negado: 'Habilite a agenda e a edição de saídas de campo nas permissões do Muse.',
    falha: 'Não foi possível atualizar a saída. Confira a agenda antes de tentar novamente.',
  });
}
