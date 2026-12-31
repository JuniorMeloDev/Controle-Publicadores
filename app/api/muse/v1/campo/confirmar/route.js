import { after } from 'next/server';
import { poolMuse } from '@/app/lib/muse-server';
import { todayInBrazil } from '@/app/lib/alerts';
import { deliverBellPushes } from '@/app/lib/bell-push';
import { processarCampoMuse } from '@/app/lib/muse-saidas';

export async function POST(request) {
  return processarCampoMuse(request, true, ids => after(() => deliverBellPushes(poolMuse, { today: todayInBrazil(), leaderOutings: ids })));
}
