import { responsavelDasRegrasDoAssistente } from '@/app/lib/assistente/regras';
import { criarLinkPdf } from '@/app/lib/muse-link-pdf';
import { dadosPdfMuse } from '@/app/lib/muse-pdf';
import { sugerirParaAvisoMuse } from '@/app/lib/muse-substituicoes';
import { todayInBrazil } from '@/app/lib/alerts';
import { getRefusalUpdates } from '@/app/lib/assignment-refusals';
import { executarConsultaAssistente } from '@/app/lib/assistente/consultas';
import { escoposValidos, planoMuse } from '@/app/lib/muse';
import { acessoMuse, autenticarMuse, auditarMuse, hashMuse, lerPedidoMuse, poolMuse, respostaMuse } from '@/app/lib/muse-server';

const invalida = () => respostaMuse({ erro: 'Chave ausente, inválida ou expirada.' }, 401);

export async function POST(request) {
  const auth = request.headers.get('authorization') || '';
  if (!/^Bearer muse_[0-9a-f]{64}$/.test(auth)) return invalida();
  const hash = hashMuse(auth.slice(7));
  const dados = await lerPedidoMuse(request);
  let db, evento;
  try {
    db = await poolMuse.connect();
    const piloto = await autenticarMuse(db, hash);
    if (!piloto) return invalida();
    if (piloto.consultas > 30) {
      if (piloto.consultas === 31) await auditarMuse(db, 'limite', 429);
      return respostaMuse({ erro: 'Limite de consultas atingido. Aguarde o próximo minuto.' }, 429);
    }
    const identificar = dados?.operacao === 'acesso' && Object.keys(dados).length === 1;
    evento = identificar ? 'acesso' : escoposValidos([dados?.operacao]) ? dados.operacao : 'invalida';
    const acesso = await acessoMuse(db, piloto);
    if (identificar) {
      await auditarMuse(db, evento, 200);
      return respostaMuse({ operacao: evento, acesso });
    }
    const hoje = todayInBrazil();
    const plano = planoMuse(dados, hoje);
    if (plano.erro) {
      await auditarMuse(db, evento, 400);
      return respostaMuse(plano, 400);
    }
    if (!acesso.consultas.includes(evento)) {
      await auditarMuse(db, evento, 403);
      return respostaMuse({ erro: 'Consulta não autorizada para esta conta e chave.', acesso }, 403);
    }
    const agenda = evento === 'designacoes' || evento === 'confirmacoes';
    const simular = evento === 'sugerir_vida_ministerio';
    const permissoes = {
      pages: { assistente: true, designacoes: agenda || simular, relatorios: !agenda && !simular },
      actions: { designacoes_confirmacoes: evento === 'confirmacoes', s21_visualizar: evento === 'horas' },
    };
    await db.query('BEGIN READ ONLY');
    await db.query("SET LOCAL statement_timeout = '8s'");
    const opcoes = agenda ? { paginaAgenda: dados.pagina ?? 1 } : {};
    if (simular) {
      opcoes.somenteLeitura = true;
      opcoes.responsavelId = await responsavelDasRegrasDoAssistente(db);
    }
    const sininho = evento === 'avisos_recusas';
    const sugerir = acesso.areasSugestao?.length
      ? (item, area) => acesso.areasSugestao.includes(area) ? sugerirParaAvisoMuse(db, piloto.publicador_id, item, hoje) : null
      : undefined;
    const pdf = evento === 'pdf_designacoes';
    const resultado = pdf ? await dadosPdfMuse(db, plano) : sininho
      ? await getRefusalUpdates(db, piloto.publicador_id, hoje, plano.apos, sugerir)
      : await executarConsultaAssistente(db, permissoes, plano, hoje, opcoes);
    await db.query('COMMIT');
    const vigente = await db.query(`SELECT escopos, publicador_id, super_admin FROM muse_piloto JOIN acessos_app USING (publicador_id)
      WHERE super_admin IS TRUE AND chave_hash = $1 AND expira_em > now() AND publicador_id = $2`, [hash, piloto.publicador_id]);
    if (!vigente.rows.length) {
      await auditarMuse(db, evento, 401);
      return invalida();
    }
    const atual = await acessoMuse(db, vigente.rows[0]);
    if (!atual.consultas.includes(evento) || (sininho &&
        resultado.avisos.some(aviso => !atual.areasRecusas.includes(aviso.area) ||
          (aviso.substituicao && !atual.areasSugestao?.includes(aviso.area))))) {
      await auditarMuse(db, evento, 403);
      return respostaMuse({ erro: 'Permissão removida durante a consulta.' }, 403);
    }
    if (pdf) {
      if (!resultado.length) {
        await auditarMuse(db, evento, 404);
        return respostaMuse({ erro: 'Nenhuma escala salva para esta área no período. Qual outro período deseja consultar?' }, 404);
      }
      const arquivo = criarLinkPdf(plano, hash, resultado);
      await auditarMuse(db, evento, 200);
      return respostaMuse({ operacao: evento, acesso: atual, ...arquivo });
    }
    if (sininho) {
      await auditarMuse(db, evento, 200);
      return respostaMuse({ operacao: evento, acesso: atual, cursor: resultado.cursor, temMais: resultado.temMais, avisos: resultado.avisos });
    }
    const instrucao = evento === 'designacoes'
      ? '\n\nEsta agenda só inclui designações preenchidas. Pode haver programação importada sem nomes. ' +
        (atual.consultas.includes('sugerir_vida_ministerio')
          ? 'Para sugerir a escala de Vida e Ministério, consulte sugerir_vida_ministerio antes de pedir a apostila.'
          : 'A chave não permite gerar a prévia de Vida e Ministério.')
      : '';
    const texto = resultado.texto.replace(/\[.*?\]\(\/admin\/[^)]*\)/g, '').trim() +
      instrucao + (agenda ? '\n\n' + (atual.regraSubstituicao || 'A escala não valida substitutos. Não use estes registros para recomendar nomes.') : '');
    await auditarMuse(db, evento, 200);
    if (simular) return respostaMuse({ operacao: evento, acesso: atual, datas: resultado.datas ?? [],
      texto: texto + '\n\nNada foi gravado. Preserve as partes já atribuídas e deixe as vagas sem candidato para revisão. Os comentários iniciais, finais e o cântico do meio acompanham a presidência.' });
    return respostaMuse({ operacao: evento, acesso: atual, texto, paginacao: resultado.paginacao });
  } catch {
    await db?.query('ROLLBACK').catch(() => {});
    if (evento) await auditarMuse(db, evento, 503).catch(() => {});
    return respostaMuse({ erro: 'Consulta temporariamente indisponível.' }, 503);
  } finally { db?.release(); }
}
