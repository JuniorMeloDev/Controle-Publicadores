import { trocar } from '@/app/lib/muse-oauth';
import { poolMuse, respostaMuse } from '@/app/lib/muse-server';

export async function POST(request) {
  if (!request.headers.get('content-type')?.startsWith('application/x-www-form-urlencoded'))
    return respostaMuse({ error: 'invalid_request' }, 400);
  const params = new URLSearchParams(await request.text());
  const token = await trocar(poolMuse, Object.fromEntries(params));
  return token ? respostaMuse(token) : respostaMuse({ error: 'invalid_grant' }, 400);
}
