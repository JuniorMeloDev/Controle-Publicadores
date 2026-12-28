import { meses, planejarConsultaEmContexto } from './planejamento.js';
import { ultimaConsulta } from './politica.js';

const normalizar = s => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim().replace(/[.?!]+$/, '');
const temas = {
  assistencia: {
    texto: 'Você quer a média das reuniões, a frequência de cada publicador ou os dados de uma pessoa específica?',
    opcoes: ['Média das reuniões', 'Por publicador', 'Uma pessoa específica'],
    consultas: ['Assistência das reuniões', 'Assistência por publicador', 'Assistência individual'],
  },
  campo: {
    texto: 'Sobre o serviço de campo, você quer ver a cobertura, a agenda de saídas ou o histórico de um território?',
    opcoes: ['Cobertura dos territórios', 'Agenda de campo', 'Histórico de um território'],
  },
  agenda: {
    texto: 'Você quer consultar as designações, conferir as confirmações ou ver a distribuição das partes?',
    opcoes: ['Designações', 'Confirmações', 'Distribuição das partes'],
  },
  regras: {
    texto: 'Para qual área é a regra que você quer consultar ou cadastrar?',
    opcoes: ['Vida e Ministério', 'Privilégios Mecânicos', 'Serviço de Campo'],
  },
  cadastro: {
    texto: 'Você procura uma lista por função ou informações sobre uma pessoa específica?',
    opcoes: ['Listar anciãos', 'Listar servos ministeriais', 'Dados de um publicador'],
    consultas: ['Liste os anciãos', 'Liste os servos ministeriais', 'Dados do publicador'],
  },
  anexo: {
    texto: 'O que você quer que eu faça com o arquivo?',
    opcoes: ['Resuma o conteúdo', 'Extraia os dados em tabela', 'Confira as datas'],
  },
  escrita: {
    texto: 'Para quem é o texto e qual é a informação principal que precisa aparecer?',
    opcoes: [],
  },
  geral: {
    texto: 'Qual assunto você quer consultar? Pode escolher uma opção ou me dizer outro assunto.',
    opcoes: ['Assistência das reuniões', 'Designações', 'Serviço de campo', 'Publicadores'],
    consultas: ['Assistência das reuniões', 'Designações', 'Cobertura dos territórios', 'Publicadores'],
  },
};

const agendas = new Map([
  ['designacoes', ['designacoes', 'as designações']],
  ['confirmacoes', ['confirmacoes', 'as confirmações']],
  ['distribuicao das partes', ['distribuicao', 'a distribuição das partes']],
]);
for (const [acao, assunto] of agendas.values()) {
  temas[acao] = { texto: 'De qual período você quer consultar ' + assunto + '?', opcoes: ['Esta semana', 'Próxima semana', 'Este mês'], acao };
}

export function esclarecimentoDireto(pergunta) {
  const t = normalizar(pergunta).replace(/^(?:(?:por favor|gere|gerar|quero|preciso de|faca|mostre|um|uma|a|as|o|os) )+/, '');
  const agenda = agendas.get(t);
  if (agenda) return temas[agenda[0]];
  if (/^(?:relatorio|resumo|comparativo|grafico|lista)$/.test(t)) return temas.geral;
  if (t === 'publicadores') return temas.cadastro;
  return null;
}

export function pedirEsclarecimento(pergunta, mensagens, anexos = false) {
  const t = normalizar(pergunta);
  const anterior = ultimaConsulta(mensagens.at(-1))?.acao || '';
  let tema = 'geral';
  if (anexos) tema = 'anexo';
  else if (/\b(?:escreva|redija|rascunho|mensagem|roteiro|esboco)\b/.test(t)) tema = 'escrita';
  else if (/\bregras?\b/.test(t)) tema = 'regras';
  else if (/\b(?:assistencia|presencas?|faltas?|frequencia)\b/.test(t)) tema = 'assistencia';
  else if (/\b(?:territorios?|campo|saidas?|cobertura)\b/.test(t)) tema = 'campo';
  else if (/\b(?:designacoes|partes?|escala|confirmacoes|privilegios|vida e ministerio|limpeza)\b/.test(t)) tema = 'agenda';
  else if (/\b(?:cadastro|publicador(?:es)?|anciaos|servos)\b/.test(t)) tema = 'cadastro';
  else if (/^(?:e |agora |esse |essa |isso|o mesmo|a mesma|mais )/.test(t)) {
    if (anterior.startsWith('assistencia')) tema = 'assistencia';
    else if (anterior.endsWith('-campo')) tema = 'campo';
    else if (['designacoes', 'confirmacoes', 'distribuicao', 'privilegios'].includes(anterior)) tema = 'agenda';
  }
  const escolha = temas[tema];
  if (mensagens.at(-1)?.content === escolha.texto) {
    return { texto: 'O que você quer descobrir ou fazer com essas informações?', opcoes: [] };
  }
  return escolha;
}

// Só os atalhos de leitura recebem a escolha expandida. A conversa guarda a resposta original.
export function retomarEsclarecimento(pergunta, mensagens, hoje) {
  const ultima = mensagens.at(-1);
  const anterior = mensagens.at(-2);
  if (ultima?.role !== 'assistant' || anterior?.role !== 'user') return null;
  const tema = Object.values(temas).find(item => item.texto === ultima.content);
  if (!tema || tema === temas.anexo || tema === temas.regras || tema === temas.escrita) return null;
  const resposta = normalizar(pergunta).replace(/^(?:quero |sobre |a |as |os |o )+/, '');
  const indice = tema.opcoes.findIndex(opcao => normalizar(opcao) === resposta ||
    (resposta.length >= 5 && normalizar(opcao).startsWith(resposta + ' ')));
  const consulta = (tema.consultas || tema.opcoes)[indice] || pergunta;
  const periodo = normalizar(anterior.content).match(new RegExp('\\b(?:20\\d{2}|(?:' + meses.join('|') +
    ')(?: de 20\\d{2})?|(?:este|esta|neste|nesta|ultimo|ultima|proxima) (?:mes|ano|semana)|(?:mes|ano|semana) (?:passad[oa]|atual))$'))?.[0];
  const complemento = indice >= 0 && periodo ? ' ' + periodo : '';
  const acao = tema.acao || (indice >= 0 && agendas.get(normalizar(consulta))?.[0]);
  const quando = tema.acao ? resposta : periodo;
  if (acao && quando) {
    const agenda = planejarConsultaEmContexto('Mostre as designações ' + quando, hoje, []);
    if (agenda?.inicio && agenda.fim) {
      const plano = { acao, inicio: agenda.inicio, fim: agenda.fim, ...(acao === 'confirmacoes' && { estado: 'todas' }) };
      return { plano, consulta: pergunta, mensagens: mensagens.slice(0, -2) };
    }
  }
  return { consulta: consulta + complemento, mensagens: mensagens.slice(0, -2) };
}
