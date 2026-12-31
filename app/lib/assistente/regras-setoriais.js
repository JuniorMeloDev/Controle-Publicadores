import { isAllowed } from '../access-control.js';

export const setoresComRegras = [
  { id: 'discursos_publicos', nome: 'Discursos Públicos', permissao: 'discursos_publicos_editar', termo: 'discursos? p[uú]blicos?', assunto: /\b(?:discursos?|orador(?:es)?)\b/iu },
  { id: 'limpeza_semanal', nome: 'Limpeza Semanal', permissao: 'limpeza_semanal_editar', termo: 'limpeza(?: semanal)?', assunto: /\blimpeza\b/iu },
  { id: 'servico_campo', nome: 'Serviço de Campo', permissao: 'servico_campo_editar', termo: 'servi[cç]o de campo', assunto: /\b(?:servi[cç]o de campo|prega[cç][aã]o|territ[oó]rios?|considera[cç](?:[aã]o|[oõ]es) de campo)\b/iu },
];

export const setoresDasDesignacoes = [
  ...setoresComRegras,
  { id: 'vida_ministerio', nome: 'Vida e Ministério', permissao: 'designacoes_salvar', assunto: /vida e minist[eé]rio/iu },
  { id: 'privilegios_mecanicos', nome: 'Privilégios Mecânicos', permissao: 'privilegios_mecanicos_editar', assunto: /privil[eé]gios mec[aâ]nicos/iu },
];

export function chaveDaRegraDeCampo(linha) {
  return /^(prioridade dos territorios|intervalo minimo|segunda|terca|quarta|quinta|sexta|sabado|domingo)(?:-feira)?\s*:/.exec(
    linha.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase())?.[1];
}

export function limitesDePrioridade(linha) {
  if (!linha) return [30, 60, 90];
  const valores = linha.split(':').slice(1).join(':').trim().split(/\s*[,|]\s*/);
  const dias = valores.map(Number);
  return valores.length === 3 && valores.every((v, i) => /^\d{1,4}$/.test(v) && dias[i] > (dias[i - 1] || 0)) ? dias : null;
}

export function setoresPermitidosParaRegras(permissoes) {
  if (!isAllowed(permissoes, 'designacoes')) return [];
  return setoresDasDesignacoes.filter(setor => isAllowed(permissoes, setor.permissao, 'actions'));
}

export function interpretarRegrasSetoriais(pergunta) {
  const pedido = /^\s*(?:por favor,?\s+)?(insira|inclua|adicione|registre|salve|coloque|atualize|substitua)\b([^:\r\n]*\bregras?\b[^:\r\n]*)(?::|\r?\n)\s*([\s\S]*)$/iu.exec(pergunta);
  if (!pedido) return null;
  const setores = setoresComRegras.filter(item => new RegExp(`\\b${item.termo}\\b`, 'iu').test(pedido[2]));
  if (!setores.length) return null;
  if (setores.length > 1) return { operacao: 'orientar-regras-setoriais' };
  const [setor] = setores;
  const textos = pedido[3].split(/\r?\n/u).map(linha => linha.trim().replace(/^(?:[-*•]|\d+[.)])\s+/u, '')).filter(Boolean);
  return { operacao: 'regras-setoriais', setor: setor.id, textos, substituir: pedido[1].toLowerCase() === 'substitua' };
}

function assuntosDaConversa(pergunta, mensagens) {
  const atuais = setoresDasDesignacoes.filter(setor => setor.assunto.test(pergunta));
  if (atuais.length || !/^(?:e\b|agora\b|ent[aã]o\b|nesse caso\b|nessa escala\b)/iu.test(pergunta)) return atuais;
  const anterior = mensagens.findLast(msg => msg.role === 'user');
  return setoresDasDesignacoes.filter(setor => setor.assunto.test(anterior?.content || ''));
}

async function tabelaDisponivel(db) {
  const { rows } = await db.query("SELECT to_regclass('assistente_regras_setoriais') AS tabela");
  return Boolean(rows[0]?.tabela);
}

export async function lerRegrasSetoriais(db, publicadorId, setores) {
  if (!setores.length || !await tabelaDisponivel(db)) return [];
  const { rows } = await db.query(`SELECT setor, textos FROM assistente_regras_setoriais
    WHERE responsavel_id = $1 AND setor = ANY($2::text[])`, [publicadorId, setores.map(setor => setor.id)]);
  const porSetor = new Map(rows.map(row => [row.setor, row.textos]));
  return setores.map(({ id, nome }) => ({ id, nome, textos: porSetor.get(id) || [] }));
}

export async function guardarRegrasSetoriais(db, publicadorId, setor, textos, substituir) {
  if (!await tabelaDisponivel(db)) {
    await db.query("SELECT pg_advisory_xact_lock(hashtext('assistente_regras_setoriais/schema'))");
    await db.query(`CREATE TABLE IF NOT EXISTS assistente_regras_setoriais (
      responsavel_id INTEGER NOT NULL REFERENCES publicadores(id) ON DELETE CASCADE,
      setor TEXT NOT NULL,
      textos JSONB NOT NULL,
      PRIMARY KEY (responsavel_id, setor)
    )`);
  }
  const [anterior] = substituir ? [] : await lerRegrasSetoriais(db, publicadorId, [setor]);
  const combinadas = [...new Set([...(anterior?.textos || []), ...textos])];
  if (setor.id === 'servico_campo') {
    const novas = new Map(textos.flatMap(linha => {
      const chave = chaveDaRegraDeCampo(linha);
      return chave ? [[chave, linha]] : [];
    }));
    for (let i = combinadas.length - 1; i >= 0; i--) {
      const chave = chaveDaRegraDeCampo(combinadas[i]);
      if (novas.has(chave) && novas.get(chave) !== combinadas[i]) combinadas.splice(i, 1);
    }
  }
  await db.query(`INSERT INTO assistente_regras_setoriais (responsavel_id, setor, textos) VALUES ($1, $2, $3::jsonb)
    ON CONFLICT (responsavel_id, setor) DO UPDATE SET textos = EXCLUDED.textos`, [publicadorId, setor.id, JSON.stringify(combinadas)]);
}

export async function instrucaoDasRegrasSetoriais(db, publicadorId, permissoes, pergunta, mensagens) {
  const permitidos = setoresPermitidosParaRegras(permissoes);
  const relevantes = assuntosDaConversa(pergunta, mensagens).filter(setor => permitidos.includes(setor));
  const regras = (await lerRegrasSetoriais(db, publicadorId, relevantes)).filter(setor => setor.textos.length);
  return {
    acoes: regras.map(setor => `regras-setoriais:${setor.id}`),
    instrucao: regras.length ? `\nUse as regras da congregação a seguir para orientar recomendações e rascunhos do setor correspondente neste chat. Aplique-as quando forem compatíveis com o pedido, com o acesso, com as regras do aplicativo e com os dados verificados. Não invente publicadores disponíveis, não altere o formato da resposta e não afirme que salvou ou alterou uma escala. Regras por setor: ${JSON.stringify(regras)}` : '',
  };
}
