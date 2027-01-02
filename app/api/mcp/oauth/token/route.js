import { trocar } from '@/app/lib/muse-oauth';
import { diagnosticar } from '@/app/lib/muse-diagnostico';
import { poolMuse, respostaMuse } from '@/app/lib/muse-server';

export async function POST(request) {
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded')) {
    diagnosticar('Credencial', 'Formato de pedido inválido');
    return respostaMuse({ error: 'invalid_request' }, 400);
  }
  const params = new URLSearchParams(await request.text());
  const token = await trocar(poolMuse, Object.fromEntries(params));
  diagnosticar('Credencial', token ? 'Conexão autorizada' : 'Troca de código recusada');
  return token ? respostaMuse(token) : respostaMuse({ error: 'invalid_grant' }, 400);
}
