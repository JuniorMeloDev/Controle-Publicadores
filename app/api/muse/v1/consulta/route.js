import { todayInBrazil } from '@/app/lib/alerts';
import { executarConsultaAssistente } from '@/app/lib/assistente/consultas';
import { escoposValidos, planoMuse } from '@/app/lib/muse';
import { auditarMuse, hashMuse, lerPedidoMuse, poolMuse, respostaMuse } from '@/app/lib/muse-server';

const invalida = () => respostaMuse({ erro: 'Chave ausente, inválida ou expirada.' }, 401);

export async function POST(request) {
  const auth = request.headers.get('authorization') || '';
  if (!/^Bearer muse_[0-9a-f]{64}$/.test(auth)) return invalida();
  const hash = hashMuse(auth.slice(7));
  const dados = await lerPedidoMuse(request);
  let db, evento;
  try {
    db = await poolMuse.connect();
    const { rows: [piloto] } = await db.query(
      `UPDATE muse_piloto p SET minuto = date_trunc('minute', now()),
        consultas = CASE WHEN minuto = date_trunc('minute', now()) THEN consultas + 1 ELSE 1 END
       FROM acessos_app a WHERE a.publicador_id = p.publicador_id AND a.super_admin IS TRUE
       AND p.chave_hash = $1 AND p.expira_em > now() RETURNING p.escopos, p.consultas`, [hash]);
    if (!piloto) return invalida();
    if (piloto.consultas > 30) {
      if (piloto.consultas === 31) await auditarMuse(db, 'limite', 429);
      return respostaMuse({ erro: 'Limite de consultas atingido. Aguarde o próximo minuto.' }, 429);
    }
    evento = escoposValidos([dados?.operacao]) ? dados.operacao : 'invalida';
    const hoje = todayInBrazil();
    const plano = planoMuse(dados, hoje);
    if (plano.erro) {
      await auditarMuse(db, evento, 400);
      return respostaMuse(plano, 400);
    }
    if (!piloto.escopos.includes(evento)) {
      await auditarMuse(db, evento, 403);
      return respostaMuse({ erro: 'Consulta não autorizada nesta chave.' }, 403);
    }
    const agenda = evento === 'designacoes' || evento === 'confirmacoes';
    const permissoes = {
      pages: { assistente: true, designacoes: agenda, relatorios: !agenda },
      actions: { designacoes_confirmacoes: evento === 'confirmacoes', s21_visualizar: evento === 'horas' },
    };
    await db.query('BEGIN READ ONLY');
    await db.query("SET LOCAL statement_timeout = '8s'");
    const resultado = await executarConsultaAssistente(db, permissoes, plano, hoje);
    await db.query('COMMIT');
    const vigente = await db.query(`SELECT 1 FROM muse_piloto JOIN acessos_app USING (publicador_id)
      WHERE super_admin IS TRUE AND chave_hash = $1 AND expira_em > now()`, [hash]);
    if (!vigente.rows.length) {
      await auditarMuse(db, evento, 401);
      return invalida();
    }
    const texto = resultado.texto.replace(/\[.*?\]\(\/admin\/[^)]*\)/g, '').trim();
    await auditarMuse(db, evento, 200);
    return respostaMuse({ operacao: evento, texto });
  } catch {
    await db?.query('ROLLBACK').catch(() => {});
    if (evento) await auditarMuse(db, evento, 503).catch(() => {});
    return respostaMuse({ erro: 'Consulta temporariamente indisponível.' }, 503);
  } finally { db?.release(); }
}
