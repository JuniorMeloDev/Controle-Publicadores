import { formatDateBR } from './date-format.js';
import { getCalendarContext, withCalendarState } from './meeting-calendar-service.js';

export async function consultarPresencasMuse(db, { data, tipo }) {
  const [reunioes, calendario] = await Promise.all([
    db.query(`SELECT id, data, tipo, cancelada, motivo_cancelamento FROM reunioes_registro
      WHERE data = $1::date AND ($2::text IS NULL OR tipo = $2) ORDER BY id`, [data, tipo]),
    getCalendarContext(db),
  ]);
  const dia = formatDateBR(data);
  const ativas = reunioes.rows.map(r => withCalendarState(r, calendario)).filter(r => !r.cancelado);
  if (!ativas.length) return { texto: 'Nenhuma reunião ativa encontrada em ' + dia + (tipo ? ' (' + tipo + ')' : '') + '.' };

  const { rows } = await db.query(`SELECT a.reuniao_id, p.nome_completo, a.modalidade
    FROM assistencia_detalhe a JOIN publicadores p ON p.id = a.publicador_id
    WHERE a.reuniao_id = ANY($1::int[]) AND a.modalidade IN ('Presencial', 'Zoom')
    ORDER BY p.nome_completo, p.id`, [ativas.map(r => r.id)]);
  const blocos = ativas.map(reuniao => {
    const cabecalho = '*' + dia + ' · ' + reuniao.tipo + '*';
    const presentes = rows.filter(item => item.reuniao_id === reuniao.id);
    if (!presentes.length) return cabecalho + '\n\nSem presenças individuais registradas.';
    const modalidades = ['Presencial', 'Zoom'].map(modalidade => {
      const nomes = presentes.filter(item => item.modalidade === modalidade)
        .map(item => '• ' + item.nome_completo.replace(/[\r\n*_~`]/g, ' ').trim());
      return '*' + modalidade + ' (' + nomes.length + ')*' + (nomes.length ? '\n' + nomes.join('\n') : '');
    });
    return [cabecalho, ...modalidades].join('\n\n');
  });
  return { texto: blocos.join('\n\n') };
}
