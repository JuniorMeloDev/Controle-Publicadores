export const REFUSAL_ASSIGNMENT_TYPES = {
  vida_ministerio: 'Vida e Ministério',
  privilegios_mecanicos: 'Privilégios mecânicos',
  discursos_publicos: 'Discursos públicos',
  limpeza_semanal: 'Limpeza semanal e geral',
};

// Serviço de campo usa a mesma tela de responsáveis, mas não é uma origem de recusas.
export const ALERT_RESPONSIBLE_TYPES = { ...REFUSAL_ASSIGNMENT_TYPES, servico_campo: 'Serviço de campo' };

export function validateRefusalResponsibles(value) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new Error('Seleção de responsáveis inválida.');
  }
  const entries = Object.entries(value);
  if (entries.some(([type, id]) => !Object.hasOwn(ALERT_RESPONSIBLE_TYPES, type)
    || !Number.isInteger(id) || id <= 0 || id > 2147483647)) {
    throw new Error('Selecione um publicador válido para cada tipo de designação.');
  }
  return entries;
}

// The caller supplies a SQL expression for the assignment source, never request text.
export const refusalRecipientCondition = origin => `(a.super_admin=TRUE
  OR a.permissoes->'actions'->'designacoes_confirmacoes' = 'true'::jsonb
  OR ((g.id IS NULL OR g.ativo=TRUE) AND EXISTS (
    SELECT 1 FROM designacoes_recusas_responsaveis x
    WHERE x.publicador_id=p.id AND x.origem=${origin}
  )))`;
