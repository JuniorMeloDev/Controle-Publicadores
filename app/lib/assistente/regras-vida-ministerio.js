const normalizar = texto => String(texto || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const citados = texto => Array.from(texto.matchAll(/["“]([^"”]+)["”]/g), item => item[1].trim());
const tituloComparavel = texto => normalizar(texto).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const cargo = 'anciaos?|servos?(?: ministeriais?)?';
const cargosDaLinha = new RegExp(`^(.+?)\\s+(?:(?:so|somente|apenas)\\s+use|use\\s+(?:so|somente|apenas))\\s+(${cargo})(?:\\s+(?:e|ou)\\s+(${cargo}))?(?:\\s*\\(de preferencia (${cargo})\\))?[.!]?$`, 'u');
const chaveDoCargo = texto => texto.startsWith('ancia') ? 'anciao' : 'servo_ministerial';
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
  const normal = normalizar(texto);
  const restricao = cargosDaLinha.exec(normal);
  if (restricao) {
    const [, parte, primeiro, segundo, preferencia] = restricao;
    const grupo = /\bjoias espirituais\b/u.test(parte) ? 'joias' : grupoVidaMinisterio(parte);
    const permitidos = [...new Set([primeiro, segundo].filter(Boolean).map(chaveDoCargo))];
    const preferido = preferencia && chaveDoCargo(preferencia);
    const estudoCompleto = /\bestudos? biblicos? de congregacao\b/u.test(parte) && !/\b(?:dirigente|leitor)\b/u.test(parte);
    if (!['joias', 'tesouros', 'oracao', 'presidente', 'vida', 'estudo_dirigente', 'estudo_leitor'].includes(grupo) ||
      (preferido && !permitidos.includes(preferido))) return null;
    return { tipo: 'cargos', grupos: estudoCompleto ? ['estudo_dirigente', 'estudo_leitor'] : [grupo],
      permitidos, ...(preferido && { preferido }) };
  }
  const exclusaoCompleta = /^n[aã]o\s+(?:use|inclua|escale|designe)\s+(?:os publicadores\s+)?(.+?)\s+(?:para|em)\s+nenhuma parte[.!]?$/iu.exec(texto);
  if (exclusaoCompleta) {
    const trecho = exclusaoCompleta[1];
    const nomes = trecho.split(/(?:,\s*|\s+e\s+)(?=(?:[^"“”]*["“”][^"“”]*["“”])*[^"“”]*$)/iu)
      .map(nome => nome.trim().replace(/^["“]|["”]$/gu, '').trim()).filter(Boolean);
    if (nomes.length) return { tipo: 'bloqueio', nomes, grupos: ['*'] };
  }
  if (/^nao repit[ae].*(?:semanas? seguidas?|semanas? consecutivas?)/u.test(normal)) {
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
    const nomes = texto.slice(separador + 1).split(',').map(nome => nome.trim().replace(/^["“]|["”]$/gu, '').trim()).filter(Boolean);
    if (grupo && nomes.length) {
      return {
        tipo: 'lista',
        grupos: [grupo],
        nomes,
        sequencial: cabecalho.includes('rodizio sequencial'),
        exclusivos: /\bexclusivos?\b/u.test(cabecalho),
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
  if (!indices.length) return { erro: 'Não encontrei esse título no bloco de Vida e Ministério salvo. Confira a grafia em **Minhas regras**.' };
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
  const titulo = /^(?:["“*]+\s*)?(?:por favor,? +)?(?:insira|inclua|adicione|registre|salve|coloque|atualize|substitua)\b[^\r\n:]*?\bregras?\b[^\r\n:]*?\bvida\s+e\s+minist[eé]rio\b\s*["”*]*[ \t]*:?\s*/iu;
  if (!titulo.test(limpo)) return null;
  const corpo = limpo.replace(titulo, '').trim();
  const linhas = corpo.split(/\r?\n/u).map(limpar).filter(Boolean).map(texto => ({ texto, regra: interpretarLinha(texto) }));
  const substituir = /\bsubstitua\b/iu.test(limpo.match(titulo)?.[0] || '');
  return { operacao: 'regras-vida-ministerio', linhas, ...(substituir && { substituir: true }) };
}

export function responderRegrasVidaMinisterio(pergunta, pendente) {
  if (!pendente) return null;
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
          return { erro: `A regra “${texto}” conflita com uma regra de cargos já cadastrada. Revise as regras em Minhas regras ou envie o conjunto revisado começando com “Substitua as regras de Vida e Ministério”.` };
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
        politica.listas[grupo] = { ids: [...new Set([...(anterior?.ids || []), ...ids])], sequencial: Boolean(anterior?.sequencial || regra.sequencial) };
      }
      for (const id of ids) {
        if (regra.tipo === 'bloqueio') adicionar(politica.bloqueios, id, [grupo]);
        if (regra.tipo === 'exclusivo' || regra.exclusivos) adicionar(politica.exclusivos, id, [grupo]);
      }
    }
  }
  return politica;
}

async function tabelaDisponivel(db) {
  const { rows } = await db.query("SELECT to_regclass('assistente_regras_vida_ministerio') AS tabela");
  return Boolean(rows[0]?.tabela);
}

export async function lerRegrasVidaMinisterio(db, responsavelId) {
  if (!responsavelId || !await tabelaDisponivel(db)) return null;
  const { rows } = await db.query('SELECT politica FROM assistente_regras_vida_ministerio WHERE responsavel_id = $1', [responsavelId]);
  return rows[0]?.politica || null;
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
