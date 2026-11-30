// app/api/login/route.js

import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import bcrypt from 'bcryptjs'; // Para comparar senhas
import jwt from 'jsonwebtoken'; // Para criar o token de sessão
import { serialize } from 'cookie'; // Para criar o cookie
import { linkLoginDevicePush, pushDeviceId, pushEnabledOnLogin, revokePushDevice } from '@/app/lib/push-subscriptions';

const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
  // A configuração 'ssl' foi removida
});

// Uma "chave secreta" para assinar nosso token.
// Guarde isso no seu .env.local
const JWT_SECRET = process.env.JWT_SECRET;

export async function POST(req) {
  const body = await req.json();
  const { email, senha, manterConectado } = body;
  if (typeof email !== 'string' || typeof senha !== 'string' || email.length > 254 || senha.length > 200) return NextResponse.json({ message: 'Dados inválidos.' }, { status: 400 });

  const client = await pool.connect();

  try {
    // 1. Encontrar o usuário pelo email
    const userRes = await client.query(
      'SELECT id, nome_completo, senha FROM publicadores WHERE LOWER(TRIM(email)) = $1',
      [email.trim().toLowerCase()]
    );
    const user = userRes.rows[0];

    // 2. Se o usuário não existe, ou não tem senha cadastrada
    if (userRes.rows.length !== 1 || !user?.senha) {
      return NextResponse.json({ message: 'Email ou senha inválidos.' }, { status: 401 }); // ALTERADO: Mensagem
    }

    // 3. Verificar se a pessoa tem permissão (ex: é ancião ou SM)
    //    (Adapte essa lógica para seu caso)
    const senhaCorreta = await bcrypt.compare(senha, user.senha);

    if (!senhaCorreta) {
      return NextResponse.json({ message: 'Email ou senha inválidos.' }, { status: 401 }); // ALTERADO: Mensagem
    }
    const deviceId = pushDeviceId(req);
    const pushRevoked = await revokePushDevice(client, deviceId, user.id);
    if (pushEnabledOnLogin(req, deviceId)) {
      try { await linkLoginDevicePush(client, deviceId, user.id, process.env.VAPID_PUBLIC_KEY); }
      catch (error) { console.error('Falha ao vincular notificações no login:', error.code || error.name); }
    }

    // 5. LOGIN BEM-SUCEDIDO! Criar a sessão.
    // Criamos um "token" (um crachá digital)
    const sessionDuration = manterConectado === true ? 30 * 24 * 60 * 60 : 8 * 60 * 60;
    const token = jwt.sign(
      { userId: user.id, nome: user.nome_completo }, // O que guardamos no crachá
      JWT_SECRET,
      { expiresIn: sessionDuration }
    );

    // 6. Colocamos esse crachá em um "cookie" seguro
    const cookie = serialize('auth_token', token, {
      httpOnly: true, // O JavaScript do navegador não pode ver
      secure: process.env.NODE_ENV === 'production', // Só enviar em HTTPS
      maxAge: sessionDuration,
      path: '/', // Válido para o site inteiro
      sameSite: 'lax', // Reconhece a sessão ao abrir o app por um link de outro site.
    });

    // 7. Envia a resposta de sucesso com o cookie no cabeçalho
    return NextResponse.json({ message: 'Login bem-sucedido!', pushRevoked }, {
      status: 200,
      headers: { 'Set-Cookie': cookie }
    });

  } catch (err) {
    console.error('Erro no login:', err);
    return NextResponse.json({ message: 'Erro interno do servidor.' }, { status: 500 });
  } finally {
    client.release();
  }
}
