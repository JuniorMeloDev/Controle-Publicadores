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

CREATE TABLE IF NOT EXISTS assistente_avaliacoes (
  mensagem_id BIGINT PRIMARY KEY REFERENCES assistente_mensagens(id) ON DELETE CASCADE,
  util BOOLEAN NOT NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE assistente_avaliacoes
  ADD COLUMN IF NOT EXISTS detalhes JSONB,
  ADD COLUMN IF NOT EXISTS revisada_em TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS frase TEXT,
  ADD COLUMN IF NOT EXISTS consulta TEXT,
  ADD COLUMN IF NOT EXISTS nota_revisao TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS assistente_avaliacoes_frase_idx
  ON assistente_avaliacoes (frase) WHERE frase IS NOT NULL;

CREATE INDEX IF NOT EXISTS assistente_mensagens_conversa_idx
  ON assistente_mensagens (conversa_id, id);

CREATE TABLE IF NOT EXISTS assistente_regras_vm_congregacao (
  id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  politica JSONB NOT NULL,
  atualizado_por INTEGER REFERENCES publicadores(id) ON DELETE SET NULL,
  atualizado_em TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO assistente_regras_vm_congregacao (id, politica)
VALUES (1, '{"textos":[],"intervalo":false,"listas":{},"exclusivos":{},"bloqueios":{}}'::jsonb)
ON CONFLICT (id) DO NOTHING;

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
);

CREATE INDEX IF NOT EXISTS assistente_sugestoes_regras_vm_pendentes_idx
  ON assistente_sugestoes_regras_vm (criada_em, id) WHERE status = 'pendente';

COMMIT;
