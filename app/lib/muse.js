import { addCalendarDays, isCalendarDate } from './meeting-calendar.js';

export const acoesTerritorio = {
  resultado: 'registrar_resultado_campo',
  transferir: 'transferir_campo',
  lembrar: 'lembrar_campo',
};
export const escoposTerritorio = Object.values(acoesTerritorio);
export const visoesTerritorio = ['pendencias', 'atrasados', 'parciais', 'disponiveis', 'reservados', 'historico', 'revisao', 'situacao'];
export const escoposMuse = {
  designacoes: 'Designações por data, parte ou publicador',
  confirmacoes: 'Confirmações, recusas e pendências por publicador',
  registrar_visitantes: 'Registrar visitantes presenciais e pelo Zoom após confirmação',
  registrar_discursos: 'Registrar discursos públicos após confirmação',
  registrar_presencas: 'Abrir a lista da reunião e registrar presenças por nome, presencialmente ou pelo Zoom, após confirmação',
  assistencia: 'Assistência das reuniões em números gerais',
  consultar_presencas: 'Consultar os nomes dos publicadores presentes em uma reunião',
  horas: 'Horas de serviço de campo por grupo, sem nomes',
  registrar_resultado_campo: 'Registrar resultados de território após confirmação',
  transferir_campo: 'Transferir uma entrega de território após confirmação',
  lembrar_campo: 'Enviar lembretes de resultados após confirmação',
  editar_campo: 'Criar, alterar e excluir saídas de campo após confirmação',
  agenda_campo: 'Agenda de serviço de campo — saídas, dirigentes e territórios',
  territorios_campo: 'Consultar situação, pendências, histórico e revisão dos territórios',
  mapas_territorios: 'Consultar mapas dos territórios — links compartilháveis e localização no Google Maps',
  avisos_recusas: 'Sininho — recusas das áreas sob minha responsabilidade, com nome, parte e data',
  pdf_designacoes: 'Gerar PDFs das escalas, incluindo serviço de campo, por link temporário. Quem receber o link poderá baixar por 10 minutos.',
  sugerir_vida_ministerio: 'Sugerir a escala de Vida e Ministério com as partes importadas',
  gravar_vida_ministerio: 'Gravar as sugestões de Vida e Ministério após confirmar a prévia',
  substituir: 'Substituir publicadores em Vida e Ministério e privilégios mecânicos',
};

export function escoposValidos(lista) {
  return Array.isArray(lista) && lista.length > 0 &&
    (!lista.some(op => escoposTerritorio.includes(op)) || lista.includes('territorios_campo')) &&
    (!lista.includes('editar_campo') || lista.includes('agenda_campo')) &&
    (!lista.includes('gravar_vida_ministerio') || lista.includes('sugerir_vida_ministerio')) && lista.length === new Set(lista).size &&
    lista.every(item => typeof item === 'string' && Object.hasOwn(escoposMuse, item));
}

const campos = {
  designacoes: ['pessoa', 'parte', 'pagina'],
  confirmacoes: ['pessoa', 'estado', 'pagina'],
  assistencia: ['tipo'],
  consultar_presencas: ['data', 'tipo'],
  horas: ['grupo', 'modo'],
  agenda_campo: ['dirigente', 'pagina', 'incluirDistribuicao'],
  territorios_campo: ['visao', 'numero', 'responsavel', 'pagina'],
  mapas_territorios: ['numeros', 'saidaId'],
  avisos_recusas: ['apos'],
  pdf_designacoes: ['area'],
  sugerir_vida_ministerio: [],
};

