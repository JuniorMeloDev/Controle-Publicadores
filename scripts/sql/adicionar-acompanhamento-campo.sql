-- Metadados por território. Saídas anteriores ficam sem lembretes automáticos.
ALTER TABLE campo_saidas ADD COLUMN IF NOT EXISTS acompanhamento jsonb NOT NULL DEFAULT '{}'::jsonb;
ALTER TABLE campo_designacoes ADD COLUMN IF NOT EXISTS revisado text;
