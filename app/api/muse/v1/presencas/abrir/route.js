import { processarPresencasMuse } from '@/app/lib/muse-presencas';

export async function POST(request) {
  return processarPresencasMuse(request, false, true);
}
