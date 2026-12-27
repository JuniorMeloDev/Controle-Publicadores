import { getPartTitles, normalizePartTitle } from './life-ministry-parts.js';
import { ehJoiasEspirituais, grupoDoSlotVidaMinisterio, nomeDoTipoDeCadastro, publicadorTemTipoDeCadastro, slotDeAjudanteVidaMinisterio } from './assistente/regras-vida-ministerio.js';

const anciao = pessoa => pessoa.privilegios?.includes('anciao') === true;
const servo = pessoa => pessoa.privilegios?.includes('servo_ministerial') === true;
const irmao = pessoa => pessoa.sexo === 'Masculino';
const nomeDosCargos = { anciao: 'anciãos', servo_ministerial: 'servos ministeriais' };
const regrasPorFuncao = {
  anciaos: { descricao: 'Somente anciãos', aceita: anciao },
  tesouros: { descricao: 'Anciãos ou servos ministeriais', aceita: pessoa => anciao(pessoa) || servo(pessoa) },
  oracao: { descricao: 'Irmãos', aceita: irmao },
  leitura: { descricao: 'Irmãos que não são anciãos nem servos ministeriais', aceita: pessoa => irmao(pessoa) && !anciao(pessoa) && !servo(pessoa) },
  estudo_leitor: { descricao: 'Qualquer publicador ativo', aceita: () => true },
  irmaosSemAnciaos: { descricao: 'Irmãos que não são anciãos', aceita: pessoa => irmao(pessoa) && !anciao(pessoa) },
  irmas: { descricao: 'Irmãs', aceita: pessoa => pessoa.sexo === 'Feminino' },
};

function regraDaParte(grupo, slot) {
  if (['presidente', 'vida', 'estudo_dirigente'].includes(grupo)) return regrasPorFuncao.anciaos;
  if (grupo === 'ministerio') {
    if (/^ministerio_\d+_[12]$/.test(slot)) return regrasPorFuncao.irmas;
    if (/^ministerio_\d+$/.test(slot)) return regrasPorFuncao.irmaosSemAnciaos;
    return null;
  }
  return grupo ? regrasPorFuncao[grupo] : null;
}

function cargosDaParte(regras, grupo, partTitle) {
  if (grupo === 'estudo_leitor' || grupo === 'oracao') return undefined;
  const cargos = regras?.cargos;
  if (grupo === 'tesouros' && ehJoiasEspirituais(partTitle)) {
    return cargos?.joias || cargos?.tesouros;
  }
  return cargos?.[grupo];
}

export function requisitoParaParteVidaMinisterio(slot, partTitle, regras) {
  const grupo = grupoDoSlotVidaMinisterio(slot, partTitle);
  const lista = regras?.listas?.[grupo];
  if (lista?.filtros) return 'Conforme as listas cadastradas';
  if (lista?.tiposDoCadastro?.length) {
    const tipos = lista.tiposDoCadastro.map(nomeDoTipoDeCadastro).filter(Boolean).join(' ou ');
    return `Somente ${tipos}${lista.ids.length ? ' ou publicadores da lista cadastrada' : ''}`;
  }
  if (grupo === 'estudo_leitor' && regras?.listas?.estudo_leitor) return 'Somente publicadores da lista cadastrada';
  if (grupo === 'oracao' && regras?.listas?.oracao) return 'Somente irmãos da lista cadastrada';
  const cargos = cargosDaParte(regras, grupo, partTitle);
  if (!cargos) return regraDaParte(grupo, slot)?.descricao;
  const requisito = `Somente ${cargos.permitidos.map(cargo => nomeDosCargos[cargo]).join(' ou ')}`;
  return cargos.preferido ? `${requisito} · preferência por ${nomeDosCargos[cargos.preferido]}` : requisito;
}

