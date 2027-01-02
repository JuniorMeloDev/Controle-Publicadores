import { createHash, randomBytes } from 'node:crypto';
import { listarPerfisMuse, recursosMuse, selecaoValida } from './muse-acessos.js';
import { registerAuditLog } from './audit-log.js';

function recusar(erro, status = 400) {
  throw Object.assign(new Error(erro), { statusMuse: status });
}

function hash(codigo) {
  return createHash('sha256').update(codigo.replace(/[\s-]/g, '').toUpperCase()).digest('hex');
}

export async function setoresPessoais(db, id, dados) {
  const [conta] = await listarPerfisMuse(db, id);
  if (!conta?.ativa) recusar('Conta indisponível.', 403);
  if (dados) {
    if (typeof dados.codigo !== 'string' || !dados.codigo.trim()) recusar('Informe o código.');
    const { rows: [setor] } = await db.query(
      'SELECT id FROM muse_setores WHERE codigo_hash=$1 FOR SHARE', [hash(dados.codigo)]);
    const invalido = 'Código inválido ou não autorizado para esta conta.';
    if (!setor) recusar(invalido);
    const { rows } = await db.query(`UPDATE muse_setor_pessoas SET ativado_em=coalesce(ativado_em,now())
      WHERE setor_id=$1 AND publicador_id=$2 RETURNING setor_id`, [setor.id, id]);
    if (!rows.length) recusar(invalido);
    await registerAuditLog(db, { userId: id, action: 'muse_ativar_setor', entity: 'muse_setor', entityId: setor.id });
  }
  const { rows: setores } = await db.query(`SELECT s.id,s.nome,s.recursos FROM muse_setores s
    JOIN muse_setor_pessoas p ON p.setor_id=s.id WHERE p.publicador_id=$1 AND p.ativado_em IS NOT NULL ORDER BY s.nome`, [id]);
  const recursos = conta.disponiveis.filter(op => setores.some(s => s.recursos.includes(op)));
  return { setores: setores.map(({ id, nome }) => ({ id, nome })), recursos };
}

export async function administrarSetores(db, id, dados) {
  const { rowCount } = await db.query(`SELECT 1 FROM muse_piloto JOIN acessos_app USING(publicador_id)
    WHERE publicador_id=$1 AND super_admin IS TRUE FOR SHARE`, [id]);
  if (!rowCount) recusar('Acesso exclusivo do titular do piloto.', 403);
  const pessoas = (await listarPerfisMuse(db)).filter(p => p.ativa && p.id !== id);
  let codigo;
  if (dados) {
    const { acao, revisao, recursos, membros } = dados;
    const nome = typeof dados.nome === 'string' ? dados.nome.trim() : '';
    if (!['criar','editar','renovar','excluir'].includes(acao)) recusar('Operação inválida.');
    let setor = dados.id;
    if (acao !== 'criar') {
      if (!Number.isInteger(setor) || !Number.isInteger(revisao)) recusar('Selecione o perfil.');
      const atual = await db.query('SELECT id FROM muse_setores WHERE id=$1 AND revisao=$2 FOR UPDATE', [setor, revisao]);
      if (!atual.rowCount) recusar('O perfil mudou. Recarregue a página.', 409);
    }
    if (acao === 'criar' || acao === 'renovar') codigo = randomBytes(10).toString('hex').toUpperCase().match(/.{4}/g).join('-');
    if (acao === 'excluir') await db.query('DELETE FROM muse_setores WHERE id=$1', [setor]);
    else if (acao === 'renovar') await db.query('UPDATE muse_setores SET codigo_hash=$1,revisao=revisao+1 WHERE id=$2', [hash(codigo), setor]);
    else {
      if (!nome || nome.length > 80 || !selecaoValida(recursos, Object.keys(recursosMuse)) || !recursos.length ||
          !Array.isArray(membros) || membros.some(m => !pessoas.some(p => p.id === m)))
        recusar('Confira o nome, as permissões e as contas selecionadas.');
      if (acao === 'criar') {
        const { rows } = await db.query('INSERT INTO muse_setores(nome,recursos,codigo_hash) VALUES($1,$2,$3) RETURNING id', [nome, recursos, hash(codigo)]);
        setor = rows[0].id;
      } else {
        await db.query('UPDATE muse_setores SET nome=$1,recursos=$2,revisao=revisao+1 WHERE id=$3', [nome, recursos, setor]);
        await db.query('DELETE FROM muse_setor_pessoas WHERE setor_id=$1 AND NOT(publicador_id=ANY($2::int[]))', [setor, membros]);
      }
      await db.query(`INSERT INTO muse_setor_pessoas(setor_id,publicador_id)
        SELECT $1,unnest($2::int[]) ON CONFLICT DO NOTHING`, [setor, membros]);
    }
    await registerAuditLog(db, { userId: id, action: 'muse_setor_' + acao, entity: 'muse_setor', entityId: setor,
      details: { membros, recursos } });
  }
  const { rows: setores } = await db.query(`SELECT s.id,s.nome,s.recursos,s.revisao,
    ARRAY(SELECT publicador_id FROM muse_setor_pessoas WHERE setor_id=s.id) AS membros,
    ARRAY(SELECT publicador_id FROM muse_setor_pessoas WHERE setor_id=s.id AND ativado_em IS NOT NULL) AS ativos
    FROM muse_setores s ORDER BY nome`);
  return { setores, pessoas: pessoas.map(({ id, nome, apelido }) => ({ id, nome, apelido })), codigo };
}
