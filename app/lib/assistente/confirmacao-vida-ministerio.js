import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { addCalendarDays, calendarWeekStart, isCalendarDate } from '../meeting-calendar.js';

const audience = 'assistente:confirmar-vida-ministerio';
const assinaturaDaPrevia = previa => createHash('sha256').update(JSON.stringify(previa)).digest('hex');

export function criarComprovanteVidaMinisterio(previa, publicadorId) {
  return jwt.sign({ semana: previa.inicio, fim: previa.fim, assinatura: assinaturaDaPrevia(previa) }, process.env.JWT_SECRET, {
    algorithm: 'HS256', subject: String(publicadorId), audience, expiresIn: '15m',
  });
}

export function verificarComprovanteVidaMinisterio(comprovante, publicadorId) {
  if (typeof comprovante !== 'string' || comprovante.length > 1024) return null;
  try {
    const dados = jwt.verify(comprovante, process.env.JWT_SECRET, {
      algorithms: ['HS256'], audience, subject: String(publicadorId),
    });
    return isCalendarDate(dados.semana) && (dados.fim === undefined || isCalendarDate(dados.fim))
      && /^[0-9a-f]{64}$/.test(dados.assinatura) ? dados : null;
  } catch {
    return null;
  }
}

export function correspondePreviaVidaMinisterio(previa, comprovante) {
  return Boolean(previa && assinaturaDaPrevia(previa) === comprovante.assinatura);
}

export function aplicarAlteracoesVidaMinisterio(previa, edicao, alteracoes) {
  const chaveDaVaga = vaga => `${vaga.reuniaoId}:${vaga.slot}`;
  const sugestoes = previa.vagas.filter(vaga => vaga.situacao === 'Sugestão');
  if (!alteracoes.length) {
    const vagas = sugestoes.filter(vaga => vaga.publicadorId !== null);
    const inelegivel = vagas.find(vaga => !edicao?.elegiveis?.[chaveDaVaga(vaga)]?.includes(vaga.publicadorId));
    if (inelegivel) return { erro: `O publicador escolhido está indisponível para ${inelegivel.parte} nesta prévia.` };
    return { vagas };
  }
  if (!edicao || alteracoes.length > sugestoes.length) return { erro: 'As alterações da prévia são inválidas.' };

  const editaveis = new Map(sugestoes.map(vaga => [chaveDaVaga(vaga), vaga]));
  const editadas = new Map();
  const idValido = id => Number.isSafeInteger(id) && id > 0;
  for (const alteracao of alteracoes) {
    if (!idValido(alteracao?.reuniaoId) || typeof alteracao.slot !== 'string' || !alteracao.slot ||
      (alteracao.publicadorId !== null && !idValido(alteracao.publicadorId))) {
      return { erro: 'As alterações da prévia são inválidas.' };
    }
    const chave = chaveDaVaga(alteracao);
    const vaga = editaveis.get(chave);
    if (!vaga || editadas.has(chave)) return { erro: 'Só é possível editar as sugestões desta prévia.' };
    if (alteracao.publicadorId !== null && !edicao.elegiveis[chave]?.includes(alteracao.publicadorId)) {
      return { erro: `O publicador escolhido está indisponível para ${vaga.parte} nesta prévia.` };
    }
    editadas.set(chave, alteracao.publicadorId);
  }

  const ocupados = new Map(Object.entries(edicao.ocupados).map(([semana, ids]) => [semana, new Set(ids.map(String))]));
  const semanasVidaMinisterio = edicao.semanasVidaMinisterio && new Map(Object.entries(edicao.semanasVidaMinisterio)
    .map(([semana, ids]) => [semana, new Set(ids.map(String))]));
  const vagas = [];
  for (const vaga of sugestoes) {
    const chave = chaveDaVaga(vaga);
    const publicadorId = editadas.has(chave) ? editadas.get(chave) : vaga.publicadorId;
    if (publicadorId === null) continue;
    if (!edicao.elegiveis[chave]?.includes(publicadorId)) {
      return { erro: `O publicador escolhido está indisponível para ${vaga.parte} nesta prévia.` };
    }
    const semana = calendarWeekStart(vaga.data);
    const usados = ocupados.get(semana) || new Set();
    if (usados.has(String(publicadorId))) {
      return { erro: 'Um publicador ficou com mais de uma designação na mesma semana. Revise as trocas antes de confirmar.' };
    }
    if (semanasVidaMinisterio) {
      const id = String(publicadorId);
      if ([-7, 7].some(dias => semanasVidaMinisterio.get(addCalendarDays(semana, dias))?.has(id))) {
        return { erro: 'Um publicador ficou com partes em semanas consecutivas. Revise as trocas antes de confirmar.' };
      }
      if (!semanasVidaMinisterio.has(semana)) semanasVidaMinisterio.set(semana, new Set());
      semanasVidaMinisterio.get(semana).add(id);
    }
    usados.add(String(publicadorId));
    ocupados.set(semana, usados);
    vagas.push({ ...vaga, publicadorId });
  }
  return vagas.length ? { vagas } : { erro: 'Selecione pelo menos uma designação para confirmar.' };
}
