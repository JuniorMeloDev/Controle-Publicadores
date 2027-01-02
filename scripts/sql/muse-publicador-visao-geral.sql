-- Preserva membros, ativações e demais permissões do perfil básico.
UPDATE muse_setores
SET recursos = array_append(recursos, 'visao_geral'), revisao = revisao + 1
WHERE nome = 'Publicador' AND NOT ('visao_geral' = ANY(recursos));
