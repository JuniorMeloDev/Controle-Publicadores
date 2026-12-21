const mesesPorExtenso = ['um', 'dois', 'tres', 'quatro', 'cinco', 'seis', 'sete', 'oito', 'nove', 'dez', 'onze', 'doze'];

export function interpretarRegraDeSubstituicao(pergunta) {
  const texto = pergunta.trim().replace(/[.!]+$/u, '');
  const normal = texto.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const cabecalho = texto.split(/[:\r\n]/u, 1)[0].normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
  const operacao = 'regras-substituicao';
  if (/^(?:(?:me )?(?:diga |explique |mostre ))?(?:como|onde|qual o passo a passo)\b/u.test(normal) && /\bregras?\b/u.test(normal) &&
      /\b(?:insiro|insere|inserir|adiciono|adicionar|cadastro|cadastrar|crio|criar|incluo|incluir|salvo|salvar|configuro|configurar|escrevo|digito|digitar|faco|fazer)\b/u.test(normal)) {
    return { operacao, modo: 'ajuda' };
  }
  if (/^(?:limpe|remova|apague|desative) (?:a )?prioridade por historico (?:nas|de) substituicoes$/u.test(normal)) {
    return { operacao, modo: 'historico', mesesRecentes: null };
  }
  if (/^(?:liste|mostre|veja) (?:a |as )?(?:lista|regras) de substitui[çc][õo]es$/iu.test(texto)) {
    return { operacao: 'regras-substituicao', modo: 'listar' };
  }
  if (/^(?:limpe|remova|apague) (?:a )?lista de substitui[çc][õo]es$/iu.test(texto)) {
    return { operacao: 'regras-substituicao', modo: 'limpar' };
  }
  const pedido = /^(priorize|use apenas) (?:nas|para) substitui[çc][õo]es\s*:\s*(.*)$/ius.exec(texto);
  const comando = /^(?:por favor )?(?:(?:para|nas) substituicoes )?(?:insira|inserir|inclua|incluir|adicione|adicionar|salve|registre|crie|coloque|priorize|prefira|considere|de prioridade)\b/u.test(normal);
  const falaDeSubstituicoes = /\b(?:substituicoes|subsitituicoes)\b/u.test(cabecalho);
  if (!pergunta.trim().endsWith('?') && comando && /\bmais\b/u.test(normal) && /\bpartes?\b/u.test(normal) &&
      (falaDeSubstituicoes || /^(?:priorize|prefira|de prioridade)\b/u.test(normal))) {
    const periodo = /\b(?:ultimos|ultimas)\s+(\d+|[a-z]+)\s+mes(?:es)?\b/u.exec(normal)?.[1];
    const mesesRecentes = /^\d+$/u.test(periodo || '') ? Number(periodo) : mesesPorExtenso.indexOf(periodo) + 1;
    return { operacao, modo: mesesRecentes >= 1 && mesesRecentes <= 12 ? 'historico' : 'orientar-historico', mesesRecentes };
  }
  if (!pedido && comando && /\bregras?\b/u.test(cabecalho) && falaDeSubstituicoes) {
    return { operacao, modo: 'ajuda' };
  }
  if (!pedido) return null;
  return { operacao: 'regras-substituicao', modo: /^priorize$/iu.test(pedido[1]) ? 'priorizar' : 'reservar', nomes: pedido[2].trim() };
}

export async function lerRegraDeSubstituicao(db, publicadorId) {
  if (!publicadorId) return null;
  const { rows: [existe] } = await db.query("SELECT to_regclass('assistente_regras_substituicao') AS tabela");
  if (!existe?.tabela) return null;
  const { rows: [regra] } = await db.query(`SELECT exclusiva, publicadores_ids AS ids,
    (to_jsonb(r)->>'meses_recentes')::int AS "mesesRecentes", ARRAY(
      SELECT COALESCE(NULLIF(trim(p.nome_chamado), ''), p.nome_completo)
      FROM unnest(r.publicadores_ids) WITH ORDINALITY AS lista(id, ordem)
      JOIN publicadores p ON p.id = lista.id ORDER BY lista.ordem
    ) AS nomes
    FROM assistente_regras_substituicao r WHERE responsavel_id = $1`, [publicadorId]);
  return regra ?? null;
}

