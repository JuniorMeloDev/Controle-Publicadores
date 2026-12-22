import { interpretarRegrasMecanicas } from './regras-mecanicas.js';
import { interpretarRegrasSetoriais, setoresComRegras } from './regras-setoriais.js';
import { interpretarRegraDeSubstituicao } from './regras-substituicao.js';
import { interpretarRegrasVidaMinisterio, nomeDoTipoDeCadastro } from './regras-vida-ministerio.js';

const areas = [
  { id: 'vida_ministerio', nome: 'Vida e Ministério', assunto: /\bvida e ministerio\b/u, interpretar: interpretarRegrasVidaMinisterio },
  { id: 'privilegios', nome: 'Privilégios Mecânicos', assunto: /\bprivilegios? mecanicos?\b/u, interpretar: interpretarRegrasMecanicas },
  { id: 'substituicoes', nome: 'Substituições', assunto: /\bsubstituic(?:ao|oes)\b/u },
  ...setoresComRegras.map(setor => ({ ...setor, interpretar: interpretarRegrasSetoriais })),
];

const normalizar = texto => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
const operacao = 'conversar-regra';
const aceitar = /^(?:sim(?:,? pode(?: enviar| salvar| registrar)?|,? e isso)?|isso(?: mesmo)?|e isso(?: mesmo)?|confirmo|pode (?:enviar|salvar|registrar)|de acordo)[.!]*$/u;
const cancelar = /^(?:nao(?:,? (?:cancele|obrigado|obrigada|nao envie))?|cancelar|cancele|deixa pra la|nao envie|nao e isso)[.!]*$/u;

function resposta(texto, estado) {
  return { operacao, texto, ...(estado && { confirmacao: { operacao, ...estado } }) };
}

function confirmar(comando, texto, pergunta) {
  const acao = comando.operacao === 'regras-vida-ministerio' ? 'enviar para aprovação' : 'registrar essa alteração';
  const proposta = pergunta ? `${pergunta}\n\n${texto}` : `Entendi assim: “${texto}”\n\nÉ isso? Posso ${acao}?`;
  return resposta(`${proposta}\n\nResponda **Sim** ou **Não**, ou me diga o que quer ajustar.`,
    { etapa: 'confirmar', comando });
}

function montarRegra(area, texto) {
  if (!texto) return resposta(`Qual regra você quer adicionar para **${area.nome}**? Escreva como ela deve funcionar.`,
    { etapa: 'texto', area: area.id });
  const comando = area.interpretar ? area.interpretar(`Adicione uma regra para ${area.nome}:\n${texto}`)
    : interpretarRegraDeSubstituicao(texto);
  return interpretarRascunho(comando, texto, area);
}

function interpretarRascunho(comando, texto, area) {
  if (!comando || comando.linhas?.some(linha => !linha.regra) || comando.linhas?.length === 0 ||
      (area.id === 'substituicoes' && !['priorizar', 'reservar', 'historico', 'limpar'].includes(comando.modo))) {
    const exemplo = area.id === 'substituicoes' ? ' Por exemplo, “Priorize nas substituições quem mais fez partes nos últimos 3 meses”.' : '';
    return resposta(`Entendi que é uma regra para **${area.nome}**. Como ela deve funcionar? Diga a função ou situação e o que o Assistente deve fazer.${exemplo}`,
      { etapa: 'texto', area: area.id });
  }
  const regra = comando.linhas?.[0]?.regra;
  if (comando.linhas?.length === 1 && regra.grupos?.includes('ministerio_ajudante')) {
    return confirmar(comando, `Usar ${regra.nomes.join(', ')} somente como ajudantes.`,
      'Você quer adicionar esta regra para **Vida e Ministério** e enviá-la para aprovação?');
  }
  if (comando.linhas?.length === 1 && regra.tipo === 'bloqueio' && regra.grupos.includes('*')) {
    return confirmar(comando, `Excluir ${regra.nomes.join(', ')} das sugestões para as partes.`,
      'Você quer adicionar esta regra para **Vida e Ministério** e enviá-la para aprovação?');
  }
  const resumo = comando.linhas?.map(({ texto, regra }) => {
    if (!regra.tiposDoCadastro?.length) return texto;
    const funcao = regra.grupos.includes('oracao') ? 'Orações inicial e final' : texto.split(':', 1)[0];
    const grupos = regra.tiposDoCadastro.map(nomeDoTipoDeCadastro).join(' e ');
    const nomes = regra.nomes.length ? `\nNomes adicionais do cadastro: ${regra.nomes.join(', ')}` : '';
    return `${funcao}\nGrupos do cadastro: ${grupos}${nomes}`;
  }).join('\n\n') || texto;
  return confirmar(comando, `${area.nome} — ${resumo}`);
}

