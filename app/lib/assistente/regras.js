const prefixoInstrucao = /^(?:(?:por favor[, ]+)?lembre(?:-se)?(?: de)?(?: que)?[\s:,]+|por favor[\s,]+)/iu;
const prefixoRegras = /^(?:coloque|adicione|inclua|registre|anote|salve)\s+(?:em|nas)\s+minhas\s+regras[\s:,]+/iu;
const excluir = /^(?:(?:n[aã]o|nunca(?: mais)?)\s+(?:considere|sugira|inclua|escale|designe|coloque|indique)|(?:pare de|evite)\s+(?:considerar|sugerir|incluir|escalar|designar|indicar))\s+(?:mais\s+)?(.+)/iu;
const excluirInvertido = /^(?:coloque|adicione|inclua|registre|anote|salve)\s+(.+?)\s+para\s+n[aã]o\s+ser(?:em)?\s+(?:designad[oa]s?|escalad[oa]s?|sugerid[oa]s?)$/iu;
const listarParaExcluir = /^(?:publicadores|pessoas) que n[aã]o (?:ser[aã]o|(?:devem|podem) ser) (?:designad[oa]s?|escalad[oa]s?|sugerid[oa]s?)\s*:\s*(.+)$/iu;
const liberar = /^(?:(?:pode\s+)?volt[ea]r?\s+a\s+(?:considerar|sugerir|incluir|escalar|designar|indicar)|(?:considere|sugira|inclua|escale|designe) novamente|(?:retire|remova|esque[cç]a)\s+(?:a\s+)?(?:exclus[aã]o|regra de exclus[aã]o)\s+d[eo]|libere)\s+(.+)/iu;
const listar = /^(?:quais (?:s[aã]o )?(?:as )?(?:minhas )?regras(?: do assistente| voc[eê] (?:aprendeu|guardou|lembra))?|(?:mostre|liste|veja|ver) (?:as )?(?:minhas )?regras(?: salvas| do assistente)?)$/iu;
const sufixoDesignacao = /\s+(?:para|em|nas?|das?|de)\s+(?:(?:nenhum[ao]|qualquer|todas? as|mais|futuras?|pr[oó]ximas?)\s+)?(?:minhas\s+)?(?:designa[cç](?:[aã]o|[oõ]es)|sugest(?:[aã]o|[oõ]es)|escalas?|partes?|privil[eé]gios?)(?:\s+(?:(?:ou|e)\s+(?:nenhum[ao]\s+)?(?:partes?|privil[eé]gios?|designa[cç](?:[aã]o|[oõ]es))|mec[aâ]nicos|futuras?|pr[oó]ximas?))*$/iu;

