import { atenderSetores } from '@/app/lib/muse-setores-route';
import { administrarSetores } from '@/app/lib/muse-setores';

function atender(request) {
  return atenderSetores(request, administrarSetores);
}

export { atender as GET, atender as POST };
