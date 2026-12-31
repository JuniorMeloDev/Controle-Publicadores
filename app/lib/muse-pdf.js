import { writeFieldLeadersPdf } from './field-leaders-pdf.js';
import { jsPDF } from 'jspdf';
import { getCalendarContext, withCalendarState } from './meeting-calendar-service.js';
import { addCalendarDays, calendarWeekStart } from './meeting-calendar.js';
import { reconstructLifeMinistryAssignments } from './life-ministry-parts.js';
import { getShortName, writeLifeMinistryPdf } from './life-ministry-pdf.js';
import { writeMechanicalPdf, rodapeMecanico } from './mechanical-pdf.js';
import { cleaningMessage, writeDesignationPdf } from './designation-share.js';

const consultas = {
  limpeza: `SELECT COALESCE(r.data,l.data) AS data,r.tipo,r.cancelada,r.motivo_cancelamento,
    l.grupos_ids,l.tarefas,l.responsaveis,CASE WHEN l.grupos_ids IS NULL THEN l.grupo ELSE
      (SELECT string_agg(g.nome_grupo, ', ' ORDER BY g.nome_grupo) FROM grupos g WHERE g.id=ANY(l.grupos_ids))
    END AS grupo FROM limpeza_semanal l LEFT JOIN reunioes_registro r
    ON r.id=l.reuniao_id OR (l.reuniao_id IS NULL AND r.data=l.data)
    WHERE COALESCE(r.data,l.data) BETWEEN $1 AND $2 ORDER BY 1, l.grupos_ids IS NOT NULL,l.id`,
  vida_ministerio: `SELECT r.id,r.data,r.tipo,r.cancelada,r.motivo_cancelamento,
    d.dados_json AS schedule,d.descricao_texto,
    (SELECT json_agg(json_build_object('id',a.id,'nome_parte',a.nome_parte,
      'nome_completo',p.nome_completo,'nome_chamado',p.nome_chamado) ORDER BY a.id)
     FROM designacoes_reuniao a JOIN publicadores p ON p.id=a.publicador_id
     WHERE a.data_reuniao=r.data AND (a.reuniao_id IS NULL OR a.reuniao_id=r.id)) AS partes
    FROM reunioes_registro r JOIN reunioes_dados d
    ON d.data_reuniao=r.data AND (d.reuniao_id IS NULL OR d.reuniao_id=r.id)
    WHERE r.tipo='Meio de Semana' AND r.data BETWEEN $1 AND $2 AND d.dados_json IS NOT NULL
    ORDER BY r.data,r.id`,
  privilegios_mecanicos: `SELECT r.id,r.data,r.tipo,r.cancelada,r.motivo_cancelamento,
    json_object_agg(t.id,p.id ORDER BY rp.id) AS assignments,
    json_agg(json_build_object('id',p.id,'nome_completo',p.nome_completo,'nome_chamado',p.nome_chamado)
      ORDER BY rp.id) AS publishers
    FROM reunioes_registro r JOIN reunioes_privilegios rp ON rp.reuniao_id=r.id
    JOIN privilegios_tipos t ON t.id=rp.privilegio_tipo_id AND t.ativo
    JOIN publicadores p ON p.id=rp.publicador_id
    WHERE r.data BETWEEN $1 AND $2 GROUP BY r.id ORDER BY r.data,r.id`,
};

