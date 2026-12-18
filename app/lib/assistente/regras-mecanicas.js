const normalizar = texto => texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
const citados = texto => Array.from(texto.matchAll(/["“]([^"”]+)["”]/g), item => item[1].trim());
const tituloComparavel = texto => normalizar(texto).replace(/[^\p{L}\p{N}]+/gu, ' ').trim();

export function interpretarEdicaoRegraMecanica(pergunta) {
  const pedido = /^(?:corrija|troque|substitua|altere|mude)\s+(?:n[ao]s? minhas regras[, ]+)?(?:o (?:texto|t[ií]tulo)\s+)?(.+?)\s+(?:por|para)\s+(.+)$/iu.exec(pergunta);
  if (!pedido) return null;
  const limparTitulo = texto => texto.trim().replace(/^[`"'“‘]+|[`"'”’:]+$/gu, '').trim();
  const de = limparTitulo(pedido[1]);
  const para = limparTitulo(pedido[2].replace(/\s+nas minhas regras[.!]?$/iu, '').replace(/[.!]$/u, ''));
  const falaDeRegras = /\bminhas regras\b/iu.test(pergunta);
  if ((!falaDeRegras && !/^indicadores\b/iu.test(de)) || !de || !para) return null;
  return { operacao: 'editar-titulo-regra-mecanica', de, para };
}

export function grupoMecanico(nome) {
  const texto = normalizar(nome);
  if (/\bleitor\b/u.test(texto)) return 'leitor';
  if (/\banciao de apoio\b/u.test(texto)) return 'apoio';
  if (/\bintern[oa]s?\b/u.test(texto)) return 'interno';
  if (/\bextern[oa]s?\b/u.test(texto)) return 'externo';
  if (/\bvolantes?\b/u.test(texto)) return 'volante';
  return null;
}

function interpretarLinha(texto) {
  const normal = normalizar(texto);
  if (/^nao repit[ae].*(?:semanas? seguidas?|semanas? consecutivas?)/u.test(normal)) {
    return { tipo: 'intervalo' };
  }
  if (/\bexclusivamente como\b/u.test(normal) || /\bnao pode ser escalad[oa] como\b/u.test(normal)) {
    const [pessoas, funcao] = texto.split(/exclusivamente como|n[aã]o pode ser escalad[oa] como/iu);
    const nomes = citados(pessoas);
    const grupo = grupoMecanico(citados(funcao)[0] || funcao);
    if (nomes.length && grupo) return { tipo: normal.includes('exclusivamente') ? 'exclusivo' : 'bloqueio', nomes, grupos: [grupo] };
  }
  if (/^nao inclu[ai].*nenhum privilegio/u.test(normal)) {
    const nomes = citados(texto.split(/\bexceto\b/iu)[0]);
    const excecao = texto.split(/\bexceto\b/iu)[1];
    const grupo = excecao && grupoMecanico(excecao);
    if (nomes.length && (!excecao || grupo)) {
      return { tipo: excecao ? 'exclusivo' : 'bloqueio', nomes, grupos: [grupo || '*'] };
    }
  }
  const separador = texto.indexOf(':');
  if (separador > 0) {
    const cabecalho = normalizar(texto.slice(0, separador));
    const grupo = grupoMecanico(cabecalho);
    const grupos = /^indicadores (?:ext|externos) e (?:int|internos)$/u.test(tituloComparavel(cabecalho))
      ? ['externo', 'interno'] : grupo && [grupo];
    const nomes = texto.slice(separador + 1).split(',').map(nome => nome.trim().replace(/^["“]|["”]$/gu, '').trim()).filter(Boolean);
    if (grupos && nomes.length) return {
      tipo: 'lista', grupos, nomes, domingo: /\bdomingos?\b/u.test(cabecalho),
      sequencial: cabecalho.includes('rodizio sequencial'), exclusivos: /\bexclusivos?\b/u.test(cabecalho),
    };
  }
  return null;
}

export function renomearTituloRegraMecanica(politica, de, para) {
  if (!politica?.textos?.length) return { erro: 'Sua conta ainda não tem um bloco de regras de Privilégios Mecânicos salvo.' };
  const indices = politica.textos.flatMap((texto, indice) => {
    const separador = texto.indexOf(':');
    return separador > 0 && tituloComparavel(texto.slice(0, separador)) === tituloComparavel(de) ? [indice] : [];
  });
  if (!indices.length) return { erro: 'Não encontrei esse título no bloco salvo. Confira a grafia em **Minhas regras**.' };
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

export function interpretarRegrasMecanicas(pergunta) {
  const limpar = linha => linha.trim().replace(/^(?:[-*•]|\d+[.)])\s+/u, '');
  const limpo = pergunta.trim().replace(/^```(?:text|plaintext|markdown)?[ \t]*\r?\n|\r?\n[ \t]*```$/giu, '');
  const titulo = /^(?:["“*]+\s*)?(?:por favor,? +)?(?:insira|inclua|adicione|registre|salve|coloque|atualize|substitua)\b[^\r\n:]*?\bregras?\b[^\r\n:]*?\bprivil[eé]gios? mec[aâ]nicos?\b\s*["”*]*[ \t]*:?\s*/iu;
  const temTitulo = titulo.test(limpo);
  const corpo = limpo.replace(titulo, '').trim();
  const linhas = corpo.split(/\r?\n/u).flatMap(linha => limpar(linha).split(
    /\s+(?:[-*•]\s+)?(?=(?:N[aã]o (?:repit[ae]|inclu(?:a|ir))\b|O irm[aã]o\s+["“]|(?:Leitor|Anci[aã]o de Apoio|Indicadores?|Volantes?)\s*(?:\([^):\r\n]+\)\s*)?(?:exclusivos? apenas nesse privil[eé]gio\s*)?:))/iu,
  )).map(limpar).filter(Boolean).map(texto => ({ texto, regra: interpretarLinha(texto) }));
  if (!temTitulo && (linhas.length < 2 || !linhas[0].regra || !linhas.some(linha => linha.regra?.tipo === 'lista'))) return null;
  const substituir = temTitulo && /\bsubstitua\b/iu.test(limpo.match(titulo)?.[0] || '');
  return { operacao: 'regras-mecanicas', linhas, ...(substituir && { substituir: true }) };
}

export function responderRegrasMecanicas(pergunta, pendente) {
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

export function compilarRegrasMecanicas(linhas, resolverId, atual) {
  const politica = atual ? structuredClone(atual) : { textos: [], intervalo: false, listas: {}, exclusivos: {}, bloqueios: {} };
  const adicionar = (mapa, id, grupos) => { mapa[id] = [...new Set([...(mapa[id] || []), ...grupos])]; };
  for (const { texto, regra } of linhas) {
    if (!politica.textos.some(anterior => normalizar(anterior) === normalizar(texto))) politica.textos.push(texto);
    if (regra.tipo === 'intervalo') {
      politica.intervalo = true;
      continue;
    }
    const ids = [...new Set(regra.nomes.map(nome => String(resolverId(nome))))];
    for (const grupo of regra.grupos) {
      if (regra.tipo === 'lista') {
        const anterior = politica.listas[grupo];
        politica.listas[grupo] = {
          ids: [...new Set([...(anterior?.ids || []), ...ids])],
          domingo: Boolean(anterior?.domingo || regra.domingo),
          sequencial: Boolean(anterior?.sequencial || regra.sequencial),
        };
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
  const { rows } = await db.query("SELECT to_regclass('assistente_regras_mecanicas') AS tabela");
  return Boolean(rows[0]?.tabela);
}

export async function lerRegrasMecanicas(db, responsavelId) {
  if (!responsavelId || !await tabelaDisponivel(db)) return null;
  const { rows } = await db.query('SELECT politica FROM assistente_regras_mecanicas WHERE responsavel_id = $1', [responsavelId]);
  return rows[0]?.politica || null;
}

export async function salvarRegrasMecanicas(db, responsavelId, politica) {
  if (!await tabelaDisponivel(db)) {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['assistente_regras_mecanicas/schema']);
    if (!await tabelaDisponivel(db)) {
      await db.query(`CREATE TABLE IF NOT EXISTS assistente_regras_mecanicas (
        responsavel_id INTEGER PRIMARY KEY REFERENCES publicadores(id) ON DELETE CASCADE,
        politica JSONB NOT NULL
      )`);
    }
  }
  await db.query(`INSERT INTO assistente_regras_mecanicas (responsavel_id, politica)
    VALUES ($1, $2::jsonb) ON CONFLICT (responsavel_id) DO UPDATE SET politica = EXCLUDED.politica`,
  [responsavelId, JSON.stringify(politica)]);
}
