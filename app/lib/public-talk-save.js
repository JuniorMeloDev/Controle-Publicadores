import { registerAuditLog } from './audit-log.js';

export function buscarDiscursosDaReuniao(client, reuniaoId, data) {
  return client.query('SELECT id FROM discursos_publicos WHERE reuniao_id = $1 OR (reuniao_id IS NULL AND data = $2)',
    [reuniaoId, data]);
}

export async function inserirDiscursoPublico(client, userId, discurso, origem) {
  const { data, orador, tema, cantico, congregacao, presidente_id, reuniao_id } = discurso;
  const { rows: [salvo] } = await client.query(`
    INSERT INTO discursos_publicos (data, orador, tema, cantico, congregacao, presidente_id, reuniao_id)
    VALUES ($1, $2, $3, $4, $5, $6, $7)
    RETURNING *
  `, [data, orador, tema, cantico || null, congregacao, presidente_id || null, reuniao_id || null]);
  await registerAuditLog(client, {
    userId, action: 'discurso_criado', entity: 'discurso', entityId: salvo.id,
    details: { data, orador, tema, cantico, congregacao, ...(origem && { origem }) },
  });
  return salvo;
}
