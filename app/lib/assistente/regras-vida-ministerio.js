import { lerPoliticaVidaMinisterioCongregacao, salvarPoliticaVidaMinisterioCongregacao } from './sugestoes-regras-vida-ministerio.js';

const normalizar = texto => String(texto || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const citados = texto => Array.from(texto.matchAll(/["“]([^"”]+)["”]/g), item => item[1].trim());
const tituloComparavel = texto => normalizar(texto).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const cargo = 'anciaos?|servos?(?: ministeriais?)?';
const cargosDaLinha = new RegExp(`^(.+?)\\s+(?:(?:so|somente|apenas)\\s+use|use\\s+(?:so|somente|apenas))\\s+(${cargo})(?:\\s+(?:e|ou)\\s+(${cargo}))?(?:\\s*\\(de preferencia (${cargo})\\))?[.!]?$`, 'u');
const listaRestrita = /^(?:para[ \t]+[^:\r\n]+?[ \t]+)?(?:coloque|use|escale|designe)[ \t]+(?:apenas|somente|so)(?:[ \t]+[^:\r\n]+)?[ \t]*:/u;
const chaveDoCargo = texto => texto.startsWith('ancia') ? 'anciao' : 'servo_ministerial';
const tiposDoCadastro = [
  { campo: 'privilegios', tipo: 'anciao', nome: 'anciãos', grafia: 'anci(?:[aã]o|[aã]os)' },
  { campo: 'privilegios', tipo: 'servo_ministerial', nome: 'servos ministeriais', grafia: 'servos?(?: ministeria(?:l|is))?' },
  { campo: 'designacoes', tipo: 'pioneiro_regular', nome: 'pioneiros regulares', grafia: 'pioneir[oa]s? regular(?:es)?' },
  { campo: 'designacoes', tipo: 'pioneiro_especial', nome: 'pioneiros especiais', grafia: 'pioneir[oa]s? especia(?:l|is)' },
  { campo: 'designacoes', tipo: 'missionario', nome: 'missionários em campo', grafia: 'mission[aá]ri[oa]s?(?: em campo)?' },
].map(tipo => ({ ...tipo, corresponde: new RegExp(`^(?:${tipo.grafia})$`, 'iu') }));
const tipoDeCadastro = tiposDoCadastro.map(tipo => tipo.grafia).join('|');
const listaDeTipos = new RegExp(`^(?:(?:pode(?:m)?(?: ser)?|use|inclua|coloque|somente|apenas)\\s+)?(?:tod[oa]s?\\s+)?(?:(?:os|as)\\s+)?((?:${tipoDeCadastro})(?:\\s*(?:,|\\b(?:e|ou)\\b)\\s*(?:(?:os|as)\\s+)?(?:${tipoDeCadastro}))*)(?:\\s*,?\\s*(?:e(?:\\s+tamb[eé]m)?|al[eé]m de|mais)\\s+(.+))?[.!]?\\s*$`, 'isu');
const dividirNomes = /(?:[,;\r\n]+|\s+e\s+)(?=(?:[^"“”]*["“”][^"“”]*["“”])*[^"“”]*$)/iu;

export function nomeDoTipoDeCadastro(tipo) {
  return tiposDoCadastro.find(item => item.tipo === tipo)?.nome;
}

export function publicadorTemTipoDeCadastro(publicador, tipo) {
  const item = tiposDoCadastro.find(item => item.tipo === tipo);
  return item && publicador[item.campo]?.includes(tipo);
}

function tiposDaLista(texto) {
  const separadores = /\s*(?:,|\b(?:e|ou)\b)\s*(?:(?:os|as)\s+)?/iu;
  return [...new Set(texto.split(separadores).map(termo => tiposDoCadastro.find(item => item.corresponde.test(termo))?.tipo).filter(Boolean))];
}

export function tiposParaConsultaDeCadastro(texto) {
  const partes = listaDeTipos.exec(texto.trim());
  return partes && !partes[2] ? tiposDaLista(partes[1]) : [];
}

export function campoDoTipoDeCadastro(tipo) {
  return tiposDoCadastro.find(item => item.tipo === tipo)?.campo;
}

function listaPeloCadastro(texto, grupo) {
  if (!grupo) return null;
  const partes = listaDeTipos.exec(texto.trim());
  if (!partes) return null;
  const tipos = tiposDaLista(partes[1]);
  const nomes = partes[2]?.split(dividirNomes).map(nome => nome.trim().replace(/^(?:o|a|os|as)\s+/iu, '')
    .replace(/^["“]|["”]$/gu, '').replace(/\.$/u, '').trim()).filter(Boolean) || [];
  return { tipo: 'lista', grupos: [grupo], nomes, tiposDoCadastro: tipos, somente: true };
}
const inicioDoTituloDaParte = texto => normalizar(texto).trim().replace(/^\d+\s*[.)]\s*/u, '');

export function ehJoiasEspirituais(titulo) {
  return /^joias espirituais\b/u.test(inicioDoTituloDaParte(titulo));
}

export function grupoVidaMinisterio(nome) {
  const texto = normalizar(nome);
  if (/\bpresidente\b/u.test(texto)) return 'presidente';
  if (/\borac(?:ao|oes)\b/u.test(texto)) return 'oracao';
  if (/\bleitura\b/u.test(texto) && !/\bestudo\b/u.test(texto)) return 'leitura';
  if (/\bestudos? biblicos?\b/u.test(texto) || /\bdirigente\b/u.test(texto) || /\bleitor\b/u.test(texto)) {
    if (/\bleitor\b/u.test(texto)) return 'estudo_leitor';
    return 'estudo_dirigente';
  }
  if (/\b(?:tesouros|joias)\b/u.test(texto)) return 'tesouros';
  if (/\b(?:ministerio|estudantes?|ajudantes?|discurso de estudante)\b/u.test(texto)) return 'ministerio';
  if (/\b(?:vida crista|nossa vida)\b/u.test(texto)) return 'vida';
  return null;
}

export function grupoDoSlotVidaMinisterio(slot, titulo = '') {
  if (slot === 'presidente') return 'presidente';
  if (slot === 'oracao_inicial' || slot === 'oracao_final') return 'oracao';
  if (/^tesouro_\d+$/.test(slot)) {
    return /^leitura\b/u.test(inicioDoTituloDaParte(titulo)) ? 'leitura' : 'tesouros';
  }
  if (/^ministerio_\d+/.test(slot)) return 'ministerio';
  if (/^vida_\d+_1$/.test(slot)) return 'estudo_dirigente';
  if (/^vida_\d+_2$/.test(slot)) return 'estudo_leitor';
  if (/^vida_\d+$/.test(slot)) return 'vida';
  return null;
}

export const slotDeAjudanteVidaMinisterio = slot => /^ministerio_\d+_2$/u.test(slot);

function interpretarRestricaoInformal(texto) {
  const instrucao = texto.replace(/^(?:por favor,?\s+)?(?:use|adicione|insira|inclua|escale|designe|coloque)\s+/iu, '');
  const ajudantes = /^(.+?)\s+(?:somente|apenas|s[oó]|exclusivamente)\s+como\s+ajudantes?[.!]?$/iu.exec(instrucao) ||
    /^como\s+ajudantes?[, ]+(?:somente|apenas|s[oó])\s+(.+?)[.!]?$/iu.exec(instrucao);
  const exclusao = /^(.+?)\s+n[aã]o\s+particip(?:am|a|ar[aã]o|ar[aá])\s+(?:de|das|em)\s+(?:nenhuma\s+)?partes?(?:\s+de vida e minist[eé]rio)?[.!]?$/iu.exec(texto);
  const pedido = ajudantes || exclusao;
  if (!pedido || /^[^\p{L}"“]/u.test(pedido[1]) || /\b(?:quem|quais?|por que)\b/iu.test(pedido[1])) return null;
  const nomes = pedido[1].split(dividirNomes).map(nome => nome.trim().replace(/^(?:os publicadores|as publicadoras|o|a)\s+/iu, '')
    .replace(/^["“]|["”]$/gu, '').trim()).filter(Boolean);
  if (!nomes.length) return null;
  return ajudantes ? { tipo: 'exclusivo', grupos: ['ministerio_ajudante'], nomes } : { tipo: 'bloqueio', grupos: ['*'], nomes };
}

export function interpretarEdicaoRegraVidaMinisterio(pergunta) {
  const pedido = /^(?:corrija|troque|substitua|altere|mude)\s+(?:n[ao]s? minhas regras(?:\s+de\s+vida\s+e\s+minist[eé]rio)?[, ]+)?(?:o (?:texto|t[ií]tulo)\s+)?(.+?)\s+(?:por|para)\s+(.+)$/iu.exec(pergunta);
  if (!pedido) return null;
  const limparTitulo = texto => texto.trim().replace(/^[`"'“‘]+|[`"'”’:]+$/gu, '').trim();
  const de = limparTitulo(pedido[1]);
  const para = limparTitulo(pedido[2].replace(/\s+nas minhas regras(?:\s+de\s+vida\s+e\s+minist[eé]rio)?[.!]?$/iu, '').replace(/[.!]$/u, ''));
  const falaDeVidaMinisterio = /\bvida\s+e\s+minist[eé]rio\b/iu.test(pergunta) || grupoVidaMinisterio(de);
  const falaDeRegras = /\bminhas regras\b/iu.test(pergunta);
  if (!falaDeRegras || !falaDeVidaMinisterio || /^indicadores\b/iu.test(de) || !de || !para) return null;
  return { operacao: 'editar-titulo-regra-vida-ministerio', de, para };
}

function interpretarLinha(texto) {
  const informal = interpretarRestricaoInformal(texto);
  if (informal) return informal;
  const normal = normalizar(texto);
  const restricao = cargosDaLinha.exec(normal);
  if (restricao) {
    const [, parte, primeiro, segundo, preferencia] = restricao;
    const grupo = /\bjoias espirituais\b/u.test(parte) ? 'joias' : grupoVidaMinisterio(parte);
    const permitidos = [...new Set([primeiro, segundo].filter(Boolean).map(chaveDoCargo))];
    const preferido = preferencia && chaveDoCargo(preferencia);
    if (!['joias', 'tesouros', 'presidente', 'vida', 'estudo_dirigente'].includes(grupo) ||
      (preferido && !permitidos.includes(preferido))) return null;
    return { tipo: 'cargos', grupos: [grupo],
      permitidos, ...(preferido && { preferido }) };
  }
  const exclusaoCompleta = /^n[aã]o\s+(?:use|inclua|escale|designe)\s+(?:os publicadores\s+)?(.+?)\s+(?:para|em)\s+nenhuma parte[.!]?$/iu.exec(texto);
  if (exclusaoCompleta) {
    const trecho = exclusaoCompleta[1];
    const nomes = trecho.split(/(?:,\s*|\s+e\s+)(?=(?:[^"“”]*["“”][^"“”]*["“”])*[^"“”]*$)/iu)
      .map(nome => nome.trim().replace(/^["“]|["”]$/gu, '').trim()).filter(Boolean);
    if (nomes.length) return { tipo: 'bloqueio', nomes, grupos: ['*'] };
  }
  if (/\b(?:nao repit[ae]|nao repetir|evit[ae] repetir|evitar repetir|sem repetir)\b.*\bsemanas? (?:seguidas?|consecutivas?)\b/u.test(normal)) {
    return { tipo: 'intervalo' };
  }
  if (/\bexclusivamente como\b/u.test(normal) || /\bnao pode ser escalad[oa] como\b/u.test(normal)) {
    const [pessoas, funcao] = texto.split(/exclusivamente como|n[aã]o pode ser escalad[oa] como/iu);
    const nomes = citados(pessoas);
    const grupo = grupoVidaMinisterio(citados(funcao)[0] || funcao);
    if (nomes.length && grupo) return { tipo: normal.includes('exclusivamente') ? 'exclusivo' : 'bloqueio', nomes, grupos: [grupo] };
  }
  if (/^nao inclu[ai].*(?:nenhum[ao] parte|vida e ministerio)/u.test(normal)) {
    const nomes = citados(texto.split(/\bexceto\b/iu)[0]);
    const excecao = texto.split(/\bexceto\b/iu)[1];
    const grupo = excecao && grupoVidaMinisterio(excecao);
    if (nomes.length && (!excecao || grupo)) {
      return { tipo: excecao ? 'exclusivo' : 'bloqueio', nomes, grupos: [grupo || '*'] };
    }
  }
  const separador = texto.indexOf(':');
  if (separador > 0) {
    const cabecalho = normalizar(texto.slice(0, separador));
    const grupo = grupoVidaMinisterio(cabecalho);
    const somente = listaRestrita.test(normal);
    const trecho = texto.slice(separador + 1);
    const peloCadastro = listaPeloCadastro(trecho, grupo);
    if (peloCadastro) return peloCadastro;
    if (/^\s*(?:podem?|todos|todas)\b/iu.test(trecho)) return null;
    const separadores = somente ? dividirNomes : /,/u;
    const nomes = trecho.split(separadores).map(nome => nome.trim().replace(/^["“]|["”]$/gu, '').trim()).filter(Boolean);
    if (grupo && nomes.length) {
      return {
        tipo: 'lista',
        grupos: [grupo],
        nomes,
        sequencial: cabecalho.includes('rodizio sequencial'),
        exclusivos: /\bexclusivos?\b/u.test(cabecalho),
        ...(somente && { somente: true }),
      };
    }
  }
  return null;
}

export function renomearTituloRegraVidaMinisterio(politica, de, para) {
  if (!politica?.textos?.length) return { erro: 'Sua conta ainda não tem um bloco de regras de Vida e Ministério salvo.' };
  const indices = politica.textos.flatMap((texto, indice) => {
    const separador = texto.indexOf(':');
    return separador > 0 && tituloComparavel(texto.slice(0, separador)) === tituloComparavel(de) ? [indice] : [];
  });
  if (!indices.length) return { erro: 'Não encontrei esse título no bloco de Vida e Ministério salvo. Confira a grafia e tente novamente.' };
  if (indices.length > 1) return { erro: 'Encontrei mais de uma linha com esse título no bloco salvo.' };
  const [indice] = indices;
  const original = politica.textos[indice];
  const alterado = para + original.slice(original.indexOf(':'));
  const regra = interpretarLinha(original);
  if (regra?.tipo !== 'lista' || JSON.stringify(interpretarLinha(alterado)) !== JSON.stringify(regra)) {
    return { erro: 'Esse título mudaria a função ou as condições da lista. Para alterar a regra, envie o bloco completo revisado.' };
  }
  return { politica: { ...politica, textos: politica.textos.map((texto, posicao) => posicao === indice ? alterado : texto) } };
}

export function interpretarRegrasVidaMinisterio(pergunta) {
  const limpar = linha => linha.trim().replace(/^(?:[-*•]|\d+[.)])\s+/u, '');
  const limpo = pergunta.trim().replace(/^```(?:text|plaintext|markdown)?[ \t]*\r?\n|\r?\n[ \t]*```$/giu, '');
  const normalizado = normalizar(limpo);
  const falaDeExclusao = /\b(?:excluir|retirar|remover|bloquear|nao considerar|nao designar|nao escalar)\b/u.test(normalizado)
    && /\bpublicadores?\b/u.test(normalizado)
    && /\bvida e ministerio\b/u.test(normalizado);
  if (falaDeExclusao) {
    const trechoNomes = /\bpublicadores?\s+(.+?)\s+para\b/iu.exec(limpo)?.[1]
      ?.replace(/^(?:chamados?|de nomes?)\s+/iu, '').trim();
    const nomes = trechoNomes?.split(/[,;]|\s+e\s+/iu).map(nome =>
      nome.trim().replace(/^(?:o|a)\s+/iu, '').replace(/^["“‘']|["”’']$/gu, '').trim()).filter(Boolean) || [];
    if (!nomes.length) return { operacao: 'regras-vida-ministerio', solicitarNomes: true };
    const texto = `Não use os publicadores ${nomes.map(nome => `"${nome}"`).join(', ')} para nenhuma parte`;
    return {
      operacao: 'regras-vida-ministerio',
      linhas: [{ texto, regra: interpretarLinha(texto) }],
    };
  }
  const titulo = /^(?:["“*]+\s*)?(?:por favor,? +)?(?:crie|insira|inclua|adicione|registre|salve|coloque|atualize|substitua|(?:quero|gostaria de|preciso)\s+(?:criar|inserir|incluir|adicionar|registrar|salvar|colocar))\b[^\r\n:]*?\bregras?\b[^\r\n:]*?\bvida\s+e\s+minist[eé]rio\b\s*["”*]*[ \t]*:?\s*/iu.exec(limpo);
  if (!titulo) {
    const regra = interpretarRestricaoInformal(limpo);
    return regra ? { operacao: 'regras-vida-ministerio', linhas: [{ texto: limpo, regra }] } : null;
  }
  const corpo = limpo.slice(titulo[0].length);
  const grupoDoTitulo = grupoVidaMinisterio(titulo[0].split(/\bvida\s+e\s+minist[eé]rio\b/iu, 1)[0]);
  const peloCadastro = listaPeloCadastro(corpo, grupoDoTitulo);
  const substituir = /\bsubstitua\b/iu.test(titulo[0]);
  if (peloCadastro) return { operacao: 'regras-vida-ministerio', linhas: [{ texto: limpo, regra: peloCadastro }], ...(substituir && { substituir: true }) };
  const linhas = [];
  for (const texto of corpo.split(/\r?\n/u).map(limpar).filter(Boolean)) {
    const regra = interpretarLinha(texto);
    const anterior = linhas.at(-1);
    if (!regra && anterior && listaRestrita.test(normalizar(anterior.texto)) && /^[\p{L}\p{M} ,;.'’"“”-]+$/u.test(texto)) {
      anterior.texto += '\n' + texto;
      anterior.regra = interpretarLinha(anterior.texto);
    } else {
      linhas.push({ texto, regra });
    }
  }
  return { operacao: 'regras-vida-ministerio', linhas, ...(substituir && { substituir: true }) };
}

export function responderRegrasVidaMinisterio(pergunta, pendente) {
  if (!pendente) return null;
  if (pendente.etapa === 'adicionar-exclusao') {
    const complemento = /^(?:(?:por favor[, ]+)?(?:coloque|inclua|adicione|acrescente|marque)\s+)?(.+?)(?:\s+tamb[eé]m)?\s+(?:como\s+)?exclu[ií]d[oa]s?[.!]?$/iu.exec(pergunta.trim());
    if (!complemento) return null;
    const nomes = complemento[1].split(/[,;]|\s+e\s+/iu).map(nome =>
      nome.trim().replace(/^(?:o|a)\s+/iu, '').replace(/^["“‘']|["”’']$/gu, '').trim()).filter(Boolean);
    if (!nomes.length) return null;
    const bloco = `Adicione uma regra para Vida e Ministério:\nNão use os publicadores ${nomes.map(nome => `"${nome}"`).join(', ')} para nenhuma parte`;
    return interpretarRegrasVidaMinisterio(bloco);
  }
  if (pendente.etapa === 'nomes-exclusao') {
    const resposta = pergunta.trim();
    const normalizada = normalizar(resposta).replace(/[.!?]+$/u, '').trim();
    if (/^(?:cancelar|cancele|nao|nao precisa|deixa pra la)$/u.test(normalizada)) {
      return { operacao: 'regras-vida-ministerio', cancelarCaptura: true };
    }
    const lista = resposta.replace(/^(?:(?:os )?nomes s[aã]o|s[aã]o)\s*[:,-]?\s*/iu, '');
    const nomes = lista.split(/[,;]|\s+e\s+/iu).map(nome =>
      nome.trim().replace(/^(?:o|a)\s+/iu, '').replace(/^["“‘']|["”’']$/gu, '').trim()).filter(Boolean);
    if (!nomes.length) return { operacao: 'regras-vida-ministerio', solicitarNomes: true, pedirRepeticao: true };
    const bloco = `Adicione uma regra para Vida e Ministério:\nNão use os publicadores ${nomes.map(nome => `"${nome}"`).join(', ')} para nenhuma parte`;
    const comando = interpretarRegrasVidaMinisterio(bloco);
    return comando?.linhas?.[0]?.regra
      ? comando
      : { operacao: 'regras-vida-ministerio', solicitarNomes: true, pedirRepeticao: true };
  }
  if (/^(?:cancelar|cancele|n[aã]o)[.!]?$/iu.test(pergunta)) return { operacao: 'cancelar' };
  const afirmacao = /^(?:sim|confirmo|isso mesmo)(?:[.,:!]\s*|\s+|$)/iu.exec(pergunta);
  const texto = pergunta.slice(afirmacao?.[0].length || 0).trim()
    .replace(/^(?:s[aã]o esses|[eé] esse|isso mesmo)[.!]?$/iu, '');
  const corrigido = /^(.+?)\s+(?:[eé]|=|->)\s+(.+?)\s*[.!]?$/iu.exec(texto);
  const destino = corrigido?.[2] || texto;
  const origens = pendente.pendentes.filter(item => corrigido
    ? normalizar(item.nome.replace(/[."“”]/gu, '')) === normalizar(corrigido[1].replace(/[."“”]/gu, ''))
    : item.opcoes.some(opcao => [opcao.nome, opcao.apelido].some(nome => nome && normalizar(nome) === normalizar(destino))));
  const resposta = origens.length === 1 ? { origem: origens[0].nome, destino } : null;
  if (!resposta && !afirmacao) return null;
  return { ...pendente, resposta, aceitarUnicos: Boolean(afirmacao && (!texto || resposta)) };
}

export function compilarRegrasVidaMinisterio(linhas, resolverId, atual) {
  const politica = atual ? structuredClone(atual) : { textos: [], intervalo: false, listas: {}, exclusivos: {}, bloqueios: {} };
  const adicionar = (mapa, id, grupos) => { mapa[id] = [...new Set([...(mapa[id] || []), ...grupos])]; };
  for (const { texto, regra } of linhas) {
    if (!politica.textos.some(anterior => normalizar(anterior) === normalizar(texto))) politica.textos.push(texto);
    if (regra.tipo === 'intervalo') {
      politica.intervalo = true;
      continue;
    }
    if (regra.tipo === 'cargos') {
      politica.cargos ??= {};
      for (const grupo of regra.grupos) {
        const anterior = politica.cargos[grupo];
        const permitidos = anterior ? anterior.permitidos.filter(cargo => regra.permitidos.includes(cargo)) : regra.permitidos;
        if (!permitidos.length || (regra.preferido && !permitidos.includes(regra.preferido))) {
          return { erro: `A regra “${texto}” conflita com uma regra de cargos já cadastrada. Revise as regras salvas ou envie o conjunto revisado começando com “Substitua as regras de Vida e Ministério”.` };
        }
        const preferido = regra.preferido || anterior?.preferido;
        politica.cargos[grupo] = { permitidos, ...(permitidos.includes(preferido) && { preferido }) };
      }
      continue;
    }
    const ids = [...new Set(regra.nomes.map(nome => String(resolverId(nome))))];
    for (const grupo of regra.grupos) {
      if (regra.tipo === 'lista') {
        const anterior = politica.listas[grupo];
        const permitidos = regra.somente ? ids : [...new Set([...(anterior?.ids || []), ...ids])];
        const tipos = regra.somente ? regra.tiposDoCadastro : anterior?.tiposDoCadastro;
        politica.listas[grupo] = { ids: permitidos, sequencial: Boolean(anterior?.sequencial || regra.sequencial), ...(tipos?.length && { tiposDoCadastro: tipos }) };
      }
      for (const id of ids) {
        if (regra.tipo === 'bloqueio') adicionar(politica.bloqueios, id, [grupo]);
        if (regra.tipo === 'exclusivo' || regra.exclusivos) {
          adicionar(politica.exclusivos, id, [grupo]);
          if (grupo === 'ministerio_ajudante') politica.exclusivos[id] = politica.exclusivos[id].filter(item => item !== 'ministerio');
        }
      }
    }
  }
  return politica;
}

function combinarMapasDeGrupos(congregacao = {}, pessoal = {}) {
  const resultado = structuredClone(congregacao);
  for (const [id, grupos] of Object.entries(pessoal)) {
    resultado[id] = [...new Set([...(resultado[id] || []), ...grupos])];
  }
  return resultado;
}

function combinarExclusivos(congregacao = {}, pessoal = {}) {
  const resultado = structuredClone(congregacao);
  for (const [id, grupos] of Object.entries(pessoal)) {
    const anterior = resultado[id];
    if (!anterior) {
      resultado[id] = [...grupos];
      continue;
    }
    const comuns = anterior.filter(grupo => grupos.includes(grupo));
    if ((anterior.includes('ministerio') && grupos.includes('ministerio_ajudante')) ||
        (anterior.includes('ministerio_ajudante') && grupos.includes('ministerio'))) comuns.push('ministerio_ajudante');
    resultado[id] = [...new Set(comuns)];
  }
  return resultado;
}

export function combinarPoliticasVidaMinisterio(congregacao, pessoal) {
  if (!pessoal) return congregacao;
  const combinada = structuredClone(congregacao || { textos: [], intervalo: false, listas: {}, exclusivos: {}, bloqueios: {} });
  combinada.textos = [...new Set([...(combinada.textos || []), ...(pessoal.textos || [])])];
  combinada.intervalo = Boolean(combinada.intervalo || pessoal.intervalo);
  combinada.bloqueios = combinarMapasDeGrupos(combinada.bloqueios, pessoal.bloqueios);
  combinada.exclusivos = combinarExclusivos(combinada.exclusivos, pessoal.exclusivos);

  for (const [grupo, lista] of Object.entries(pessoal.listas || {})) {
    const anterior = combinada.listas?.[grupo];
    combinada.listas ??= {};
    if (!anterior) {
      combinada.listas[grupo] = { ...structuredClone(lista), sequencial: Boolean(lista.sequencial) };
      continue;
    }
    if (anterior.tiposDoCadastro?.length || lista.tiposDoCadastro?.length) {
      combinada.listas[grupo] = {
        ids: [...new Set([...anterior.ids, ...lista.ids])],
        sequencial: Boolean(anterior.sequencial || lista.sequencial),
        filtros: [anterior, lista],
      };
      continue;
    }
    combinada.listas[grupo] = {
      ids: anterior.ids.filter(id => lista.ids.includes(id)),
      sequencial: Boolean(anterior.sequencial || lista.sequencial),
    };
  }

  for (const [grupo, cargos] of Object.entries(pessoal.cargos || {})) {
    const anterior = combinada.cargos?.[grupo];
    combinada.cargos ??= {};
    const permitidos = anterior
      ? anterior.permitidos.filter(cargo => cargos.permitidos.includes(cargo))
      : cargos.permitidos;
    const preferido = anterior?.preferido || cargos.preferido;
    combinada.cargos[grupo] = {
      permitidos,
      ...(permitidos.includes(preferido) && { preferido }),
    };
  }
  return combinada;
}

async function tabelaDisponivel(db) {
  const { rows } = await db.query("SELECT to_regclass('assistente_regras_vida_ministerio') AS tabela");
  return Boolean(rows[0]?.tabela);
}

export async function lerRegrasVidaMinisterioLegadas(db, responsavelId) {
  if (!responsavelId || !await tabelaDisponivel(db)) return null;
  const { rows } = await db.query('SELECT politica FROM assistente_regras_vida_ministerio WHERE responsavel_id = $1', [responsavelId]);
  return rows[0]?.politica || null;
}

export async function lerRegrasVidaMinisterio(db, responsavelId, opcoes) {
  if (!responsavelId) return null;
  const [congregacao, pessoal] = await Promise.all([
    lerPoliticaVidaMinisterioCongregacao(db, opcoes),
    lerRegrasVidaMinisterioLegadas(db, responsavelId),
  ]);
  const temPoliticaCompartilhada = congregacao.textos?.length || congregacao.intervalo ||
    Object.keys(congregacao.listas || {}).length || Object.keys(congregacao.cargos || {}).length ||
    Object.keys(congregacao.bloqueios || {}).length || Object.keys(congregacao.exclusivos || {}).length;
  return temPoliticaCompartilhada
    ? combinarPoliticasVidaMinisterio(congregacao, pessoal)
    : pessoal;
}

export async function atualizarTituloRegraVidaMinisterio(db, responsavelId, autorId, de, para) {
  const congregacao = await lerPoliticaVidaMinisterioCongregacao(db, { bloquear: true });
  const legadas = await lerRegrasVidaMinisterioLegadas(db, responsavelId);
  const combinada = combinarPoliticasVidaMinisterio(congregacao, legadas);
  const alteracao = renomearTituloRegraVidaMinisterio(combinada, de, para);
  if (alteracao.erro) return alteracao;

  const indice = combinada.textos.findIndex((texto, i) => texto !== alteracao.politica.textos[i]);
  if (indice === -1) return alteracao;
  const original = combinada.textos[indice];
  const atualizar = politica => ({ ...politica,
    textos: politica.textos.map(texto => texto === original ? alteracao.politica.textos[indice] : texto),
  });
  if (congregacao.textos?.includes(original)) await salvarPoliticaVidaMinisterioCongregacao(db, atualizar(congregacao), autorId);
  if (legadas?.textos?.includes(original)) await salvarRegrasVidaMinisterio(db, responsavelId, atualizar(legadas));
  return alteracao;
}

export async function salvarRegrasVidaMinisterio(db, responsavelId, politica) {
  if (!await tabelaDisponivel(db)) {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['assistente_regras_vida_ministerio/schema']);
    if (!await tabelaDisponivel(db)) {
      await db.query(`CREATE TABLE IF NOT EXISTS assistente_regras_vida_ministerio (
        responsavel_id INTEGER PRIMARY KEY REFERENCES publicadores(id) ON DELETE CASCADE,
        politica JSONB NOT NULL
      )`);
    }
  }
  await db.query(`INSERT INTO assistente_regras_vida_ministerio (responsavel_id, politica)
    VALUES ($1, $2::jsonb) ON CONFLICT (responsavel_id) DO UPDATE SET politica = EXCLUDED.politica`,
    [responsavelId, JSON.stringify(politica)]);
}
