const prefixoInstrucao = /^(?:(?:por favor[, ]+)?lembre(?:-se)?(?: de)?(?: que)?[\s:,]+|por favor[\s,]+)/iu;
const excluir = /^(?:(?:n[aã]o|nunca(?: mais)?)\s+(?:considere|sugira|inclua|escale|designe|coloque|indique)|(?:pare de|evite)\s+(?:considerar|sugerir|incluir|escalar|designar|indicar))\s+(?:mais\s+)?(.+)/iu;
const liberar = /^(?:(?:pode\s+)?volt[ea]r?\s+a\s+(?:considerar|sugerir|incluir|escalar|designar|indicar)|(?:considere|sugira|inclua|escale|designe) novamente|(?:retire|remova|esque[cç]a)\s+(?:a\s+)?(?:exclus[aã]o|regra de exclus[aã]o)\s+d[eo]|libere)\s+(.+)/iu;
const listar = /^(?:quais (?:s[aã]o )?(?:as )?(?:minhas )?regras(?: voc[eê] (?:aprendeu|guardou|lembra))?|(?:mostre|liste|veja|ver) (?:as )?(?:minhas )?regras(?: salvas)?)$/iu;
const sufixoDesignacao = /\s+(?:para|em|nas?|das?|de)\s+(?:(?:nenhum[ao]|qualquer|todas? as|mais|futuras?|pr[oó]ximas?)\s+)?(?:minhas\s+)?(?:designa[cç][aã]o|designa[cç][oõ]es|sugest[aã]o|sugest[oõ]es|escala|escalas|privil[eé]gios)(?:\s+(?:mec[aâ]nicos|futuras?|pr[oó]ximas?))?$/iu;

export function interpretarRegraPessoal(pergunta) {
  const solicitacao = pergunta.trim().replace(prefixoInstrucao, '').trim().replace(/[.!?]+$/, '');
  if (listar.test(solicitacao)) return { operacao: 'listar' };
  if (pergunta.trim().endsWith('?') && !/^(?:pode\s+)?volt/i.test(solicitacao)) return null;

  const permissao = liberar.exec(solicitacao);
  const exclusao = permissao ? null : excluir.exec(solicitacao);
  const correspondencia = permissao || exclusao;
  if (!correspondencia) return null;

  const pessoa = correspondencia[1].replace(sufixoDesignacao, '').replace(/^(?:o|a)\s+/iu, '')
    .replace(/^["“‘']|["”’']$/gu, '').trim();
  if (!pessoa || pessoa.length > 120 || /[\r\n;,?!]/u.test(pessoa)) return null;
  return { operacao: permissao ? 'liberar' : 'excluir', pessoa };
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
