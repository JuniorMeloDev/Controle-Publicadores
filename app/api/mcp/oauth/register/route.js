import { clientePara } from '@/app/lib/muse-oauth';
import { lerPedidoMuse, respostaMuse } from '@/app/lib/muse-server';

export async function POST(request) {
  const dados = await lerPedidoMuse(request, 16384);
  const urls = dados?.redirect_uris;
  const client_id = Array.isArray(urls) && urls.length === 1 && clientePara(urls[0]);
  if (!client_id) {
    const retornos = Array.isArray(urls) ? urls : [];
    console.warn('muse.oauth.register', {
      motivo: !dados ? 'corpo_invalido' : retornos.length !== 1 ? 'quantidade_de_retornos' : 'retorno_recusado',
      quantidade: retornos.length,
      origens: retornos.slice(0, 5).map(valor => {
        if (typeof valor !== 'string' || !URL.canParse(valor)) return 'invalida';
        const url = new URL(valor);
        return url.protocol === 'https:' ? url.origin.slice(0, 180) : 'sem_https';
      }),
    });
    return respostaMuse({ error: 'invalid_redirect_uri', error_description: 'Use one authorized HTTPS callback.' }, 400);
  }
  console.info('muse.oauth.register', { resultado: 'aceito' });
  return respostaMuse({ client_id, redirect_uris: urls, token_endpoint_auth_method: 'none',
    grant_types: ['authorization_code'], response_types: ['code'], scope: 'muse.read' }, 201);
}
