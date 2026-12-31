import { randomUUID } from 'node:crypto';
import { todayInBrazil } from './alerts.js';
import { registerAuditLog } from './audit-log.js';
import { hashMuse } from './muse-server.js';
import { processarAcaoMuse } from './muse-acao.js';
import { fieldTerritoryResponsible } from './field-territory-responsibility.js';
import { fieldError, mutateFieldService } from './field-service-server.js';
import { validateFieldRecord, fieldOutingTerritorySummary, usesSingleFieldLeader } from './field-service.js';

const conflito = 'A prévia expirou ou a agenda mudou. Consulte a agenda e confirme uma nova prévia.';
const normalizar = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/\s+/g, ' ');
const nome = s => typeof s === 'string' && s.trim() && s.length <= 150;
const lista = (v, teste) => Array.isArray(v) && v.length <= 100 && v.every(teste);
const inteiro = n => Number.isSafeInteger(n) && n > 0 && n <= 2147483647;

export function validarSaidaMuse(p) {
  if (!p || typeof p !== 'object' || Array.isArray(p) || !['criar', 'alterar', 'excluir'].includes(p.acao)) return 'Deseja criar, alterar ou excluir uma saída?';
  const criar = p.acao === 'criar';
  if (criar ? 'id' in p : !inteiro(p.id)) return 'Consulte a agenda e use o ID apenas para alterar ou excluir.';
  const campos = ['data', 'horario', 'modalidade', 'dirigente', 'local', 'grupos', 'territorios'];
  const aceitos = criar ? ['acao', 'semanas', ...campos] : p.acao === 'alterar' ? ['acao', 'id', ...campos] : ['acao', 'id'];
  if (Object.keys(p).some(k => !aceitos.includes(k))) return 'Confira os campos permitidos para esta operação.';
  if (p.acao === 'alterar' && !campos.some(k => k in p)) return 'O que deseja alterar nessa saída?';
  if (criar && (!p.data || !p.horario || !p.modalidade)) return 'Qual a data, o horário e a modalidade da saída?';
  if ('semanas' in p && (!inteiro(p.semanas) || p.semanas > 12)) return 'Por quantas semanas, de 1 a 12?';
  if (['dirigente', 'local'].some(k => k in p && p[k] !== null && !nome(p[k]))) return 'Qual o nome do dirigente ou do local?';
  if ('grupos' in p && !lista(p.grupos, nome)) return 'Quais os nomes dos grupos?';
  if ('territorios' in p && !lista(p.territorios, inteiro)) return 'Quais os números dos territórios?';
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
  const grupos = (await db.query(`SELECT id, nome_grupo AS nome, ativo,
    (to_jsonb(g)->>'superintendente_id')::int AS superintendente FROM grupos g`)).rows;
  const territorios = (await db.query('SELECT id, numero, ativo FROM campo_territorios')).rows;
  const descrever = r => {
    const dirigente = pessoas.find(i => i.id === r.dirigente_publicador_id);
    return {
      data: r.data, horario: r.horario, modalidade: r.modalidade,
      dirigente: dirigente?.nome || dirigente?.apelido || 'A definir',
      local: locais.find(i => i.id === r.local_id)?.nome || 'A definir',
      grupos: r.grupos.map(id => grupos.find(i => i.id === id)?.nome || 'Grupo removido'),
      territorios: fieldOutingTerritorySummary(r, { grupos, territorios }),
    };
  };
  const antes = anterior && descrever(anterior);
  if (p.acao === 'excluir') return { anterior, antes, body: { entity: 'saidas', action: 'delete', id: p.id } };
  const input = { ...anterior, observacoes: anterior?.observacoes ?? '', semanas: p.semanas ?? 1 };
  for (const k of ['data', 'horario', 'modalidade']) if (k in p) input[k] = p[k];
  if (typeof input.data !== 'string' || input.data < hoje) throw fieldError('Escolha uma data de hoje em diante.');
  if ('dirigente' in p) input.dirigente_publicador_id = resolver(pessoas, p.dirigente, 'dirigente');
  if ('local' in p) input.local_id = resolver(locais, p.local, 'local');
  if (p.grupos) input.grupos = p.grupos.map(n => resolver(grupos, n, 'grupo'));
  if (p.territorios) input.territorios = p.territorios.map(numero => {
    const t = territorios.find(t => t.numero === numero && t.ativo);
    if (!t) throw fieldError('Qual o território correto? O número ' + numero + ' não está ativo.', 422);
    return t.id;
  });
  if (p.grupos && new Set(input.grupos).size !== input.grupos.length)
    throw fieldError('Há grupos repetidos. Quais devem participar?', 422);
  if (p.territorios && new Set(input.territorios).size !== input.territorios.length)
    throw fieldError('Há números de território repetidos. Quais devem ser usados?', 422);
  if (input.modalidade !== 'territorio' && input.territorios?.length)
    throw fieldError('Essa modalidade não usa territórios. Deseja retirar os territórios da saída?', 422);
  if (Object.keys(input.territorios_por_grupo ?? {}).length &&
      (p.grupos || p.territorios || !usesSingleFieldLeader(input)))
    throw fieldError('Esta mudança afeta a distribuição por grupo. Ajuste os territórios no aplicativo.', 409);
  let record;
  try { record = validateFieldRecord('saidas', input); }
  catch (e) { throw fieldError(e.message); }
  if (record.dirigente_publicador_id && new Date(record.data + 'T12:00:00Z').getUTCDay() === 6 &&
      !grupos.some(g => g.ativo !== false && g.superintendente === record.dirigente_publicador_id))
    throw fieldError('Para sábado, qual superintendente de grupo ativo vai dirigir?', 422);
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
  return { anterior, antes, entregas, depois: descrever(record), datas: dates, body };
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
      acao: pedido.acao, id: pedido.id, antes: plano.antes, depois: plano.depois, datas: plano.datas,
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
