import { addCalendarDays, calendarWeekStart } from '../meeting-calendar.js';

// Um atalho só escolhe uma consulta. Nomes, texto livre e resultados não entram no plano.
export const consultasPermitidas = {
  hoje: { acao: 'designacoes', titulo: 'Designações de hoje' },
  semana: { acao: 'designacoes', titulo: 'Designações desta semana' },
  proxima: { acao: 'designacoes', titulo: 'Designações da próxima semana' },
  pendencias: { acao: 'confirmacoes', titulo: 'Pendências de hoje e dos próximos 6 dias' },
  distribuicao: { acao: 'distribuicao', titulo: 'Distribuição de designações deste mês' },
  rodizio: { acao: 'rodizio', titulo: 'Rodízio de Vida e Ministério nos últimos 365 dias' },
  semParte: { acao: 'rodizio', titulo: 'Quem ficou sem parte de Vida e Ministério nos últimos 90 dias' },
};

export function fraseDeConsulta(valor) {
  if (typeof valor !== 'string' || valor.length > 140 || /[\r\n]/.test(valor)) return '';
  const frase = valor.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[¿?!.,]+/g, ' ').trim().replace(/\s+/g, ' ');
  if (frase.length < 6 || !/^[a-z]+(?: [a-z]+)+$/.test(frase)) return '';
  if (/\b(?:cadastro|contato|endereco|telefone|email|horas|relatorio|senha|dados|regra|regras|salve|salvar|confirme|exclua|remova|troque|designe|substitua|envie|importe|anexo)\b/.test(frase)) return '';
  if (/\bconfirmar\b/.test(frase) && !/^quem (?:falta|ainda precisa) confirmar$/.test(frase)) return '';
  return frase;
}

// As famílias preservam o sentido, a negação e o período. Nunca remova nomes
// ou datas para forçar a correspondência com uma consulta genérica.
const familias = {
  pendencias: [
    'quem falta responder', 'quem ainda não confirmou', 'quais estão pendentes', 'quem ainda não deu retorno',
    'quem ainda não respondeu', 'quem não respondeu', 'quem não confirmou', 'quem está sem resposta',
    'quem está pendente', 'quais são as pendências', 'quem falta confirmar', 'quem não deu retorno',
    'quais designações estão pendentes', 'quem ainda precisa responder', 'quem ainda precisa confirmar',
    'quem ficou de responder', 'quem está faltando responder', 'quem ainda está sem resposta',
  ],
  hoje: ['quem está escalado hoje', 'qual a escala de hoje', 'quem está na escala hoje', 'quem tem parte hoje'],
  semana: ['quem está escalado esta semana', 'qual a escala desta semana', 'quem está na escala desta semana', 'quem tem parte esta semana'],
  proxima: ['quem está escalado na próxima semana', 'qual a escala da semana que vem', 'quem está na escala da próxima semana', 'quem tem parte semana que vem'],
  distribuicao: ['como está a divisão das partes', 'como estão distribuídas as partes', 'como ficou a divisão das designações', 'como está a distribuição das partes'],
  rodizio: ['quem está esquecido', 'quem está há mais tempo sem parte', 'quem faz tempo que não recebe parte', 'quem está há mais tempo sem designação'],
  semParte: ['quem ficou sem oportunidade', 'quem não recebeu nenhuma parte', 'quem ficou sem parte', 'quem está sem designação'],
};

const gruposPorFrase = new Map(Object.entries(familias).flatMap(([grupo, perguntas]) =>
  perguntas.map(pergunta => [fraseDeConsulta(pergunta), grupo])));

export function variantesDeConsulta(frase) {
  const base = frase.replace(/^(?:(?:por favor|por gentileza) )?(?:(?:voce )?(?:pode|poderia) (?:me )?(?:dizer|mostrar|informar) |me (?:diga|mostre) )?/, '')
    .replace(/ (?:por favor|por gentileza)$/, '');
  const grupo = gruposPorFrase.get(base);
  const equivalentes = grupo ? familias[grupo] : [base];
  const frases = new Set([frase]);
  for (const equivalente of equivalentes) {
    const expressao = fraseDeConsulta(equivalente);
    if (!expressao) continue;
    for (const prefixo of ['', 'por favor ', 'por gentileza ', 'me diga ', 'me mostre ', 'pode me dizer ', 'poderia me dizer ']) {
      frases.add(prefixo + expressao);
    }
    frases.add(expressao + ' por favor');
    frases.add(expressao + ' por gentileza');
  }
  return { grupo, frases: [...frases], exemplos: equivalentes.filter(item => fraseDeConsulta(item) !== base).slice(0, 3) };
}

export function planoDaInterpretacao(chave, hoje) {
  if (typeof chave !== 'string' || !Object.hasOwn(consultasPermitidas, chave)) return null;
  const { acao } = consultasPermitidas[chave];
  if (chave === 'hoje') return { acao, inicio: hoje, fim: hoje };
  if (chave === 'pendencias') return { acao, estado: 'pendentes', inicio: hoje, fim: addCalendarDays(hoje, 6) };
  if (chave === 'semParte') return { acao, dias: 90, semParte: true };
  if (chave === 'rodizio') return { acao, dias: 365 };
  if (chave === 'distribuicao') {
    const [ano, mes] = hoje.split('-').map(Number);
    return { acao, inicio: hoje.slice(0, 8) + '01', fim: new Date(Date.UTC(ano, mes, 0)).toISOString().slice(0, 10) };
  }
  const inicio = addCalendarDays(calendarWeekStart(hoje), chave === 'proxima' ? 7 : 0);
  return { acao, inicio, fim: addCalendarDays(inicio, 6) };
}
