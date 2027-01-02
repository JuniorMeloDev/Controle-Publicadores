import { after } from 'next/server';
import { poolMuse } from './muse-server.js';

// O registro ocorre após a resposta. Nunca armazene parâmetros, caminhos ou credenciais.
export function diagnosticar(etapa, resultado, retornos = []) {
  const origens = retornos.slice(0, 4).map(valor => {
    if (typeof valor !== 'string' || !URL.canParse(valor)) return 'inválida';
    const url = new URL(valor);
    return url.protocol === 'https:' ? url.origin.slice(0, 180) : 'sem HTTPS';
  });
  after(async () => {
    try {
      await poolMuse.query(`INSERT INTO muse_mcp_diagnostico(posicao,etapa,resultado,origem)
        VALUES (nextval('muse_mcp_posicao'),$1,$2,$3)
        ON CONFLICT(posicao) DO UPDATE SET instante=clock_timestamp(),etapa=EXCLUDED.etapa,
          resultado=EXCLUDED.resultado,origem=EXCLUDED.origem`, [etapa, resultado, origens.join(', ') || null]);
    } catch { console.warn('muse.oauth.diagnostico_indisponivel'); }
  });
}
