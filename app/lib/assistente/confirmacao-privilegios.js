import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { addCalendarDays, calendarWeekStart, isCalendarDate } from '../meeting-calendar.js';

const audience = 'assistente:confirmar-privilegios';
const assinaturaDaPrevia = previa => createHash('sha256').update(JSON.stringify(previa)).digest('hex');

export function criarComprovantePrevia(previa, publicadorId) {
  return jwt.sign({ semana: previa.inicio, fim: previa.fim, assinatura: assinaturaDaPrevia(previa) }, process.env.JWT_SECRET, {
    algorithm: 'HS256', subject: String(publicadorId), audience, expiresIn: '15m',
  });
}

export function verificarComprovantePrevia(comprovante, publicadorId) {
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

export function correspondePrevia(previa, comprovante) {
  return Boolean(previa && assinaturaDaPrevia(previa) === comprovante.assinatura);
}

export function aplicarAlteracoesDaPrevia(previa, edicao, alteracoes) {
  const chaveDaVaga = vaga => `${vaga.reuniaoId}:${vaga.tipoId}`;
  const sugestoes = previa.vagas.filter(vaga => vaga.situacao === 'Sugestão');
  if (!alteracoes.length) {
    const inelegivel = sugestoes.find(vaga => !edicao?.elegiveis?.[vaga.tipoId]?.includes(vaga.publicadorId));
    if (inelegivel) return { erro: 'Uma sugestão não atende mais às regras. Peça uma nova prévia.' };
    return { vagas: sugestoes };
  }
  if (!edicao || alteracoes.length > sugestoes.length) return { erro: 'As alterações da prévia são inválidas.' };

  const editaveis = new Map(sugestoes.map(vaga => [chaveDaVaga(vaga), vaga]));
  const editadas = new Map();
  const idValido = id => Number.isSafeInteger(id) && id > 0;
  for (const alteracao of alteracoes) {
    if (!idValido(alteracao?.reuniaoId) || !idValido(alteracao.tipoId) ||
      (alteracao.publicadorId !== null && !idValido(alteracao.publicadorId))) {
      return { erro: 'As alterações da prévia são inválidas.' };
    }
    const chave = chaveDaVaga(alteracao);
    const vaga = editaveis.get(chave);
    if (!vaga || editadas.has(chave)) return { erro: 'Só é possível editar as sugestões desta prévia.' };
    if (alteracao.publicadorId !== null && !edicao.elegiveis[vaga.tipoId]?.includes(alteracao.publicadorId)) {
      return { erro: `O publicador escolhido está indisponível para ${vaga.privilegio} nesta prévia.` };
    }
    editadas.set(chave, alteracao.publicadorId);
  }

  const ocupados = new Map(Object.entries(edicao.ocupados).map(([semana, ids]) => [semana, new Set(ids.map(String))]));
  const semanasMecanicas = edicao.semanasMecanicas && new Map(Object.entries(edicao.semanasMecanicas)
    .map(([semana, ids]) => [semana, new Set(ids.map(String))]));
  const vagas = [];
  for (const vaga of sugestoes) {
    const chave = chaveDaVaga(vaga);
    const publicadorId = editadas.has(chave) ? editadas.get(chave) : vaga.publicadorId;
    if (publicadorId === null) continue;
    if (!edicao.elegiveis[vaga.tipoId]?.includes(publicadorId)) {
      return { erro: 'Uma sugestão não atende mais às regras. Peça uma nova prévia.' };
    }
    const semana = calendarWeekStart(vaga.data);
    const usados = ocupados.get(semana);
    if (usados.has(String(publicadorId))) {
      return { erro: 'Um publicador ficou com mais de uma designação na mesma semana. Revise as trocas antes de confirmar.' };
    }
    if (semanasMecanicas) {
      const id = String(publicadorId);
      if ([-7, 7].some(dias => semanasMecanicas.get(addCalendarDays(semana, dias))?.has(id))) {
        return { erro: 'Um publicador ficou com privilégios em semanas consecutivas. Revise as trocas antes de confirmar.' };
      }
      if (!semanasMecanicas.has(semana)) semanasMecanicas.set(semana, new Set());
      semanasMecanicas.get(semana).add(id);
    }
    usados.add(String(publicadorId));
    vagas.push({ ...vaga, publicadorId });
  }
  return vagas.length ? { vagas } : { erro: 'Selecione pelo menos uma designação para confirmar.' };
}
