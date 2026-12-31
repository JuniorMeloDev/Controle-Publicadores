import { attendanceSnapshot } from '@/app/lib/meeting-attendance';
import { validateMeetingVisitors } from '@/app/lib/meeting-visitors';
import { authorizeRequest } from '@/app/lib/request-authorization';

import { Pool } from '@neondatabase/serverless';
import { NextResponse } from 'next/server';
import { ensureAbsenceTables } from '@/app/lib/meeting-absence-service';

export const dynamic = 'force-dynamic';

const pool = new Pool({
  connectionString: process.env.POSTGRES_URL,
});

// GET: Get attendance detail for a meeting
export async function GET(request, { params }) {
  const denied = await authorizeRequest(request, 'GET');
  if (denied) return denied;
  const { id } = await params;
  
  if (!id) return NextResponse.json({ message: 'ID da reunião obrigatório' }, { status: 400 });

  const client = await pool.connect();
  try {
    const queryAssistance = async () => {
        return client.query(`
          SELECT 
            p.id as publicador_id, 
            p.nome_completo,
            g.nome_grupo,
            a.modalidade
          FROM publicadores p
          LEFT JOIN grupos g ON p.grupo_id = g.id
          LEFT JOIN assistencia_detalhe a ON p.id = a.publicador_id AND a.reuniao_id = $1
          WHERE g.id IS NULL OR g.ativo = TRUE
          ORDER BY p.nome_completo ASC
        `, [id]);
    };

    let res;
    try {
        res = await queryAssistance();
    } catch (err) {
        if (err.code === '42P01') { // Undefined table
            console.log("Tabela assistencia_detalhe não encontrada. Criando...");
            await client.query('BEGIN');
            // Ensure both tables exist just in case
            await client.query(`
                CREATE TABLE IF NOT EXISTS reunioes_registro (
                    id SERIAL PRIMARY KEY,
                    data DATE NOT NULL UNIQUE,
                    tipo VARCHAR(50) NOT NULL,
                    observacoes TEXT,
                    criado_em TIMESTAMP DEFAULT CURRENT_TIMESTAMP
                );
            `);
            await client.query(`
                 CREATE TABLE IF NOT EXISTS assistencia_detalhe (
                    id SERIAL PRIMARY KEY,
                    reuniao_id INTEGER REFERENCES reunioes_registro(id) ON DELETE CASCADE,
                    publicador_id INTEGER REFERENCES publicadores(id) ON DELETE CASCADE,
                    modalidade VARCHAR(20) NOT NULL,
                    UNIQUE(reuniao_id, publicador_id)
                 );
            `);
            await client.query('COMMIT');
            res = await queryAssistance();
        } else {
            throw err;
        }
    }
    
    return NextResponse.json(res.rows, { status: 200 });
  } catch (err) {
    console.error('Erro ao buscar assistência:', err);
    return NextResponse.json({ message: 'Erro interno.', error: err.message, code: err.code, stack: err.stack }, { status: 500 });
  } finally {
    client.release();
  }
}

// POST: Batch update attendance
export async function POST(request, { params }) {
  const denied = await authorizeRequest(request, 'POST');
  if (denied) return denied;
  const { id } = await params;
  const { assistanceData, visitors, baseline } = await request.json(); // Array of { publicador_id, modalidade }
  
  // modalidade = 'Presencial', 'Zoom', or null (Absent)

  if (!id || !Array.isArray(assistanceData) || assistanceData.some(item =>
      !item || !Number.isSafeInteger(item.publicador_id) || item.publicador_id <= 0 ||
      ![null, 'Presencial', 'Zoom'].includes(item.modalidade))) {
      return NextResponse.json({ message: 'Dados inválidos.' }, { status: 400 });
  }

  let counts;
  if (visitors !== undefined) {
    try {
      counts = validateMeetingVisitors(visitors);
    } catch (error) {
      return NextResponse.json({ message: error.message }, { status: 400 });
    }
  }

  const client = await pool.connect();
  try {
    await ensureAbsenceTables(client);
    await client.query('BEGIN');

    if (counts || baseline !== undefined) {
      const { rows: [meeting] } = await client.query('SELECT * FROM reunioes_registro WHERE id=$1 FOR UPDATE', [id]);
      if (!meeting || meeting.cancelada) {
        await client.query('ROLLBACK');
        return NextResponse.json({ message: 'Reunião cancelada ou indisponível.' }, { status: 409 });
      }
      if (baseline !== undefined) {
        const { rows } = await client.query(`SELECT p.id AS publicador_id, a.modalidade
          FROM publicadores p LEFT JOIN grupos g ON p.grupo_id = g.id
          LEFT JOIN assistencia_detalhe a ON p.id = a.publicador_id AND a.reuniao_id = $1
          WHERE g.id IS NULL OR g.ativo = TRUE`, [id]);
        if (attendanceSnapshot(rows, meeting) !== baseline) {
          await client.query('ROLLBACK');
          return NextResponse.json({ message: 'A assistência mudou. Confira suas marcações e recarregue antes de finalizar.' }, { status: 409 });
        }
      }
      if (counts) await client.query(`UPDATE reunioes_registro SET visitantes=$2, visitantes_presencial=$3,
        visitantes_zoom=$4 WHERE id=$1`, [id, counts.visitantes, counts.visitantes_presencial, counts.visitantes_zoom]);
    }

    await client.query('DELETE FROM assistencia_detalhe WHERE reuniao_id = $1', [id]);

    const insertQuery = `
      INSERT INTO assistencia_detalhe (reuniao_id, publicador_id, modalidade)
      VALUES ($1, $2, $3)
    `;

    for (const item of assistanceData) {
        if (item.modalidade) { // Only insert if they are present (Presencial or Zoom)
            await client.query(insertQuery, [id, item.publicador_id, item.modalidade]);
        }
    }

    await client.query(`INSERT INTO assistencia_registros_salvos (reuniao_id) VALUES ($1)
        ON CONFLICT (reuniao_id) DO UPDATE SET salvo_em = NOW()`, [id]);
    await client.query('COMMIT');
    return NextResponse.json({ message: 'Assistência salva com sucesso!' }, { status: 200 });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('Erro ao salvar assistência:', err);
    return NextResponse.json({ message: 'Erro interno.' }, { status: 500 });
  } finally {
    client.release();
  }
}
