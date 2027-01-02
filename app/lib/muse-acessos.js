import { REFUSAL_ASSIGNMENT_TYPES } from './assignment-refusal-responsibles.js';
import { acaoParaSubstituirRecusa, podeConfirmarSubstituicao, podeConsultar } from './assistente/politica.js';
import { escoposMuse, escoposTerritorio } from './muse.js';
import { buildAllPermissions, normalizePermissions } from './access-control.js';

export const areasMuse = Object.keys(REFUSAL_ASSIGNMENT_TYPES).filter(acaoParaSubstituirRecusa);
export const consultasPessoais = {
  visao_geral: 'Visão Geral · reuniões, partes, eventos especiais, alterações e mural dos publicadores',
  meu_cadastro: 'Meu cadastro · nome, apelido e grupo',
  minhas_designacoes: 'Minhas designações e respostas às confirmações',
  meus_relatorios: 'Meus relatórios mensais de serviço de campo (S-21)',
  meus_territorios: 'Meus territórios em aberto e situação das entregas',
  campo_fim_de_semana: 'Serviço de campo do fim de semana · meu grupo e saídas gerais, com dirigente, local, horário, territórios e mapas',
};
export const recursosMuse = {
  ...consultasPessoais,
  designacoes: 'Consultar a escala da congregação',
  sugerir_vida_ministerio: 'Sugerir a escala de Vida e Ministério',
  gravar_vida_ministerio: 'Gravar a escala de Vida e Ministério após confirmação',
  pdf_designacoes: 'Gerar PDFs das escalas, incluindo serviço de campo, por link temporário',
  confirmacoes: 'Ver confirmações e recusas de todas as áreas',
  registrar_visitantes: 'Registrar visitantes por modalidade após confirmação',
  registrar_discursos: 'Registrar discursos públicos após confirmação',
  registrar_presencas: 'Registrar presenças individuais após confirmação',
  assistencia: 'Ver assistência geral das reuniões',
  consultar_presencas: 'Ver os nomes dos publicadores presentes nas reuniões',
  horas: 'Ver horas por grupo, sem nomes',
  ...Object.fromEntries(['territorios_campo', ...escoposTerritorio].map(k => [k, escoposMuse[k]])),
  editar_campo: 'Criar, alterar e excluir saídas de campo após confirmação',
  mapas_territorios: 'Consultar mapas dos territórios',
  agenda_campo: 'Ver a agenda de serviço de campo',
  avisos_recusas: 'Receber as recusas destinadas à conta',
  ...Object.fromEntries(areasMuse.flatMap(area => [
    ['sugerir:' + area, REFUSAL_ASSIGNMENT_TYPES[area] + ' · Sugerir substitutos'],
    ['substituir:' + area, REFUSAL_ASSIGNMENT_TYPES[area] + ' · Preparar e confirmar trocas'],
  ])),
};

