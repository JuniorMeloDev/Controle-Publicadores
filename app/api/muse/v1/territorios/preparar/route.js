import { processarTerritorioMuse } from '@/app/lib/muse-territorios';

export async function POST(request) {
  return processarTerritorioMuse(request, false);
}
