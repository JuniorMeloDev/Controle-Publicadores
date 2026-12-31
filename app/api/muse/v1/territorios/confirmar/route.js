import { after } from 'next/server';
import { processarTerritorioMuse } from '@/app/lib/muse-territorios';
import { poolMuse } from '@/app/lib/muse-server';
import { todayInBrazil } from '@/app/lib/alerts';
import { deliverBellPushes } from '@/app/lib/bell-push';

export async function POST(request) {
  return processarTerritorioMuse(request, true, ids => after(async () => {
    await deliverBellPushes(poolMuse, { today: todayInBrazil(), fieldOnly: ids });
  }));
}
