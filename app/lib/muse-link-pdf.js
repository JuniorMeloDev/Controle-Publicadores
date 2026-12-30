import jwt from 'jsonwebtoken';
import { createHmac } from 'node:crypto';
import { planoMuse } from './muse.js';

const audiencia = 'muse-pdf-v1';
const segredo = () => createHmac('sha256', process.env.JWT_SECRET).update(audiencia).digest();
const vinculo = hash => createHmac('sha256', segredo()).update(hash).digest('base64url');

export function criarLinkPdf(plano, hash, itens) {
  const url = new URL('/api/muse/v1/pdf', process.env.APP_URL);
  if (url.protocol !== 'https:' || url.username || url.password) throw new Error('Endereço público inválido');
  const exp = Math.floor(Date.now() / 1000) + 600;
  const { area, inicio, fim } = plano;
  const token = jwt.sign({ area, inicio, fim, exp, chave: vinculo(hash) }, segredo(), { audience: audiencia, algorithm: 'HS256' });
  url.searchParams.set('t', token);
  return { download: url.href, expiraEm: new Date(exp * 1000).toISOString(), datas: [...new Set(itens.map(i => i.data))],
    texto: 'PDF das escalas salvas. Envie o link somente ao solicitante. Quem tiver o link poderá baixar por até 10 minutos.' };
}

export function verificarLinkPdf(token) {
  if (!token || token.length > 1024) return null;
  try {
    const { area, inicio, fim, chave, exp } = jwt.verify(token, segredo(), { audience: audiencia, algorithms: ['HS256'] });
    const plano = planoMuse({ operacao: 'pdf_designacoes', area, inicio, fim });
    if (plano.erro || !Number.isSafeInteger(exp)) return null;
    return { plano, vigente: hash => hash && vinculo(hash) === chave && Date.now() < exp * 1000 };
  } catch { return null; }
}
