CREATE TABLE IF NOT EXISTS muse_piloto (
  unico boolean PRIMARY KEY DEFAULT true CHECK (unico),
  publicador_id integer REFERENCES acessos_app(publicador_id) ON DELETE SET NULL,
  chave_hash text,
  escopos text[] NOT NULL DEFAULT '{}',
  expira_em timestamptz,
  minuto timestamptz,
  consultas integer NOT NULL DEFAULT 0
);

-- A proposta é vinculada à chave atual e substituída a cada nova escolha.
ALTER TABLE muse_piloto ADD COLUMN IF NOT EXISTS proposta jsonb;

-- Fixar o titular uma única vez. A remoção da conta não transfere o piloto.
INSERT INTO muse_piloto (publicador_id)
SELECT min(publicador_id) FROM acessos_app WHERE super_admin IS TRUE
HAVING count(*) = 1
ON CONFLICT (unico) DO NOTHING;

CREATE TABLE IF NOT EXISTS muse_auditoria (
  id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  criado_em timestamptz NOT NULL DEFAULT now(),
  evento text NOT NULL,
  status integer NOT NULL
);

-- Planejamento de permissões. Não emite credenciais nem habilita conexões.
CREATE TABLE IF NOT EXISTS muse_acessos_planejados (
  publicador_id integer PRIMARY KEY REFERENCES publicadores(id) ON DELETE CASCADE,
  recursos text[] NOT NULL DEFAULT '{}',
  revisao integer NOT NULL DEFAULT 1,
  atualizado_em timestamptz NOT NULL DEFAULT now()
);
