import { authorizeRequest } from '@/app/lib/request-authorization';
import { normalizeEmergencyContacts } from '@/app/lib/emergency-contacts';
import { ensureEmergencyContactsColumn } from '@/app/lib/emergency-contacts-server';
import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { getUserIdFromRequest, getUserPermissions } from '@/app/lib/server-access';
import { isAllowed } from '@/app/lib/access-control';
import { registerAuditLog } from '@/app/lib/audit-log';
import { prepararCadastroDeEstudantes } from '@/app/lib/estudantes-vida-ministerio';
import bcrypt from 'bcryptjs';

const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
});

export async function POST(req) {
  const denied = await authorizeRequest(req, 'POST');
  if (denied) return denied;
  const body = await req.json().catch(() => null);
  if (!body || typeof body !== 'object') return NextResponse.json({ message: 'Dados inválidos.' }, { status: 400 });
  const { 
    nome_completo, 
    nome_chamado,
    estudante_id,
    data_nascimento,
    data_batismo,
    sexo,         
    esperanca,    
    nome_grupo, 
    senha, 
    privilegios, 
    designacoes,
    telefone,
    email,
    cep,
    logradouro,
    numero,
    complemento,
    bairro,
    cidade,
    estado
  } = body;
  if (estudante_id != null && (!Number.isInteger(estudante_id) || estudante_id < 1 || estudante_id > 2147483647)) {
    return NextResponse.json({ message: 'Estudante inválido.' }, { status: 400 });
  }
  if (nome_chamado != null && (typeof nome_chamado !== 'string' || nome_chamado.length > 255 || nome_chamado.includes('\0'))) {
    return NextResponse.json({ message: 'Nome chamado inválido.' }, { status: 400 });
  }

  // Validação principal
  if (!nome_completo || !data_nascimento || !nome_grupo || !sexo) {
    return NextResponse.json({ message: 'Nome, Data de Nascimento, Sexo e Grupo são obrigatórios.' }, { status: 400 });
  }

  let contatos;
  try { contatos = normalizeEmergencyContacts(body.contatos_emergencia); }
  catch (error) { return NextResponse.json({ message: error.message }, { status: 400 }); }

  const client = await pool.connect();

  try {
    const userId = getUserIdFromRequest(req);
    const perms = await getUserPermissions(client, userId);
    if (!isAllowed(perms, 'publicadores_editar', 'actions') || (estudante_id && !isAllowed(perms, 'publicadores'))) {
      return NextResponse.json({ message: 'Acesso negado' }, { status: 403 });
    }
    await ensureEmergencyContactsColumn(client);
    if (estudante_id) await prepararCadastroDeEstudantes(client);
    await client.query('BEGIN');
    let estudante;
    if (estudante_id) {
      const { rows } = await client.query(`SELECT nome_chamado FROM estudantes_vida_ministerio
        WHERE id = $1 AND convertido_em IS NULL FOR UPDATE`, [estudante_id]);
      estudante = rows[0];
      if (!estudante) {
        await client.query('ROLLBACK');
        return NextResponse.json({ message: 'Esse estudante não está mais disponível para conversão.' }, { status: 409 });
      }
    }
    let hashSenha = null;
    if (senha && senha.trim() !== '') {
      const salt = await bcrypt.genSalt(10);
      hashSenha = await bcrypt.hash(senha, salt);
    }

    const finalPrivilegios = privilegios.length > 0 ? privilegios : null;
    const finalDesignacoes = designacoes.length > 0 ? designacoes : null;

    const grupoRes = await client.query('SELECT id FROM grupos WHERE nome_grupo = $1', [nome_grupo]);
    const grupo = grupoRes.rows[0];

    if (!grupo) {
      await client.query('ROLLBACK');
      return NextResponse.json({ message: 'Grupo de Campo não encontrado.' }, { status: 404 });
    }

    // --- QUERY ATUALIZADA PARA INSERIR TUDO ---
    const createdRes = await client.query(
      `INSERT INTO publicadores (
         nome_completo, data_nascimento, data_batismo, grupo_id, senha, privilegios, designacoes,
         telefone, email, cep, logradouro, numero, complemento, bairro, cidade, estado,
         sexo, esperanca, contatos_emergencia, nome_chamado
       )
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, $17, $18, $19::jsonb, $20)
       RETURNING id`,
      [
        nome_completo, data_nascimento, data_batismo || null, grupo.id, hashSenha, finalPrivilegios, finalDesignacoes,
        telefone || null, email || null, cep || null, logradouro || null, numero || null, 
        complemento || null, bairro || null, cidade || null, estado || null,
        sexo, esperanca || null, JSON.stringify(contatos), nome_chamado?.trim() || estudante?.nome_chamado || null
      ]
    );
    if (estudante_id) {
      await client.query(`UPDATE estudantes_vida_ministerio SET publicador_id = $2, convertido_em = NOW() WHERE id = $1`,
        [estudante_id, createdRes.rows[0].id]);
    }
    await registerAuditLog(client, {
      userId,
      action: 'publicador_criado',
      entity: 'publicador',
      details: { nome_completo, email, ...(estudante_id && { estudante_id }) }
    });

    await client.query('COMMIT');
    return NextResponse.json({ message: estudante_id ? 'Estudante convertido em publicador.' : 'Publicador cadastrado com sucesso!' }, { status: 201 });

  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return NextResponse.json({ message: 'Um publicador com este Nome Completo já existe.' }, { status: 409 });
    }
    // Tratamento de erro para constraints CHECK (como sexo ou esperanca)
    if (err.code === '23514') { // Código de erro para CHECK constraint
      return NextResponse.json({ message: `Valor inválido para Sexo ou Esperança. Verifique os dados.` }, { status: 400 });
    }
    console.error('Erro ao criar publicador:', err);
    return NextResponse.json({ message: 'Erro interno ao salvar o publicador.' }, { status: 500 });
  } finally {
    client.release();
  }
}
