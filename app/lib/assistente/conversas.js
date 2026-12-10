import { randomUUID } from 'node:crypto';

export function listarConversas(db, publicadorId) {
  return db.query(
    `SELECT id, titulo FROM assistente_conversas
     WHERE publicador_id = $1 ORDER BY atualizado_em DESC, id DESC`,
    [publicadorId]
  );
}

export async function lerConversa(db, publicadorId, id) {
  const { rows } = await db.query(
    `SELECT c.id, c.titulo, COALESCE(
       json_agg(json_build_object('role', m.role, 'content', m.content) ORDER BY m.id)
         FILTER (WHERE m.id IS NOT NULL), '[]'
     ) AS mensagens
     FROM assistente_conversas c LEFT JOIN assistente_mensagens m ON m.conversa_id = c.id
     WHERE c.publicador_id = $1 AND c.id = $2 GROUP BY c.id`,
    [publicadorId, id]
  );
  return rows[0];
}

export async function lerContexto(db, publicadorId, id) {
  const { rows } = await db.query(
    `SELECT c.versao, m.role, m.content FROM assistente_conversas c
     LEFT JOIN LATERAL (
       SELECT id, role, content FROM assistente_mensagens WHERE conversa_id = c.id
       ORDER BY id DESC LIMIT 24
     ) m ON TRUE
     WHERE c.publicador_id = $1 AND c.id = $2 ORDER BY m.id DESC`,
    [publicadorId, id]
  );
  if (!rows.length) return null;

  const mensagens = [];
  let tamanho = 0;
  for (const { role, content } of rows) {
    if (!role || tamanho + content.length > 24_000) break;
    mensagens.unshift({ role, content });
    tamanho += content.length;
  }
  if (mensagens[0]?.role === 'assistant') mensagens.shift();
  return { versao: rows[0].versao, mensagens };
}

export async function salvarInteracao(db, publicadorId, id, versao, pergunta, resposta) {
  const conversaId = id || randomUUID();
  const resumo = Array.from(pergunta.replace(/\s+/g, ' '));
  const titulo = resumo.length > 52 ? resumo.slice(0, 51).join('').trimEnd() + '…' : resumo.join('');
  const selecionarConversa = id
    ? `UPDATE assistente_conversas SET atualizado_em = NOW(), versao = versao + 1
       WHERE publicador_id = $1 AND id = $2 AND versao = $3 RETURNING id, titulo`
    : `INSERT INTO assistente_conversas (publicador_id, id, titulo) VALUES ($1, $2, $3)
       RETURNING id, titulo`;

  const { rows } = await db.query(
    `WITH conversa AS (${selecionarConversa}), pergunta AS (
       INSERT INTO assistente_mensagens (conversa_id, role, content)
       SELECT id, 'user', $4 FROM conversa RETURNING conversa_id
     ), resposta AS (
       INSERT INTO assistente_mensagens (conversa_id, role, content)
       SELECT conversa_id, 'assistant', $5 FROM pergunta RETURNING conversa_id
     )
     SELECT conversa.id, conversa.titulo FROM conversa JOIN resposta ON resposta.conversa_id = conversa.id`,
    [publicadorId, conversaId, id ? versao : titulo, pergunta, resposta]
  );
  return rows[0];
}

export async function excluirConversa(db, publicadorId, id) {
  const { rowCount } = await db.query(
    'DELETE FROM assistente_conversas WHERE publicador_id = $1 AND id = $2',
    [publicadorId, id]
  );
  return rowCount > 0;
}
