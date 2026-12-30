import { processarTrocaMuse } from '@/app/lib/muse-substituicoes';

export async function POST(request) {
  return processarTrocaMuse(request, false, true);
}
