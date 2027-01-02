-- Atualiza somente o modelo Publicador original, preservando perfis personalizados.
UPDATE muse_setores
SET recursos = array_append(recursos, 'campo_fim_de_semana'), revisao = revisao + 1
WHERE nome = 'Publicador'
  AND recursos = ARRAY['meu_cadastro','minhas_designacoes','meus_relatorios','meus_territorios']::text[];
