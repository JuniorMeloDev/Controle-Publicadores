import { origem } from '@/app/lib/muse-oauth';

export function GET() {
  const issuer = origem();
  return Response.json({ issuer, authorization_endpoint: issuer + '/api/mcp/oauth/authorize',
    token_endpoint: issuer + '/api/mcp/oauth/token', registration_endpoint: issuer + '/api/mcp/oauth/register',
    scopes_supported: ['muse.read'], response_types_supported: ['code'], grant_types_supported: ['authorization_code'],
    code_challenge_methods_supported: ['S256'], token_endpoint_auth_methods_supported: ['none'] });
}
