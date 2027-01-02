import { clientePara } from '@/app/lib/muse-oauth';
import { lerPedidoMuse, respostaMuse } from '@/app/lib/muse-server';

export async function POST(request) {
  const dados = await lerPedidoMuse(request, 16384);
  const urls = dados?.redirect_uris;
  const client_id = Array.isArray(urls) && urls.length === 1 && clientePara(urls[0]);
  if (!client_id) return respostaMuse({ error: 'invalid_redirect_uri', error_description: 'Use one authorized HTTPS callback.' }, 400);
  return respostaMuse({ client_id, redirect_uris: urls, token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code'], response_types: ['code'], scope: 'muse.read' }, 201);
}