export function recursosDisponiveis(conta) {
  if (!conta.ativa) return [];
  const permissoes = conta.super_admin ? buildAllPermissions() : normalizePermissions(conta.permissoes);
  const disponiveis = Object.keys(consultasPessoais);
  for (const op of ['designacoes', 'confirmacoes', 'assistencia', 'horas']) {
    if (podeConsultar(permissoes, op === 'horas' ? 'horas-servico' : op)) disponiveis.push(op);
  }
  if (podeConsultar(permissoes, 'planejar-campo')) disponiveis.push('editar_campo', ...escoposTerritorio);
  if (podeConsultar(permissoes, 'agenda-campo')) disponiveis.push('agenda_campo', 'mapas_territorios', 'territorios_campo');
  if (permissoes.pages.reunioes) disponiveis.push('consultar_presencas');
  if (permissoes.pages.reunioes && permissoes.actions.reunioes_editar) disponiveis.push('registrar_presencas', 'registrar_visitantes');
  if (permissoes.pages.designacoes && permissoes.actions.discursos_publicos_editar) disponiveis.push('registrar_discursos');
  if (disponiveis.includes('designacoes') && permissoes.actions.designacoes_pdf) disponiveis.push('pdf_designacoes');
  if (conta.areas.length || permissoes.actions.designacoes_confirmacoes) disponiveis.push('avisos_recusas');
  for (const area of areasMuse) {
    if (!conta.super_admin && !conta.areas.includes(area)) continue;
    if (area === 'vida_ministerio' && podeConsultar(permissoes, area)) disponiveis.push('sugerir_vida_ministerio');
    const acao = acaoParaSubstituirRecusa(area);
    if (podeConsultar(permissoes, acao)) disponiveis.push('sugerir:' + area);
    if (area === 'vida_ministerio' && podeConfirmarSubstituicao(permissoes, acao)) disponiveis.push('gravar_vida_ministerio');
    if (podeConfirmarSubstituicao(permissoes, acao)) disponiveis.push('substituir:' + area);
  }
  return disponiveis;
}

export function selecaoValida(selecao, disponiveis) {
  return Array.isArray(selecao) &&
    (!selecao.some(op => escoposTerritorio.includes(op)) || selecao.includes('territorios_campo')) &&
    (!selecao.includes('editar_campo') || selecao.includes('agenda_campo')) &&
    (!selecao.includes('gravar_vida_ministerio') || selecao.includes('sugerir_vida_ministerio')) && new Set(selecao).size === selecao.length &&
    selecao.every(op => disponiveis.includes(op) && (!op.startsWith('substituir:') ||
      selecao.includes(op.replace('substituir:', 'sugerir:'))));
}

export async function listarPerfisMuse(db, id = null) {
  const { rows } = await db.query(`SELECT p.id, p.nome_completo, p.nome_chamado, a.super_admin, a.permissoes,
    (a.publicador_id IS NOT NULL AND (g.id IS NULL OR g.ativo IS TRUE)) AS ativa,
    ARRAY(SELECT x.origem FROM designacoes_recusas_responsaveis x WHERE x.publicador_id=p.id AND x.origem <> 'servico_campo' ORDER BY x.origem) AS areas,
    COALESCE(m.recursos,'{}'::text[]) AS salvos, COALESCE(m.revisao,0) AS revisao
    FROM publicadores p LEFT JOIN acessos_app a ON a.publicador_id=p.id
    LEFT JOIN grupos g ON g.id=p.grupo_id LEFT JOIN muse_acessos_planejados m ON m.publicador_id=p.id
    WHERE ($1::int IS NULL OR p.id=$1) ORDER BY p.nome_completo,p.id`, [id]);
  return rows.map(conta => ({
    id: conta.id, nome: conta.nome_completo, apelido: conta.nome_chamado, ativa: conta.ativa,
    areas: conta.areas, disponiveis: recursosDisponiveis(conta), salvos: conta.salvos, revisao: conta.revisao,
  }));
}

export function marcarRecurso(marcados, op, valor) {
  const lista = new Set(marcados);
  if (valor) {
    lista.add(op);
    if (escoposTerritorio.includes(op)) lista.add('territorios_campo');
    if (op === 'editar_campo') lista.add('agenda_campo');
    if (op === 'gravar_vida_ministerio') lista.add('sugerir_vida_ministerio');
    if (op.startsWith('substituir:')) lista.add(op.replace('substituir:', 'sugerir:'));
  } else {
    lista.delete(op);
    if (op === 'territorios_campo') escoposTerritorio.forEach(item => lista.delete(item));
    if (op === 'agenda_campo') lista.delete('editar_campo');
    if (op === 'sugerir_vida_ministerio') lista.delete('gravar_vida_ministerio');
    if (op.startsWith('sugerir:')) lista.delete(op.replace('sugerir:', 'substituir:'));
  }
  return [...lista];
}
