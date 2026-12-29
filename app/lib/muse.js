import { addCalendarDays, isCalendarDate } from './meeting-calendar.js';

export const escoposMuse = {
  designacoes: 'Designações por data, parte ou publicador',
  confirmacoes: 'Confirmações, recusas e pendências por publicador',
  assistencia: 'Assistência das reuniões em números gerais',
  horas: 'Horas de serviço de campo por grupo, sem nomes',
};

export function escoposValidos(lista) {
  return Array.isArray(lista) && lista.length > 0 && lista.length === new Set(lista).size &&
    lista.every(item => typeof item === 'string' && Object.hasOwn(escoposMuse, item));
}

const campos = {
  designacoes: ['pessoa', 'parte'],
  confirmacoes: ['pessoa', 'estado'],
  assistencia: ['tipo'],
  horas: ['grupo', 'modo'],
};

export function planoMuse(dados, hoje) {
  const op = dados?.operacao;
  if (!escoposValidos([op])) return { erro: 'Qual consulta deseja fazer? Escolha designacoes, confirmacoes, assistencia ou horas.' };
  const permitidos = ['operacao', 'inicio', 'fim', ...campos[op]];
  if (Object.keys(dados).some(k => !permitidos.includes(k))) return { erro: 'Quais filtros deseja usar? Estão disponíveis ' + permitidos.slice(1).join(', ') + '.' };
  const { inicio, fim } = dados;
  if (![inicio, fim].every(d => isCalendarDate(d) && d >= '1900-01-01' && d < '9999-01-01') || fim < inicio)
    return { erro: 'Quais são as datas inicial e final em AAAA-MM-DD?' };
  if (['designacoes', 'confirmacoes'].includes(op)) {
    if (fim > addCalendarDays(inicio, 62)) return { erro: 'Qual intervalo de até 63 dias deseja consultar?' };
    for (const k of ['pessoa', 'parte']) {
      if (k in dados && (typeof dados[k] !== 'string' || dados[k].length > 100 || !/\p{L}/u.test(dados[k])))
        return { erro: k === 'pessoa' ? 'Qual é o nome ou apelido do publicador?' : 'Qual é o nome da parte?' };
    }
    if (op === 'designacoes') return { acao: op, inicio, fim, pessoa: dados.pessoa, parte: dados.parte };
    if (inicio < hoje) return { erro: 'As confirmações estão disponíveis a partir de hoje. Qual período futuro deseja consultar?' };
    const { estado = 'todas' } = dados;
    if (!['todas', 'pendentes', 'recusadas', 'confirmadas'].includes(estado)) return { erro: 'Deseja todas, pendentes, recusadas ou confirmadas?' };
    return { acao: op, inicio, fim, pessoa: dados.pessoa, estado };
  }
  if (inicio > hoje || fim > addCalendarDays(inicio, 365)) return { erro: 'Qual intervalo de até 366 dias, iniciado até hoje, deseja consultar?' };
  if (op === 'assistencia') {
    if ('tipo' in dados && !['Meio de Semana', 'Fim de Semana'].includes(dados.tipo)) return { erro: 'Quer reuniões de meio de semana, de fim de semana ou ambas?' };
    return { acao: op, inicio, fim: fim > hoje ? hoje : fim, tipo: dados.tipo ?? null };
  }
  if (!inicio.endsWith('-01') || !addCalendarDays(fim, 1).endsWith('-01')) return { erro: 'As horas são mensais. Quais meses completos deseja consultar?' };
  const { grupo, modo } = dados;
  if (!['todos', 'regular', 'especial', 'auxiliar', 'anciao', 'servo_ministerial'].includes(grupo)) return { erro: 'De qual grupo deseja consultar as horas?' };
  if (!['total', 'mensal'].includes(modo)) return { erro: 'Quer a soma total ou o detalhamento mensal?' };
  return { acao: 'horas-servico', periodo: { inicio, fim }, grupo, modo };
}
