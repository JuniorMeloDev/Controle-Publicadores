import { auditarMuse, poolMuse, respostaMuse } from '@/app/lib/muse-server';
import { verificarLinkPdf } from '@/app/lib/muse-link-pdf';
import { dadosPdfMuse, gerarPdfMuse } from '@/app/lib/muse-pdf';

const indisponivel = () => respostaMuse({ erro: 'Link inválido, expirado ou revogado. Peça um novo PDF ao Muse.' }, 403);

export async function GET(request) {
  const link = verificarLinkPdf(new URL(request.url).searchParams.get('t'));
  if (!link) return indisponivel();
  let db;
  try {
    db = await poolMuse.connect();
    const autorizado = async () => {
      const { rows } = await db.query(`SELECT p.chave_hash FROM muse_piloto p JOIN acessos_app a USING(publicador_id)
        WHERE a.super_admin IS TRUE AND 'pdf_designacoes'=ANY(p.escopos) AND p.expira_em > clock_timestamp()`);
      return link.vigente(rows[0]?.chave_hash);
    };
    if (!await autorizado()) return indisponivel();
    const { area, inicio, fim } = link.plano;
    const itens = await dadosPdfMuse(db, link.plano);
    if (!itens.length) return respostaMuse({ erro: 'Nenhuma escala disponível no período.' }, 404);
    const bytes = gerarPdfMuse(area, itens);
    if (!await autorizado()) return indisponivel();
    await auditarMuse(db, 'download_pdf', 200);
    return new Response(bytes, { headers: {
      'Content-Type': 'application/pdf', 'Content-Disposition': 'attachment; filename="' + area + '-' + inicio + '-' + fim + '.pdf"',
      'Cache-Control': 'private, no-store', 'Referrer-Policy': 'no-referrer', 'X-Robots-Tag': 'noindex, nofollow',
      'X-Content-Type-Options': 'nosniff',
    } });
  } catch {
    if (db) await auditarMuse(db, 'download_pdf', 503).catch(() => {});
    return respostaMuse({ erro: 'Não foi possível gerar o PDF.' }, 503);
  } finally { db?.release(); }
}