export function isEligibleForLifeMinistrySlot(publisher, slot, partTitle, regras) {
  const grupo = grupoDoSlotVidaMinisterio(slot, partTitle);
  const cargos = cargosDaParte(regras, grupo, partTitle);
  const aceita = regraDaParte(grupo, slot)?.aceita(publisher);
  if (['inativos', 'removidos'].includes(normalizePartTitle(publisher.nome_grupo)) || !aceita) return false;
  if (cargos && !cargos.permitidos.some(cargo => publisher.privilegios?.includes(cargo))) return false;
  if (!regras) return true;
  const id = String(publisher.id);
  const bloqueios = regras.bloqueios?.[id];
  const exclusivos = regras.exclusivos?.[id];
  const lista = grupo && regras.listas?.[grupo];
  if (bloqueios?.includes('*') || (grupo && bloqueios?.includes(grupo))) return false;
  if (exclusivos && !exclusivos.includes(grupo) &&
    !(exclusivos.includes('ministerio_ajudante') && slotDeAjudanteVidaMinisterio(slot))) return false;
  if (lista && !(lista.filtros || [lista]).every(filtro => filtro.ids.includes(id) ||
    filtro.tiposDoCadastro?.some(tipo => publicadorTemTipoDeCadastro(publisher, tipo)))) return false;
  return true;
}

function lastAssignmentLookup(history) {
  const lastAssigned = new Map();
  for (const { publicador_id: id, nome_completo: nome, data_reuniao: data } of history) {
    const time = new Date(data).getTime();
    const chave = id == null ? nome : 'id:' + id;
    if (chave && Number.isFinite(time) && time > (lastAssigned.get(chave) || 0)) lastAssigned.set(chave, time);
  }
  return pessoa => Math.max(lastAssigned.get('id:' + pessoa.id) || 0, lastAssigned.get(pessoa.nome_completo) || 0);
}

function sequentialOrder(regras, slot, partTitle, history) {
  const grupo = grupoDoSlotVidaMinisterio(slot, partTitle);
  const lista = grupo && regras?.listas?.[grupo];
  if (!lista?.sequencial) return [];
  let ultimo;
  let ultimaData = -1;
  for (const registro of history) {
    if (registro.origem && registro.origem !== 'vida_ministerio') continue;
    const time = new Date(registro.data_reuniao).getTime();
    const id = String(registro.publicador_id || '');
    if (Number.isFinite(time) && time >= ultimaData && lista.ids.includes(id)) {
      ultimo = id;
      ultimaData = time;
    }
  }
  const proximo = lista.ids.indexOf(ultimo) + 1;
  return [...lista.ids.slice(proximo), ...lista.ids.slice(0, proximo)];
}

export function rankLifeMinistryCandidates({
  slot,
  partTitle,
  publishers,
  history = [],
  existing = {},
  regras = null,
  adjacentUsed = null,
}) {
  const used = new Set(Object.values(existing).filter(Boolean));
  const lastAssigned = lastAssignmentLookup(history);
  const ordem = sequentialOrder(regras, slot, partTitle, history);
  const preferido = cargosDaParte(regras, grupoDoSlotVidaMinisterio(slot, partTitle), partTitle)?.preferido;
  const candidates = publishers.filter(p =>
    isEligibleForLifeMinistrySlot(p, slot, partTitle, regras) &&
    !used.has(p.nome_completo) &&
    (!regras?.intervalo || !adjacentUsed?.has(String(p.id)))
  );
  candidates.sort((a, b) =>
    (preferido ? Number(b.privilegios?.includes(preferido) === true) - Number(a.privilegios?.includes(preferido) === true) : 0) ||
    ordem.indexOf(String(a.id)) - ordem.indexOf(String(b.id)) ||
    lastAssigned(a) - lastAssigned(b) ||
    a.nome_completo.localeCompare(b.nome_completo, 'pt-BR') || Number(a.id) - Number(b.id)
  );
  return candidates.map(p => ({
    id: p.id,
    nome: p.nome_chamado?.trim() || p.nome_completo,
    nome_completo: p.nome_completo,
    ultima_designacao: lastAssigned(p)
      ? new Date(lastAssigned(p)).toISOString().slice(0, 10)
      : null,
  }));
}

