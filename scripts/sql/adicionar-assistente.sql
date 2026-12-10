BEGIN;

CREATE TABLE IF NOT EXISTS assistente_conversas (
  id UUID PRIMARY KEY,
  publicador_id INTEGER NOT NULL REFERENCES publicadores(id) ON DELETE CASCADE,
  titulo TEXT NOT NULL,
  versao INTEGER NOT NULL DEFAULT 1,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS assistente_conversas_publicador_idx
  ON assistente_conversas (publicador_id, atualizado_em DESC, id DESC);

CREATE TABLE IF NOT EXISTS assistente_mensagens (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  conversa_id UUID NOT NULL REFERENCES assistente_conversas(id) ON DELETE CASCADE,
  role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
  content TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS assistente_mensagens_conversa_idx
  ON assistente_mensagens (conversa_id, id);

COMMIT;