function areaDoComando(comando) {
  if (comando?.operacao === 'regras-vida-ministerio') return areas[0];
  if (comando?.operacao === 'regras-mecanicas') return areas[1];
  if (comando?.operacao === 'regras-substituicao') return areas[2];
  return areas.find(area => area.id === comando?.setor);
}

export function conversarSobreRegra(pergunta, comando, pendente) {
  const normal = normalizar(pergunta);
  const estado = pendente?.operacao === operacao ? pendente : null;
  if (estado && cancelar.test(normal)) return resposta('Tudo bem. Cancelei o pedido de regra.');
  if (estado?.etapa === 'confirmar' && aceitar.test(normal)) return estado.comando;
  if (estado?.etapa === 'confirmar-intencao' && aceitar.test(normal)) {
    const area = areas.find(item => item.id === estado.area);
    return area ? montarRegra(area, estado.texto) : pedirArea(estado.texto);
  }

  const areaComando = areaDoComando(comando);
  if (comando) {
    if (((comando.pendentes || comando.pessoaId) && comando.operacao === pendente?.operacao) ||
        comando.solicitarNomes || comando.cancelarCaptura || (comando.substituir && areaComando?.id === 'vida_ministerio')) return comando;
    if (['regras-vida-ministerio', 'regras-mecanicas', 'regras-setoriais'].includes(comando.operacao)) {
      const texto = comando.linhas?.map(linha => linha.texto).join('\n') ?? comando.textos.join('\n');
      return texto ? interpretarRascunho(comando, texto, areaComando) : montarRegra(areaComando, '');
    }
    if (['excluir', 'liberar', 'editar-titulo-regra-vida-ministerio', 'editar-titulo-regra-mecanica'].includes(comando.operacao) ||
        (comando.operacao === 'regras-substituicao' && ['priorizar', 'reservar', 'historico', 'limpar'].includes(comando.modo))) {
      return confirmar(comando, pergunta);
    }
    return comando;
  }

  const mencionaRegra = /\bregras?\b/u.test(normal);
  const querCadastrar = /^(?:uma )?regra\b/u.test(normal) || /\b(?:novas?|quero|queria|gostaria|preciso|devia|deveria|criar|crie|inserir|insira|cadastrar|cadastre|registrar|registre|adicionar|adicione|acrescentar|acrescente|salvar|salve|incluir|inclua|definir|defina|virar|guardar|guarde|anotar|anote)\b/u.test(normal);
  const consultaRegras = /\b(?:quais|saber|consultar|listar|ver|mostrar|explique)\b/u.test(normal);
  const instrucaoFutura = /\b(?:daqui pra frente|daqui para frente|de agora em diante|a partir de agora|sempre que|toda vez que)\b/u.test(normal);
  const identificadas = areas.filter(area => area.assunto.test(normal));
  const area = identificadas.length === 1 ? identificadas[0] : null;
  const textoInformado = pergunta.includes(':') ? pergunta.slice(pergunta.indexOf(':') + 1).trim() : '';

  if (estado?.etapa === 'confirmar') {
    const anterior = area || areaDoComando(estado.comando);
    if (anterior && !pergunta.endsWith('?')) {
      const correcao = pergunta.replace(/^(?:(?:n[aã]o|ajuste|corrija|melhor)\s*[:,.-]\s*|(?:n[aã]o [ée] isso|na verdade|quis dizer|quero dizer)\b\s*[:,.-]?\s*)/iu, '');
      return montarRegra(anterior, correcao);
    }
    return resposta('Quer confirmar a regra que eu entendi? Responda **Sim** ou **Não**, ou escreva a regra revisada.', estado);
  }
  if (estado?.etapa === 'texto') {
    const anterior = area || areas.find(item => item.id === estado.area);
    const conteudo = mencionaRegra && textoInformado ? textoInformado : pergunta;
    return montarRegra(anterior, aceitar.test(normal) || pergunta.endsWith('?') ? '' : conteudo);
  }
  if (estado?.etapa === 'area' || (mencionaRegra && querCadastrar && !consultaRegras) || (area && instrucaoFutura && !pergunta.endsWith('?'))) {
    if (area) return montarRegra(area, textoInformado || estado?.texto || (!mencionaRegra && instrucaoFutura ? pergunta : ''));
    return pedirArea(textoInformado || estado?.texto);
  }
  if (/^(?:por favor[, ]+)?(?:use|adicione|insira|inclua|registre|cadastre|crie)\b/u.test(normal) && !pergunta.endsWith('?')) {
    return resposta('Você quer adicionar essa instrução como uma regra do Assistente? Responda **Sim** ou **Não**.',
      { etapa: 'confirmar-intencao', area: area?.id, texto: textoInformado && area ? textoInformado : pergunta });
  }
  return null;
}

function pedirArea(texto) {
  return resposta('Para qual área você quer adicionar uma regra? Pode dizer, por exemplo, Vida e Ministério, Privilégios Mecânicos, Limpeza Semanal ou Serviço de Campo.',
    { etapa: 'area', texto });
}
