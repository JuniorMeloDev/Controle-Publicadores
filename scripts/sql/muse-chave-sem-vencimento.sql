UPDATE muse_piloto p
SET expira_em = 'infinity'::timestamptz
FROM acessos_app a
WHERE a.publicador_id = p.publicador_id AND a.super_admin IS TRUE
  AND p.chave_hash IS NOT NULL AND isfinite(p.expira_em) AND p.expira_em > now();
