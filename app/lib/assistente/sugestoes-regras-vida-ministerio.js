import { randomUUID } from 'node:crypto';

const politicaVazia = { textos: [], intervalo: false, listas: {}, exclusivos: {}, bloqueios: {} };
const tabelas = new WeakMap();

export async function prepararTabelasSugestoesRegras(db) {
  if (!tabelas.has(db)) {
    const criacao = (async () => {
      await db.query(`
      CREATE TABLE IF NOT EXISTS assistente_regras_vm_congregacao (
        id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
        politica JSONB NOT NULL,
        atualizado_por INTEGER REFERENCES publicadores(id) ON DELETE SET NULL,
        atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
      );
      `);
      await db.query(
        `INSERT INTO assistente_regras_vm_congregacao (id, politica)
         VALUES (1, $1::jsonb) ON CONFLICT (id) DO NOTHING`,
        [JSON.stringify(politicaVazia)]
      );
      await db.query(`
        CREATE TABLE IF NOT EXISTS assistente_sugestoes_regras_vm (
        id UUID PRIMARY KEY,
        solicitante_id INTEGER REFERENCES publicadores(id) ON DELETE SET NULL,
        conversa_id UUID REFERENCES assistente_conversas(id) ON DELETE SET NULL,
        texto TEXT NOT NULL,
        regra JSONB NOT NULL,
        publicadores JSONB NOT NULL DEFAULT '{}'::jsonb,
        status TEXT NOT NULL DEFAULT 'pendente'
          CHECK (status IN ('pendente', 'aprovada', 'rejeitada')),
        criada_em TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        revisada_por INTEGER REFERENCES publicadores(id) ON DELETE SET NULL,
        revisada_em TIMESTAMPTZ
        )
      `);
      await db.query(`
        CREATE INDEX IF NOT EXISTS assistente_sugestoes_regras_vm_pendentes_idx
        ON assistente_sugestoes_regras_vm (criada_em, id) WHERE status = 'pendente';
      `);
    })().catch(error => {
      tabelas.delete(db);
      throw error;
    });
    tabelas.set(db, criacao);
  }
  await tabelas.get(db);
}

export async function lerPoliticaVidaMinisterioCongregacao(db, { bloquear = false, somenteLeitura = false } = {}) {
  if (!somenteLeitura) await prepararTabelasSugestoesRegras(db);
  const { rows } = await db.query(
    `SELECT politica FROM assistente_regras_vm_congregacao WHERE id = 1${bloquear ? ' FOR UPDATE' : ''}`
  );
  return rows[0]?.politica || politicaVazia;
}

export async function salvarPoliticaVidaMinisterioCongregacao(db, politica, responsavelId) {
  await prepararTabelasSugestoesRegras(db);
  await db.query(
    `UPDATE assistente_regras_vm_congregacao
     SET politica = $1::jsonb, atualizado_por = $2, atualizado_em = NOW()
     WHERE id = 1`,
    [JSON.stringify(politica), responsavelId]
  );
}

export async function criarSugestoesRegrasVidaMinisterio(db, solicitanteId, conversaId, sugestoes) {
  await prepararTabelasSugestoesRegras(db);
  for (const sugestao of sugestoes) {
    await db.query(
      `INSERT INTO assistente_sugestoes_regras_vm
       (id, solicitante_id, conversa_id, texto, regra, publicadores)
       VALUES ($1, $2, $3, $4, $5::jsonb, $6::jsonb)`,
      [randomUUID(), solicitanteId, conversaId, sugestao.texto, JSON.stringify(sugestao.regra),
        JSON.stringify(sugestao.publicadores)]
    );
  }
}

export async function listarSugestoesRegrasVidaMinisterio(db) {
  await prepararTabelasSugestoesRegras(db);
  const { rows } = await db.query(`
    SELECT s.id, s.texto, s.criada_em,
      COALESCE(NULLIF(TRIM(p.nome_chamado), ''), p.nome_completo, 'Conta removida') AS solicitante
    FROM assistente_sugestoes_regras_vm s
    LEFT JOIN publicadores p ON p.id = s.solicitante_id
    WHERE s.status = 'pendente'
    ORDER BY s.criada_em, s.id
  `);
  return rows;
}

export async function bloquearSugestaoRegraVidaMinisterio(db, id) {
  await prepararTabelasSugestoesRegras(db);
  const { rows } = await db.query(`
    SELECT id, texto, regra, publicadores
    FROM assistente_sugestoes_regras_vm
    WHERE id = $1 AND status = 'pendente'
    FOR UPDATE
  `, [id]);
  return rows[0] || null;
}

export async function marcarSugestaoRegraVidaMinisterio(db, id, status, responsavelId) {
  const { rowCount } = await db.query(`
    UPDATE assistente_sugestoes_regras_vm
    SET status = $2, revisada_por = $3, revisada_em = NOW()
    WHERE id = $1 AND status = 'pendente'
  `, [id, status, responsavelId]);
  return rowCount > 0;
}