export function suggestLifeMinistryAssignments({
  schedule,
  publishers,
  history = [],
  existing = {},
  random = Math.random,
  regras = null,
  adjacentUsed = null,
  priorizarPartesRestritas = false,
  aoSugerir,
}) {
  const assignments = { ...existing };
  const used = new Set(Object.values(existing).filter(Boolean));
  const lastAssigned = lastAssignmentLookup(history);
  const titulos = getPartTitles(schedule);
  const eligible = publishers.filter(p => !['inativos', 'removidos'].includes(normalizePartTitle(p.nome_grupo)));
  const threshold = Date.now() - 14 * 24 * 60 * 60 * 1000;

  function fill(slot) {
    if (assignments[slot]) return;
    const partTitle = titulos[slot];
    const ordem = sequentialOrder(regras, slot, partTitle, history);
    let available = eligible.filter(p =>
      isEligibleForLifeMinistrySlot(p, slot, partTitle, regras) &&
      !used.has(p.nome_completo) &&
      (!regras?.intervalo || !adjacentUsed?.has(String(p.id)))
    );
    const preferido = cargosDaParte(regras, grupoDoSlotVidaMinisterio(slot, partTitle), partTitle)?.preferido;
    const quantidadeElegivel = available.length;
    if (preferido) {
      const prioritarios = available.filter(pessoa => pessoa.privilegios?.includes(preferido));
      if (prioritarios.length) available = prioritarios;
    }
    available.sort((a, b) =>
      ordem.indexOf(String(a.id)) - ordem.indexOf(String(b.id)) ||
      lastAssigned(a) - lastAssigned(b)
    );
    let escolhido;
    if (ordem.length) {
      escolhido = available[0];
    } else {
      // The editor varies the choice among the three least recently assigned candidates.
      const lessRecent = available.filter(p => lastAssigned(p) < threshold);
      const pool = lessRecent.length ? lessRecent : available;
      escolhido = pool[Math.floor(random() * Math.min(3, pool.length))];
    }
    const chosen = escolhido?.nome_completo || '';
    assignments[slot] = chosen;
    if (chosen && aoSugerir) {
      aoSugerir(slot, {
        publicadorId: escolhido.id,
        quantidadeElegivel,
        preferenciaAplicada: available.length < quantidadeElegivel,
        sequencial: ordem.length > 0,
        alternativas: available.filter(p => p.nome_completo !== chosen).map(p => p.id),
      });
    }
    if (chosen) used.add(chosen);
  }

  fill('presidente');
  if (assignments.presidente) {
    for (const slot of ['comentarios_iniciais', 'comentarios_finais', 'cantico_meio']) {
      assignments[slot] ||= assignments.presidente;
    }
  } else delete assignments.presidente;

  function preencherOracoes() {
    fill('oracao_inicial');
    fill('oracao_final');
  }
  if (priorizarPartesRestritas) {
    schedule.living?.forEach((part, index) => {
      const estudo = normalizePartTitle(part.title).includes('estudo biblico');
      fill(estudo ? `vida_${index}_1` : `vida_${index}`);
    });
    if (regras?.listas?.estudo_leitor) {
      schedule.living?.forEach((part, index) => {
        if (normalizePartTitle(part.title).includes('estudo biblico')) fill(`vida_${index}_2`);
      });
    }
    schedule.treasures?.forEach((_, index) => {
      const slot = `tesouro_${index}`;
      if (cargosDaParte(regras, grupoDoSlotVidaMinisterio(slot, titulos[slot]), titulos[slot])?.preferido) fill(slot);
    });
  } else preencherOracoes();

  schedule.treasures?.forEach((_, index) => {
    fill(`tesouro_${index}`);
  });
  schedule.ministry?.forEach((part, index) => {
    if (normalizePartTitle(part.title).includes('discurso')) {
      fill(`ministerio_${index}`);
    } else {
      fill(`ministerio_${index}_1`);
      fill(`ministerio_${index}_2`);
    }
  });
  schedule.living?.forEach((part, index) => {
    if (normalizePartTitle(part.title).includes('estudo biblico')) {
      if (!priorizarPartesRestritas) fill(`vida_${index}_1`);
      fill(`vida_${index}_2`);
    } else if (!priorizarPartesRestritas) fill(`vida_${index}`);
  });
  if (priorizarPartesRestritas) preencherOracoes();
  return assignments;
}
