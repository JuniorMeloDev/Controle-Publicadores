BEGIN;
CREATE TABLE IF NOT EXISTS muse_mcp (
  publicador_id integer PRIMARY KEY REFERENCES publicadores(id) ON DELETE CASCADE,
  codigo_hash text UNIQUE,
  desafio text,
  retorno text NOT NULL,
  cliente text NOT NULL,
  recurso text NOT NULL,
  token_hash text UNIQUE,
  expira_em timestamptz NOT NULL,
  minuto timestamptz,
  consultas integer NOT NULL DEFAULT 0,
  ultimo_uso timestamptz,
  CHECK ((codigo_hash IS NULL) <> (token_hash IS NULL))
);
ALTER TABLE muse_mcp ADD COLUMN IF NOT EXISTS verificado_em timestamptz;
COMMIT;
