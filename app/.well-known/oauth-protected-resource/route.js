import { origem, recurso } from '@/app/lib/muse-oauth';

export function GET() {
  return Response.json({ resource: recurso(), authorization_servers: [origem()], scopes_supported: ['muse.read'],
    bearer_methods_supported: ['header'] });
}
