import { randomUUID } from 'node:crypto';

const prefixoAnexos = 'assistente:anexos:v1\n';
const prefixoAnexosReutilizaveis = 'assistente:anexos:v2\n';
const prefixoTexto = 'assistente:texto:v1\n';
const tabelasAnexos = new WeakMap();

function lerMensagem(role, content) {
  if (role === 'user' && content.startsWith(prefixoTexto)) return { role, content: content.slice(prefixoTexto.length) };
  const reutilizaveis = role === 'user' && content.startsWith(prefixoAnexosReutilizaveis);
  if (role === 'user' && (reutilizaveis || content.startsWith(prefixoAnexos))) {
    try {
      const prefixo = reutilizaveis ? prefixoAnexosReutilizaveis : prefixoAnexos;
      const dados = JSON.parse(content.slice(prefixo.length));
      if (typeof dados?.texto === 'string' && Array.isArray(dados.anexos) && dados.anexos.every(nome => typeof nome === 'string')) {
        return { role, content: dados.texto, anexos: dados.anexos, ...(reutilizaveis && { anexosReutilizaveis: true }) };
      }
    } catch {
      // Mensagens antigas podem conter o prefixo como parte do próprio texto.
    }
  }
  return { role, content };
}

export async function criarTabelaAnexos(db) {
  if (!tabelasAnexos.has(db)) {
    const criacao = db.query(`DO $$
      BEGIN
        IF to_regclass('assistente_anexos_recentes') IS NULL THEN
          PERFORM pg_advisory_xact_lock(hashtext('assistente_anexos_recentes/schema'));
          CREATE TABLE IF NOT EXISTS assistente_anexos_recentes (
            conversa_id UUID PRIMARY KEY REFERENCES assistente_conversas(id) ON DELETE CASCADE,
            entrada JSONB NOT NULL
          );
        END IF;
      END $$`).catch(error => {
      tabelasAnexos.delete(db);
      throw error;
    });
    tabelasAnexos.set(db, criacao);
  }
  await tabelasAnexos.get(db);
}

export async function lerAnexosRecentes(db, publicadorId, id, versao) {
  const { rows } = await db.query(
    `SELECT a.entrada FROM assistente_anexos_recentes a
     JOIN assistente_conversas c ON c.id = a.conversa_id
     WHERE c.publicador_id = $1 AND c.id = $2 AND c.versao = $3`,
    [publicadorId, id, versao]
  );
  return rows[0]?.entrada;
}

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
  const conversa = rows[0];
  if (conversa) conversa.mensagens = conversa.mensagens.map(({ role, content }) => lerMensagem(role, content));
  return conversa;
}

export async function lerContexto(db, publicadorId, id) {
  const { rows } = await db.query(
    `SELECT c.versao, m.role, m.content, anexos.content AS mensagem_com_anexos FROM assistente_conversas c
     LEFT JOIN LATERAL (
       SELECT id, role, content FROM assistente_mensagens WHERE conversa_id = c.id
       ORDER BY id DESC LIMIT 24
     ) m ON TRUE
     LEFT JOIN LATERAL (
       SELECT content FROM assistente_mensagens WHERE conversa_id = c.id AND role = 'user'
         AND (starts_with(content, $3) OR starts_with(content, $4)) AND content NOT LIKE '%"anexos":[]}'
       ORDER BY id DESC LIMIT 1
     ) anexos ON TRUE
     WHERE c.publicador_id = $1 AND c.id = $2 ORDER BY m.id DESC`,
    [publicadorId, id, prefixoAnexos, prefixoAnexosReutilizaveis]
  );
  if (!rows.length) return null;

  const mensagens = [];
  let tamanho = 0;
  for (const { role, content } of rows) {
    if (!role || tamanho + content.length > 24_000) break;
    mensagens.unshift(lerMensagem(role, content));
    tamanho += content.length;
  }
  if (mensagens[0]?.role === 'assistant') mensagens.shift();
  const ultimaComAnexos = rows[0].mensagem_com_anexos;
  return { versao: rows[0].versao, mensagens, mensagemComAnexos: ultimaComAnexos && lerMensagem('user', ultimaComAnexos) };
}

export async function salvarInteracao(db, publicadorId, id, versao, pergunta, resposta, anexos = [], entradaAnexos) {
  const conversaId = id || randomUUID();
  const resumo = Array.from((pergunta || anexos[0] || '').replace(/\s+/g, ' '));
  const titulo = resumo.length > 52 ? resumo.slice(0, 51).join('').trimEnd() + '…' : resumo.join('');
  let mensagem = pergunta;
  if (anexos.length) mensagem = (entradaAnexos ? prefixoAnexosReutilizaveis : prefixoAnexos) + JSON.stringify({ texto: pergunta, anexos });
  else if ([prefixoAnexos, prefixoAnexosReutilizaveis, prefixoTexto].some(prefixo => pergunta.startsWith(prefixo))) mensagem = prefixoTexto + pergunta;
  const selecionarConversa = id
    ? `UPDATE assistente_conversas SET atualizado_em = NOW(), versao = versao + 1
       WHERE publicador_id = $1 AND id = $2 AND versao = $3 RETURNING id, titulo`
    : `INSERT INTO assistente_conversas (publicador_id, id, titulo) VALUES ($1, $2, $3)
       RETURNING id, titulo`;

  if (entradaAnexos) await criarTabelaAnexos(db);
  const guardarAnexos = entradaAnexos ? `, anexos AS (
       INSERT INTO assistente_anexos_recentes (conversa_id, entrada)
       SELECT conversa_id, $6::jsonb FROM pergunta
       ON CONFLICT (conversa_id) DO UPDATE SET entrada = EXCLUDED.entrada
     )` : '';
  const valores = [publicadorId, conversaId, id ? versao : titulo, mensagem, resposta];
  if (entradaAnexos) valores.push(JSON.stringify(entradaAnexos));
  const { rows } = await db.query(
    `WITH conversa AS (${selecionarConversa}), pergunta AS (
       INSERT INTO assistente_mensagens (conversa_id, role, content)
       SELECT id, 'user', $4 FROM conversa RETURNING conversa_id
     ), resposta AS (
       INSERT INTO assistente_mensagens (conversa_id, role, content)
       SELECT conversa_id, 'assistant', $5 FROM pergunta RETURNING conversa_id
     )${guardarAnexos}
     SELECT conversa.id, conversa.titulo FROM conversa JOIN resposta ON resposta.conversa_id = conversa.id`,
    valores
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