export function interpretarRegraPessoal(pergunta) {
  const instrucao = pergunta.trim().replace(prefixoInstrucao, '');
  const solicitacao = instrucao.replace(prefixoRegras, '').trim().replace(/[.!?]+$/, '');
  if (listar.test(solicitacao)) return { operacao: 'listar' };
  if (pergunta.trim().endsWith('?') && !/^(?:pode\s+)?volt/i.test(solicitacao)) return null;

  const permissao = liberar.exec(solicitacao);
  const pedidoDeRegistro = prefixoRegras.test(instrucao);
  const excluirPorFinalidade = () => (pedidoDeRegistro && listarParaExcluir.exec(solicitacao)) || excluirInvertido.exec(
    (pedidoDeRegistro ? 'Coloque ' + solicitacao : solicitacao).replace(sufixoDesignacao, ''));
  const exclusao = permissao ? null : excluir.exec(solicitacao) || excluirPorFinalidade();
  const correspondencia = permissao || exclusao;
  if (!correspondencia) return null;

  const pessoa = correspondencia[1].replace(sufixoDesignacao, '').replace(/^(?:o|a)\s+/iu, '')
    .replace(/^["“‘']|["”’']$/gu, '').trim();
  if (!pessoa || /[?!]/u.test(pessoa)) return null;
  return { operacao: permissao ? 'liberar' : 'excluir', pessoa };
}

export function interpretarConfirmacaoRegra(pergunta, pendente) {
  if (!pendente) return null;
  const normalizar = valor => String(valor || '').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const resposta = normalizar(pergunta);
  if (['nao', 'cancelar', 'nao e esse', 'nao e essa'].includes(resposta)) return { operacao: 'cancelar' };
  const afirmacao = /^(?:sim|confirmo|e esse|e essa|e ele|e ela|isso mesmo)(?: |$)/u.exec(resposta);
  const nome = resposta.slice(afirmacao?.[0].length || 0);
  if (!nome) {
    if (!afirmacao) return null;
    if (pendente.opcoes.length > 1) return { operacao: 'especificar', pendente };
    return { operacao: pendente.operacao, pessoaId: pendente.opcoes[0].id };
  }
  const encontrados = pendente.opcoes.filter(opcao =>
    [opcao.nome, opcao.apelido].some(item => normalizar(item) === nome));
  if (encontrados.length === 1) return { operacao: pendente.operacao, pessoaId: encontrados[0].id };
  return encontrados.length ? { operacao: 'especificar', pendente } : null;
}

export async function criarTabelaRegras(db) {
  await db.query(`
    CREATE TABLE IF NOT EXISTS assistente_pessoas_excluidas (
      responsavel_id INTEGER NOT NULL REFERENCES publicadores(id) ON DELETE CASCADE,
      publicador_id INTEGER NOT NULL REFERENCES publicadores(id) ON DELETE CASCADE,
      PRIMARY KEY (responsavel_id, publicador_id)
    )
  `);
}

async function regrasDisponiveis(db) {
  const { rows } = await db.query("SELECT to_regclass('assistente_pessoas_excluidas') AS tabela");
  return Boolean(rows[0]?.tabela);
}

export async function responsavelDasRegrasDoAssistente(db) {
  const configurado = process.env.ASSISTENTE_REGRAS_RESPONSAVEL_ID?.trim() || null;
  const { rows } = await db.query(`SELECT publicador_id FROM acessos_app
    WHERE super_admin = TRUE AND ($1::integer IS NULL OR publicador_id = $1)
    ORDER BY publicador_id LIMIT 1`, [configurado]);
  if (configurado && !rows.length) throw new Error('O responsável configurado pelas regras precisa ser super admin.');
  return rows[0]?.publicador_id ?? null;
}

export async function bloquearRegrasDoResponsavel(db, responsavelId) {
  await db.query('SELECT id FROM publicadores WHERE id = $1 FOR NO KEY UPDATE', [responsavelId]);
}

export async function listarExclusoes(db, responsavelId) {
  if (!responsavelId || !await regrasDisponiveis(db)) return [];
  const { rows } = await db.query(`
    SELECT p.id, p.nome_completo, p.nome_chamado
    FROM assistente_pessoas_excluidas r JOIN publicadores p ON p.id = r.publicador_id
    WHERE r.responsavel_id = $1
    ORDER BY COALESCE(NULLIF(TRIM(p.nome_chamado), ''), p.nome_completo), p.id
  `, [responsavelId]);
  return rows;
}

export async function alterarExclusao(db, responsavelId, pessoaId, operacao) {
  if (operacao === 'liberar') {
    if (!await regrasDisponiveis(db)) return false;
    const { rowCount } = await db.query(
      'DELETE FROM assistente_pessoas_excluidas WHERE responsavel_id = $1 AND publicador_id = $2', [responsavelId, pessoaId]);
    return rowCount > 0;
  }

  if (!await regrasDisponiveis(db)) {
    await db.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['assistente_pessoas_excluidas/schema']);
    if (!await regrasDisponiveis(db)) await criarTabelaRegras(db);
  }
  const { rowCount } = await db.query(
    'INSERT INTO assistente_pessoas_excluidas (responsavel_id, publicador_id) VALUES ($1, $2) ON CONFLICT DO NOTHING',
    [responsavelId, pessoaId]);
  return rowCount > 0;
}
