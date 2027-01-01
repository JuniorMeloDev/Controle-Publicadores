import { processarDiscursoMuse } from '@/app/lib/muse-discursos';

export function POST(request) {
  return processarDiscursoMuse(request, false);
}
