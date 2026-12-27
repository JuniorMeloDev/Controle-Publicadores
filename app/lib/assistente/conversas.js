import { randomUUID } from 'node:crypto';
import { variantesDeConsulta } from './interpretacoes.js';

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

const tabelasAvaliacoes = new WeakMap();

function prepararAvaliacoes(db) {
  if (!tabelasAvaliacoes.has(db)) {
    const criacao = db.query(`DO $$
      BEGIN
        IF NOT EXISTS (SELECT 1 FROM pg_attribute WHERE attrelid = to_regclass('assistente_avaliacoes')
          AND attname = 'nota_revisao' AND NOT attisdropped) THEN
          PERFORM pg_advisory_xact_lock(hashtext('assistente_avaliacoes/schema'));
          CREATE TABLE IF NOT EXISTS assistente_avaliacoes (
            mensagem_id BIGINT PRIMARY KEY REFERENCES assistente_mensagens(id) ON DELETE CASCADE,
            util BOOLEAN NOT NULL,
            atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
          );
          ALTER TABLE assistente_avaliacoes ADD COLUMN IF NOT EXISTS detalhes JSONB,
            ADD COLUMN IF NOT EXISTS revisada_em TIMESTAMPTZ,
            ADD COLUMN IF NOT EXISTS frase TEXT, ADD COLUMN IF NOT EXISTS consulta TEXT,
            ADD COLUMN IF NOT EXISTS nota_revisao TEXT;
          CREATE UNIQUE INDEX IF NOT EXISTS assistente_avaliacoes_frase_idx
            ON assistente_avaliacoes (frase) WHERE frase IS NOT NULL;
        END IF;
      END $$`).catch(error => {
      tabelasAvaliacoes.delete(db);
      throw error;
    });
    tabelasAvaliacoes.set(db, criacao);
  }
  return tabelasAvaliacoes.get(db);
}

export async function avaliarResposta(db, publicadorId, conversaId, mensagemId, util, detalhes = null) {
  await prepararAvaliacoes(db);
  const operacao = util === null
    ? 'DELETE FROM assistente_avaliacoes WHERE mensagem_id IN (SELECT id FROM propria)'
    : `INSERT INTO assistente_avaliacoes (mensagem_id, util, detalhes) SELECT id, $4, $5::jsonb FROM propria
       ON CONFLICT (mensagem_id) DO UPDATE SET util = EXCLUDED.util, detalhes = EXCLUDED.detalhes,
         atualizado_em = clock_timestamp(), revisada_em = NULL, frase = NULL, consulta = NULL, nota_revisao = NULL`;
  const valores = [publicadorId, conversaId, mensagemId];
  if (util !== null) valores.push(util, !util && detalhes ? JSON.stringify(detalhes) : null);
  const { rows } = await db.query(`WITH propria AS (
      SELECT m.id FROM assistente_mensagens m JOIN assistente_conversas c ON c.id = m.conversa_id
      WHERE c.publicador_id = $1 AND c.id = $2 AND m.id = $3 AND m.role = 'assistant'
    ), voto AS (${operacao}) SELECT id FROM propria`, valores);
  return rows.length > 0;
}

export async function buscarInterpretacao(db, frase) {
  try {
    await prepararAvaliacoes(db);
    const { grupo, frases } = variantesDeConsulta(frase);
    const { rows } = await db.query(`SELECT frase, consulta FROM assistente_avaliacoes
      WHERE frase = ANY($1::text[]) AND NOT util AND revisada_em IS NOT NULL`, [frases]);
    const exata = rows.find(item => item.frase === frase);
    if (exata) return exata.consulta;
    const destinos = new Set(rows.map(item => item.consulta));
    if (destinos.size !== 1 || (grupo && !destinos.has(grupo))) return null;
    return rows[0].consulta;
  } catch (error) {
    // O chat continua disponível enquanto a instalação aguarda a migração.
    if (['42501', '25006', '42P01', '42703'].includes(error.code)) return null;
    throw error;
  }
}

export async function definirInterpretacao(db, id, versao, frase, consulta) {
  await prepararAvaliacoes(db);
  const resultado = await db.query(`UPDATE assistente_avaliacoes
    SET frase = $3, consulta = $4, atualizado_em = clock_timestamp()
    WHERE mensagem_id = $1 AND atualizado_em::text = $2 AND NOT util AND revisada_em IS NOT NULL
      AND detalhes->>'motivo' IN ('interpretacao', 'incorreta', 'incompleta')`, [id, versao, frase, consulta]);
  return resultado.rowCount === 1;
}

