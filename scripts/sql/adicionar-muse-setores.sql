BEGIN;
CREATE TABLE IF NOT EXISTS muse_setores (
  id serial PRIMARY KEY,
  nome varchar(80) NOT NULL UNIQUE,
  recursos text[] NOT NULL,
  codigo_hash text NOT NULL UNIQUE,
  revisao integer NOT NULL DEFAULT 1
);
CREATE TABLE IF NOT EXISTS muse_setor_pessoas (
  setor_id integer REFERENCES muse_setores(id) ON DELETE CASCADE,
  publicador_id integer REFERENCES publicadores(id) ON DELETE CASCADE,
  ativado_em timestamptz,
  PRIMARY KEY (setor_id, publicador_id)
);
CREATE INDEX IF NOT EXISTS muse_setor_pessoa_idx ON muse_setor_pessoas(publicador_id);
COMMIT;