export async function prepararRegraDeSubstituicao(db) {
  const { rows: [estado] } = await db.query(`SELECT EXISTS (
    SELECT 1 FROM pg_attribute
    WHERE attrelid = to_regclass('assistente_regras_substituicao') AND attname = 'meses_recentes' AND NOT attisdropped
  ) AS atualizado`);
  if (estado.atualizado) return;
  await db.query("SELECT pg_advisory_xact_lock(hashtext('assistente_regras_substituicao/schema'))");
  await db.query(`CREATE TABLE IF NOT EXISTS assistente_regras_substituicao (
      responsavel_id INTEGER PRIMARY KEY REFERENCES publicadores(id) ON DELETE CASCADE,
      exclusiva BOOLEAN NOT NULL,
      publicadores_ids INTEGER[] NOT NULL,
      meses_recentes INTEGER CHECK (meses_recentes BETWEEN 1 AND 12)
    )`);
  await db.query(`ALTER TABLE assistente_regras_substituicao
    ADD COLUMN IF NOT EXISTS meses_recentes INTEGER CHECK (meses_recentes BETWEEN 1 AND 12)`);
}

export async function salvarRegraDeSubstituicao(db, publicadorId, regra) {
  if (!regra) {
    const { rows: [existe] } = await db.query("SELECT to_regclass('assistente_regras_substituicao') AS tabela");
    if (existe?.tabela) await db.query('DELETE FROM assistente_regras_substituicao WHERE responsavel_id = $1', [publicadorId]);
    return;
  }
  await db.query(`INSERT INTO assistente_regras_substituicao (responsavel_id, exclusiva, publicadores_ids, meses_recentes)
    VALUES ($1, $2, $3::int[], $4) ON CONFLICT (responsavel_id) DO UPDATE
    SET exclusiva=EXCLUDED.exclusiva, publicadores_ids=EXCLUDED.publicadores_ids, meses_recentes=EXCLUDED.meses_recentes`,
    [publicadorId, regra.exclusiva, regra.ids, regra.mesesRecentes ?? null]);
}

export function periodoRecenteDeSubstituicao(ate, meses) {
  const limite = new Date(`${ate}T00:00:00Z`);
  const dia = limite.getUTCDate();
  limite.setUTCDate(1);
  limite.setUTCMonth(limite.getUTCMonth() - meses);
  const ultimoDia = new Date(Date.UTC(limite.getUTCFullYear(), limite.getUTCMonth() + 1, 0)).getUTCDate();
  limite.setUTCDate(Math.min(dia, ultimoDia));
  return { inicio: limite.toISOString().slice(0, 10), ate };
}

export function ordenarCandidatosDeSubstituicao(candidatos, regra, partesRecentes = []) {
  if (!regra) return candidatos;
  const quantidade = new Map();
  for (const parte of partesRecentes) {
    if (parte.resposta === 'nao') continue;
    const id = String(parte.publicador_id);
    quantidade.set(id, (quantidade.get(id) ?? 0) + 1);
  }
  const ranqueados = quantidade.size ? [...candidatos].sort((a, b) =>
    (quantidade.get(String(b.id)) ?? 0) - (quantidade.get(String(a.id)) ?? 0)) : candidatos;
  const ordem = new Map(regra.ids.map((id, indice) => [String(id), indice]));
  const selecionados = ranqueados.filter(candidato => ordem.has(String(candidato.id)))
    .sort((a, b) => ordem.get(String(a.id)) - ordem.get(String(b.id)));
  return regra.exclusiva ? selecionados : [...selecionados, ...ranqueados.filter(candidato => !ordem.has(String(candidato.id)))];
}