export async function painelAvaliacoes(db, revisadas, pagina, somenteAtivas = false) {
  await prepararAvaliacoes(db);
  const limite = 20;
  const { rows: grupos } = await db.query(`SELECT util, detalhes->>'motivo' AS motivo, COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE NOT util AND revisada_em IS NULL)::int AS pendentes
    FROM assistente_avaliacoes GROUP BY util, detalhes->>'motivo' ORDER BY total DESC`);
  const { rows } = await db.query(`SELECT a.mensagem_id::text AS id, a.atualizado_em::text AS versao,
      a.frase, a.consulta, a.nota_revisao AS nota,
      a.atualizado_em AS data, a.detalhes->>'motivo' AS motivo, a.detalhes->>'correcao' AS correcao,
      CASE WHEN a.detalhes->>'compartilhar' = 'true' THEN m.content END AS resposta
    FROM assistente_avaliacoes a JOIN assistente_mensagens m ON m.id = a.mensagem_id
    WHERE NOT a.util AND m.role = 'assistant' AND (a.revisada_em IS NOT NULL) = $1
      AND (NOT $4::boolean OR a.frase IS NOT NULL)
    ORDER BY GREATEST(a.atualizado_em, a.revisada_em) DESC, a.mensagem_id DESC LIMIT $2 OFFSET $3`, [revisadas, limite + 1, pagina * limite, somenteAtivas]);
  return { grupos, itens: rows.slice(0, limite), mais: rows.length > limite };
}

export async function respostaParaConferencia(db, id, versao) {
  await prepararAvaliacoes(db);
  const { rows } = await db.query(`SELECT m.content FROM assistente_avaliacoes a
    JOIN assistente_mensagens m ON m.id = a.mensagem_id
    WHERE a.mensagem_id = $1 AND a.atualizado_em::text = $2 AND NOT a.util
      AND m.role = 'assistant' AND a.detalhes->>'compartilhar' = 'true'`, [id, versao]);
  return rows[0]?.content;
}

export async function revisarAvaliacao(db, id, versao, nota = '') {
  await prepararAvaliacoes(db);
  const resultado = await db.query(`UPDATE assistente_avaliacoes SET revisada_em = NOW(), nota_revisao = NULLIF($3, '')
    WHERE mensagem_id = $1 AND atualizado_em::text = $2 AND NOT util AND revisada_em IS NULL`, [id, versao, nota]);
  return resultado.rowCount === 1;
}

export async function lerConversa(db, publicadorId, id) {
  // Uma instalação sem permissão para criar tabelas ainda pode abrir o histórico antigo.
  const comAvaliacoes = await prepararAvaliacoes(db).then(() => true, error => {
    if (error.code === '42501' || error.code === '25006') return false;
    throw error;
  });
  const { rows } = await db.query(
    `SELECT c.id, c.titulo, COALESCE(
       json_agg(json_build_object('role', m.role, 'content', m.content${comAvaliacoes ? ", 'mensagemId', m.id::text, 'util', a.util, 'detalhes', a.detalhes" : ''}) ORDER BY m.id)
         FILTER (WHERE m.id IS NOT NULL), '[]'
     ) AS mensagens
     FROM assistente_conversas c LEFT JOIN assistente_mensagens m ON m.conversa_id = c.id
     ${comAvaliacoes ? 'LEFT JOIN assistente_avaliacoes a ON a.mensagem_id = m.id' : ''}
     WHERE c.publicador_id = $1 AND c.id = $2 GROUP BY c.id`,
    [publicadorId, id]
  );
  const conversa = rows[0];
  if (conversa) conversa.mensagens = conversa.mensagens.map(({ role, content, mensagemId, util, detalhes }) =>
    role === 'assistant' && mensagemId ? { role, content, mensagemId, util, detalhes } : lerMensagem(role, content));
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
       SELECT conversa_id, 'assistant', $5 FROM pergunta RETURNING conversa_id, id
     )${guardarAnexos}
     SELECT conversa.id, conversa.titulo, resposta.id::text AS "mensagemId" FROM conversa JOIN resposta ON resposta.conversa_id = conversa.id`,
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
