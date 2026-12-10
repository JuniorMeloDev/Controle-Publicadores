import { createHash } from 'node:crypto';
import jwt from 'jsonwebtoken';
import { isCalendarDate } from '../meeting-calendar.js';

const audience = 'assistente:confirmar-privilegios';
const assinaturaDaPrevia = previa => createHash('sha256').update(JSON.stringify(previa)).digest('hex');

export function criarComprovantePrevia(previa, publicadorId) {
  return jwt.sign({ semana: previa.inicio, assinatura: assinaturaDaPrevia(previa) }, process.env.JWT_SECRET, {
    algorithm: 'HS256', subject: String(publicadorId), audience, expiresIn: '15m',
  });
}

export function verificarComprovantePrevia(comprovante, publicadorId) {
  if (typeof comprovante !== 'string' || comprovante.length > 1024) return null;
  try {
    const dados = jwt.verify(comprovante, process.env.JWT_SECRET, {
      algorithms: ['HS256'], audience, subject: String(publicadorId),
    });
    return isCalendarDate(dados.semana) && /^[0-9a-f]{64}$/.test(dados.assinatura) ? dados : null;
  } catch {
    return null;
  }
}

export function correspondePrevia(previa, comprovante) {
  return Boolean(previa && assinaturaDaPrevia(previa) === comprovante.assinatura);
}
