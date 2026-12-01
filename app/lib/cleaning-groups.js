// The cleaning queries use g as the alias for grupos.
export const eligibleCleaningGroup = "g.ativo = TRUE AND lower(trim(g.nome_grupo)) NOT IN ('removidos', 'inativos')";

export async function validateCleaningGroups(client, values) {
    if (!Array.isArray(values) || !values.length || values.some(id => !Number.isInteger(id) || id <= 0 || id > 2147483647)) {
        throw new Error('Selecione pelo menos um grupo válido para a Limpeza Geral.');
    }
    const ids = [...new Set(values)];
    const { rows } = await client.query(`SELECT g.id FROM grupos g
        WHERE g.id = ANY($1::integer[]) AND ${eligibleCleaningGroup}`, [ids]);
    if (rows.length !== ids.length) throw new Error('Selecione apenas grupos disponíveis para limpeza.');
    return ids;
}
