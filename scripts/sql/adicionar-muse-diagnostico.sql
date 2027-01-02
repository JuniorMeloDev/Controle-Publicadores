CREATE SEQUENCE IF NOT EXISTS muse_mcp_posicao MINVALUE 0 MAXVALUE 29 CYCLE;
CREATE TABLE IF NOT EXISTS muse_mcp_diagnostico (
  posicao smallint PRIMARY KEY CHECK (posicao BETWEEN 0 AND 29),
  instante timestamptz NOT NULL DEFAULT clock_timestamp(),
  etapa text NOT NULL,
  resultado text NOT NULL,
  origem text
);
