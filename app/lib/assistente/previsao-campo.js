import { addCalendarDays, isCalendarDate } from '../meeting-calendar.js';
import { formatDateBR } from '../date-format.js';

const diasEntre = (inicio, fim) => (Date.parse(fim) - Date.parse(inicio)) / 86400000;
const numeroBR = n => n.toLocaleString('pt-BR', { maximumFractionDigits: 2 });
const iso = d => d.toISOString().slice(0, 10);

function prazo(t, hoje) {
  const [ano, mes, dia] = hoje.split('-').map(Number);
  const data = /\b(?:ate|para|em) (?:o dia |dia )?(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/.exec(t);
  if (data) return data[3] + '-' + data[2].padStart(2, '0') + '-' + data[1].padStart(2, '0');
  if (/\b(?:fim|final) (?:do|deste|desse) mes\b/.test(t)) return iso(new Date(Date.UTC(ano, mes, 0)));
  if (/\b(?:fim|final) (?:do|deste|desse) ano\b/.test(t)) return ano + '-12-31';
  const duracao = /\b(?:em|daqui a|nas proximas|nos proximos|dentro de) (\d+|um|uma|duas|dois|tres|quatro|seis|oito|doze) (dias?|semanas?|mes(?:es)?)\b/.exec(t);
  if (duracao) {
    const n = Number(duracao[1]) || ({ um: 1, uma: 1, duas: 2, dois: 2, tres: 3, quatro: 4, seis: 6, oito: 8, doze: 12 })[duracao[1]];
    if (!n || n > 3660) return '';
    if (duracao[2].startsWith('mes')) {
      const ultimo = new Date(Date.UTC(ano, mes + n, 0)).getUTCDate();
      return iso(new Date(Date.UTC(ano, mes - 1 + n, Math.min(dia, ultimo))));
    }
    return addCalendarDays(hoje, n * (duracao[2].startsWith('semana') ? 7 : 1));
  }
  if (/\bate\b/.test(t)) return '';
  return null;
}

export function pedidoDePrevisao(t, hoje, anterior, inicioPadrao) {
  const assunto = /\b(?:territorios?|cobertura|servico de campo|saidas? de campo|alertas? de campo)\b/.test(t);
  if (!assunto && !anterior) return null;
  if (/\b(?:privilegios?|vida e ministerio|publicadores?|horas?|designacoes|reunioes?|limpeza|agende|monte|cadastre|planeje|regras?|previsao do tempo|chuva)\b/.test(t)) return null;
  const contexto = anterior?.modo === 'previsao';
  const alerta = /\b(?:alertas?|esquecidos|saidas? (?:de campo )?(?:estao |ficaram )?sem (?:resultado|registro)|entregas? (?:em atraso|atrasadas?))\b/.test(t);
  const previsao = /\b(?:previsao|estimativa|quanto tempo (?:ainda )?(?:falta|levar|precis|demor)|quando (?:vamos|termin|consegu|complet)|metas?\b|ritmo|por semana|cobrir todos|cobrir tudo|completar a cobertura|atingir \d+|concluir todos|fechar a cobertura)/.test(t);
  const continuacao = contexto && /^(?:e |agora )?(?:em \w+ (?:dias?|semanas?|meses)|ate |para \d+%|se (?:quisermos|for)|\d+%)/.test(t);
  if (!alerta && !previsao && !continuacao) return null;
  if (!assunto && !continuacao && !/^(?:e |qual |quais |quanto |quantos |quando |mostre |ver |alertas|previsao|como )/.test(t)) return null;
  const herdar = anterior?.fim === hoje && ['cobertura', 'previsao', 'alertas', 'faltam'].includes(anterior.modo);
  const base = { acao: 'metricas-campo', inicio: herdar ? anterior.inicio : inicioPadrao, fim: hoje };
  if (alerta) return { ...base, modo: 'alertas' };
  const percentual = /(-?\d+(?:[.,]\d+)?)\s*(?:%|por cento)/.exec(t);
  const meta = percentual ? Number(percentual[1].replace(',', '.')) : contexto && !/\b(?:todos|tudo)\b/.test(t) ? anterior.meta : 100;
  const ciclo = /\ba cada\b/.test(t);
  const limite = prazo(t.replace(/\ba cada\b/, 'em'), hoje) ?? (ciclo ? '' : null);
  const anteriorValido = contexto && anterior.prazo > hoje;
  return { ...base, modo: 'previsao', meta, prazo: limite ?? (anteriorValido ? anterior.prazo : addCalendarDays(hoje, 28)),
    ...(ciclo && { ciclo: true }), ...(limite == null && !anteriorValido && { padrao: true }) };
}

export function preverCobertura(itens, pedido, hoje) {
  const { inicio, prazo, meta } = pedido;
  if (!isCalendarDate(prazo) || prazo <= hoje || !(meta > 0 && meta <= 100)) {
    return 'Informe uma meta entre 1% e 100% e um prazo futuro. Por exemplo, “Quantos territórios por semana para atingir 90% em 6 semanas?”.';
  }
  const cobertos = itens.filter(i => i.total > 0).length;
  const objetivo = Math.ceil(itens.length * meta / 100);
  const faltam = pedido.ciclo ? objetivo : Math.max(0, objetivo - cobertos);
  const partes = ['### Previsão de cobertura da congregação',
    'De ' + formatDateBR(inicio) + ' a ' + formatDateBR(hoje) + ', **' + cobertos + ' de ' + itens.length +
    ' territórios ativos** tiveram conclusão (' + numeroBR(100 * cobertos / itens.length) + '%).'];
  if (!faltam) return [...partes, 'A meta de **' + numeroBR(meta) + '%** já foi atingida neste período.'].join('\n\n');

  const recentes = itens.filter(i => i.ultima && diasEntre(i.ultima, hoje) >= 0 && diasEntre(i.ultima, hoje) < 90).length;
  const dias = diasEntre(hoje, prazo);
  const porSemana = Math.min(faltam, Math.ceil(faltam * 7 / dias));
  if (pedido.padrao) partes.push('Como você não indicou um prazo, usei as próximas quatro semanas para calcular a meta semanal.');
  if (pedido.ciclo) partes.push('Para um novo ciclo de ' + dias + ' dias, a meta de **' + numeroBR(meta) + '%** exige **' +
    objetivo + (objetivo === 1 ? ' território distinto**.' : ' territórios distintos**.') + ' O ciclo começa amanhã e termina em ' + formatDateBR(prazo) + '.');
  else partes.push('Para chegar a **' + numeroBR(meta) + '%** até **' + formatDateBR(prazo) + '** faltam **' +
    faltam + (faltam === 1 ? ' território**.' : ' territórios**.'));
  partes.push(
    (dias < 7 ? 'Conclua o restante ' + (dias === 1 ? 'até amanhã.' : 'nos próximos ' + dias + ' dias.')
      : 'Meta semanal de **' + porSemana + (porSemana === 1 ? ' território**' : ' territórios**') + ' ainda sem conclusão no ciclo, até atingir o objetivo.'));
  if (recentes) {
    const estimativa = Math.ceil(faltam * 90 / recentes);
    partes.push('Nos últimos 90 dias, ' + recentes + (recentes === 1 ? ' território distinto teve conclusão' : ' territórios distintos tiveram conclusão') +
      ' (' + numeroBR(recentes * 7 / 90) + ' por semana). Mantendo esse ritmo, a estimativa é de **' +
      estimativa + (estimativa === 1 ? ' dia**' : ' dias**') + ', com conclusão em **' +
      formatDateBR(addCalendarDays(hoje, estimativa)) + '**, ' + (estimativa <= dias ? 'dentro do prazo.' : 'após o prazo.'));
  } else {
    partes.push('Sem conclusões nos últimos 90 dias, ainda não há base para estimar uma data de término.');
  }
  partes.push('A projeção mantém o início do ' + (pedido.ciclo ? 'novo ciclo' : 'período') + ' fixo e supõe que o trabalho futuro priorize territórios ainda sem conclusão nesse período. Repetições e saídas agendadas não aumentam a cobertura.');
  return partes.join('\n\n');
}

function listar(itens, descrever) {
  const texto = itens.slice(0, 8).map(descrever).join(', ');
  return itens.length + (texto ? ' · ' + texto : '') + (itens.length > 8 ? ' e mais ' + (itens.length - 8) : '');
}

export async function alertasDeCampo(db, itens, pedido, hoje, limites) {
  // Mesma associação de entregas que fieldOutingResults. A ausência de um
  // resultado explícito não implica pendência se a entrega já foi encerrada.
  const { rows } = await db.query(`SELECT s.id, s.data::text AS data, s.horario,
      array_agg(DISTINCT t.numero ORDER BY t.numero) AS numeros
    FROM campo_saidas s JOIN campo_territorios t ON t.id = ANY(s.territorios) AND t.ativo
    WHERE s.modalidade = 'territorio' AND s.data >= $1::date AND s.data < $2::date
      AND NOT EXISTS (SELECT 1 FROM campo_saida_resultados r WHERE r.saida_id = s.id
        AND r.territorio_id = t.id AND r.data <= $2::date)
      AND NOT EXISTS (SELECT 1 FROM campo_designacoes d WHERE d.territorio_id = t.id
        AND d.observacoes = 'Entrega registrada pela saída ' || s.id || '.'
        AND (d.data_conclusao <= $2::date OR d.data_transferencia <= $2::date))
    GROUP BY s.id, s.data, s.horario ORDER BY s.data, s.horario, s.id`, [pedido.inicio, hoje]);
  const urgentes = itens.filter(i => i.estado === 'Urgente').sort((a, b) => b.idade - a.idade);
  const semHistorico = itens.filter(i => !i.ultima && !i.aberto);
  const atrasadas = itens.filter(i => i.entrega && diasEntre(i.entrega, hoje) > 30)
    .sort((a, b) => a.entrega.localeCompare(b.entrega));
  const repetidos = itens.filter(i => i.total >= 2).sort((a, b) => b.total - a.total);
  const faltam = itens.filter(i => !i.total).length;
  const partes = ['### Alertas de campo da congregação · ' + formatDateBR(hoje),
    '| Situação atual | Quantidade e territórios |\n| --- | --- |\n' +
    '| Sem histórico e sem entrega aberta | ' + listar(semHistorico, i => i.numero) + ' |\n' +
    '| Mais de ' + limites[2] + ' dias sem conclusão e sem entrega aberta | ' + listar(urgentes, i => i.numero + ' (' + i.idade + ' dias)') + ' |\n' +
    '| Entregas abertas há mais de 30 dias | ' + listar(atrasadas, i => i.numero + ' (' + diasEntre(i.entrega, hoje) + ' dias)') + ' |',
    'Desde ' + formatDateBR(pedido.inicio) + ', **' + rows.length + (rows.length === 1 ? ' saída anterior a hoje tem' : ' saídas anteriores a hoje têm') + ' território sem resultado registrado.'];
  if (rows.length) partes.push(rows.slice(0, 6).map(s => '- ' + formatDateBR(s.data) + ' às ' + String(s.horario).slice(0, 5) +
    ' · ' + (s.numeros.length === 1 ? 'Território ' : 'Territórios ') + s.numeros.join(', ')).join('\n') +
    (rows.length > 6 ? '\n- Mais ' + (rows.length - 6) + ' saídas.' : ''));
  if (faltam && repetidos.length) partes.push('No mesmo período, ' + faltam + (faltam === 1 ? ' território ficou' : ' territórios ficaram') +
    ' sem conclusão. Territórios com repetições no período · ' + listar(repetidos, i => i.numero + ' (' + i.total + ' vezes)') + '.');
  if (!rows.length && !urgentes.length && !semHistorico.length && !atrasadas.length && !(faltam && repetidos.length)) partes.push('Nenhum alerta pelos critérios atuais.');
  return partes.join('\n\n');
}