export async function dadosPdfMuse(db, { area, inicio, fim }) {
  if (area === 'servico_campo') {
    const { rows: saidas } = await db.query(`SELECT s.id, s.data::text AS data, s.horario, s.modalidade,
        s.dirigente_publicador_id, s.local_id, s.grupos, s.territorios, s.territorios_por_grupo, s.dirigente_unico,
        COALESCE(NULLIF(TRIM(p.nome_chamado), ''), p.nome_completo) AS dirigente, l.nome AS local
      FROM campo_saidas s LEFT JOIN publicadores p ON p.id=s.dirigente_publicador_id
      LEFT JOIN campo_locais l ON l.id=s.local_id
      WHERE s.data BETWEEN $1::date AND $2::date ORDER BY s.data, s.horario, s.id`, [inicio, fim]);
    if (!saidas.length) return [];
    const { rows: grupos } = await db.query('SELECT id, nome_grupo AS nome, ativo FROM grupos ORDER BY nome_grupo, id');
    const ids = [...new Set(saidas.flatMap(s => s.territorios))];
    const territorios = ids.length
      ? (await db.query('SELECT id, numero FROM campo_territorios WHERE id=ANY($1::int[])', [ids])).rows : [];
    const dados = {
      saidas, grupos, territorios,
      publicadores: saidas.map(s => ({ id: s.dirigente_publicador_id, nome: s.dirigente })),
      locais: saidas.map(s => ({ id: s.local_id, nome: s.local })),
    };
    return [...new Set(saidas.map(s => s.data))].map(data => ({ data, dados }));
  }
  const calendario = await getCalendarContext(db);
  const { rows } = await db.query(consultas[area], [inicio, fim]);
  const itens = rows.map(r => withCalendarState(r, calendario)).filter(r => !r.cancelado);
  if (area === 'vida_ministerio') {
    return itens.map(({ data, schedule, descricao_texto, partes }) => {
      const assignments = reconstructLifeMinistryAssignments(schedule, partes || []);
      const publicadores = (partes || []).map(p => ({
        nome_completo: p.nome_completo, nome_curto: p.nome_chamado || getShortName(p.nome_completo),
      }));
      return { data, schedule, assignments, publicadores, weekText: descricao_texto || data.split('-').reverse().join('/') };
    }).filter(item => Object.values(item.assignments).some(Boolean));
  }
  if (area === 'privilegios_mecanicos' && itens.length) {
    const { rows: types } = await db.query('SELECT id,nome,ativo FROM privilegios_tipos WHERE ativo ORDER BY ordem,id');
    for (const item of itens) item.types = types;
  }
  return itens;
}

export function gerarPdfMuse(area, itens) {
  if (!itens.length) throw new Error('Sem escala');
  const doc = new jsPDF();
  if (area === 'servico_campo') {
    const meses = [...new Set(itens.map(item => item.data.slice(0, 7)))];
    for (const [index, mes] of meses.entries()) {
      if (index) doc.addPage();
      const [ano, numero] = mes.split('-').map(Number);
      writeFieldLeadersPdf(doc, itens[0].dados, ano, numero);
    }
    if (meses.length > 1) doc.setProperties({ title: 'Dirigentes do Serviço de Campo' });
  } else if (area === 'privilegios_mecanicos') {
    const semanas = new Map();
    for (const item of itens) {
      const start = calendarWeekStart(item.data);
      if (!semanas.has(start)) semanas.set(start, { start, end: addCalendarDays(start, 6), meetings: [] });
      semanas.get(start).meetings.push(item);
    }
    for (const [i, week] of [...semanas.values()].entries()) {
      if (i) doc.addPage();
      writeMechanicalPdf(doc, { week, types: itens[0].types,
        assignments: Object.fromEntries(week.meetings.map(m => [m.id, m.assignments])),
        publishers: week.meetings.flatMap(m => m.publishers) }, false);
    }
    rodapeMecanico(doc);
  } else {
    for (const [i, item] of itens.entries()) {
      if (i) doc.addPage();
      if (area === 'vida_ministerio') writeLifeMinistryPdf(doc, item);
      else {
        const dia = new Date(item.data + 'T12:00:00Z').toLocaleDateString('pt-BR', {
          timeZone: 'UTC', weekday: 'long', day: '2-digit', month: '2-digit', year: 'numeric',
        });
        writeDesignationPdf(doc, (Array.isArray(item.grupos_ids) ? 'Limpeza Geral' : 'Limpeza') + ' de ' + dia, cleaningMessage(item));
      }
    }
  }
  return new Uint8Array(doc.output('arraybuffer'));
}
