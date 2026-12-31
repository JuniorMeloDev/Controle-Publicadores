import { processarCampoMuse } from '@/app/lib/muse-saidas';

export async function POST(request) {
  return processarCampoMuse(request, false);
}