export function planoMuse(dados, hoje) {
  const op = dados?.operacao;
  if (!escoposValidos([op]) || !Object.hasOwn(campos, op)) return { erro: 'Qual consulta deseja fazer? Escolha ' + Object.keys(campos).join(', ') + '.' };
  if (op === 'consultar_presencas') {
    const { data, tipo = null } = dados;
    if (Object.keys(dados).some(k => !['operacao', ...campos[op]].includes(k)) ||
        !isCalendarDate(data) || data < '1900-01-01' || data > hoje)
      return { erro: 'Qual é a data da reunião? Escolha hoje ou uma data anterior.' };
    if ('tipo' in dados && !['Meio de Semana', 'Fim de Semana'].includes(tipo))
      return { erro: 'Quer a reunião de meio de semana, a de fim de semana ou ambas?' };
    return { acao: op, data, tipo };
  }
  if (op === 'territorios_campo') {
    const { visao, numero, responsavel, pagina = 1, inicio, fim } = dados;
    if (Object.keys(dados).some(k => !['operacao','inicio','fim', ...campos[op]].includes(k)) ||
        !visoesTerritorio.includes(visao) || !Number.isSafeInteger(pagina) || pagina < 1 ||
        (numero !== undefined && (!Number.isInteger(numero) || numero < 1 || numero > 2147483647)) ||
        (visao === 'historico' && !numero) ||
        (responsavel !== undefined && (typeof responsavel !== 'string' || !/\p{L}/u.test(responsavel) || responsavel.length > 100)))
      return { erro: 'Confira a visão, o número do território, o responsável e a página. Para histórico informe o número.' };
    if ((inicio !== undefined || fim !== undefined) && (!['reservados','historico','revisao'].includes(visao) ||
        !isCalendarDate(inicio) || !isCalendarDate(fim) || fim < inicio))
      return { erro: 'Use início e fim válidos apenas para reservas, revisão ou histórico.' };
    return { acao: op, visao, numero, responsavel, pagina, inicio, fim };
  }
  if (op === 'mapas_territorios') {
    if (Object.hasOwn(dados, 'saidaId')) {
      if (Object.keys(dados).length !== 2 || !Number.isInteger(dados.saidaId) || dados.saidaId < 1 || dados.saidaId > 2147483647)
        return { erro: 'Qual saída deseja compartilhar? Consulte a agenda e envie apenas o ID da saída.' };
      return { acao: op, saidaId: dados.saidaId };
    }
    const { numeros } = dados;
    if (Object.keys(dados).some(k => k !== 'operacao' && k !== 'numeros') ||
        !Array.isArray(numeros) || !numeros.length || numeros.length > 20 ||
        numeros.some(n => !Number.isInteger(n) || n < 1 || n > 2147483647))
      return { erro: 'De quais territórios deseja os mapas? Informe até 20 números positivos por consulta.' };
    return { acao: op, numeros: [...new Set(numeros)] };
  }
  if (op === 'avisos_recusas') {
    if (Object.keys(dados).some(k => k !== 'operacao' && k !== 'apos') ||
        ('apos' in dados && (typeof dados.apos !== 'string' || !/^(0|[1-9]\d{0,18})$/.test(dados.apos) ||
          BigInt(dados.apos) > 9223372036854775807n))) {
      return { erro: 'Use apenas operacao e o cursor de texto em apos. Na primeira verificação, omita apos.' };
    }
    return { acao: op, apos: dados.apos };
  }
  const permitidos = ['operacao', 'inicio', 'fim', ...campos[op]];
  if (Object.keys(dados).some(k => !permitidos.includes(k))) return { erro: 'Quais filtros deseja usar? Estão disponíveis ' + permitidos.slice(1).join(', ') + '.' };
  const { inicio, fim } = dados;
  if (![inicio, fim].every(d => isCalendarDate(d) && d >= '1900-01-01' && d < '9999-01-01') || fim < inicio)
    return { erro: 'Quais são as datas inicial e final em AAAA-MM-DD?' };
  if (op === 'sugerir_vida_ministerio') {
    if (fim < hoje || fim > addCalendarDays(inicio, 30))
      return { erro: 'Para qual período atual ou futuro de até 31 dias deseja uma prévia?' };
    return { acao: 'vida_ministerio', inicio, fim };
  }
  if (op === 'pdf_designacoes') {
    if (!['vida_ministerio', 'privilegios_mecanicos', 'limpeza', 'servico_campo'].includes(dados.area))
      return { erro: 'Qual PDF deseja gerar? Vida e Ministério, privilégios mecânicos, limpeza ou serviço de campo?' };
    if (dados.area === 'servico_campo' && fim > '2200-12-31') return { erro: 'Qual período de serviço de campo até 2200 deseja consultar?' };
    if (fim > addCalendarDays(inicio, 30)) return { erro: 'Qual período de até 31 dias deseja exportar?' };
    return { acao: op, inicio, fim, area: dados.area };
  }
  if (op === 'agenda_campo') {
    if ('pagina' in dados && (!Number.isSafeInteger(dados.pagina) || dados.pagina < 1))
      return { erro: 'Qual página deseja consultar? Informe um número inteiro a partir de 1.' };
    if (fim > addCalendarDays(inicio, 62)) return { erro: 'Qual intervalo de até 63 dias deseja consultar?' };
    if ('dirigente' in dados && (typeof dados.dirigente !== 'string' || dados.dirigente.length > 100 || !/\p{L}/u.test(dados.dirigente)))
      return { erro: 'Qual é o nome ou apelido do dirigente?' };
    if ('incluirDistribuicao' in dados && typeof dados.incluirDistribuicao !== 'boolean') return { erro: 'Confira a opção de incluir a distribuição.' };
    return { acao: op, inicio, fim, dirigente: dados.dirigente, ...(dados.incluirDistribuicao ? { incluirDistribuicao: true } : {}) };
  }
  if (['designacoes', 'confirmacoes'].includes(op)) {
    if ('pagina' in dados && (!Number.isSafeInteger(dados.pagina) || dados.pagina < 1))
      return { erro: 'Qual página deseja consultar? Informe um número inteiro a partir de 1.' };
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
