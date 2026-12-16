import { limiteBytesAnexos, tipoAnexo, validarAnexos } from './anexos.js';
import { lerTextoPdf } from './textoPdf.js';

const limiteFormulario = limiteBytesAnexos + 32_768;

export async function lerFormularioComAnexos(request) {
  const grandeDemais = { erro: 'Os anexos devem somar até 4 MB.', status: 413 };
  if (Number(request.headers.get('content-length')) > limiteFormulario) return grandeDemais;
  if (!request.body) return { erro: 'O envio dos anexos está incompleto.', status: 400 };

  const leitor = request.body.getReader();
  const partes = [];
  let total = 0;
  let formulario;
  try {
    while (true) {
      const { done, value } = await leitor.read();
      if (done) break;
      total += value.byteLength;
      if (total > limiteFormulario) {
        void leitor.cancel().catch(() => {});
        return grandeDemais;
      }
      partes.push(value);
    }
    formulario = await new Response(Buffer.concat(partes, total), {
      headers: { 'Content-Type': request.headers.get('content-type') },
    }).formData();
  } catch {
    // Um upload interrompido ou um formulário malformado é tratado como um envio inválido.
  } finally {
    leitor.releaseLock();
  }
  if (!formulario) return { erro: 'Não foi possível receber os anexos.', status: 400 };

  const arquivos = formulario.getAll('anexos');
  if (!arquivos.length || arquivos.some(arquivo => !(arquivo instanceof File))) {
    return { erro: 'Selecione os arquivos que deseja anexar.', status: 400 };
  }
  const erro = validarAnexos(arquivos);
  if (erro) return { erro, status: 400 };
  return { arquivos, mensagem: formulario.get('mensagem'), conversaId: formulario.get('conversaId') };
}

export async function prepararAnexos(arquivos, signal) {
  const entrada = [];
  for (const arquivo of arquivos) {
    const mime_type = tipoAnexo(arquivo.name);
    entrada.push({ type: 'text', text: `Nome do próximo anexo: ${JSON.stringify(arquivo.name)}` });
    if (mime_type.startsWith('text/')) {
      const bytes = await arquivo.arrayBuffer();
      let texto;
      try {
        texto = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      } catch {
        texto = new TextDecoder('windows-1252').decode(bytes);
      }
      if (texto.includes('\0') || !texto.trim()) return { erro: `Não foi possível ler o texto em ${arquivo.name}.` };
      entrada.push({ type: 'text', text: texto });
    } else {
      const bytes = await arquivo.arrayBuffer();
      const data = Buffer.from(bytes).toString('base64');
      const textoPdf = mime_type === 'application/pdf' ? await lerTextoPdf(bytes, signal) : undefined;
      entrada.push({
        type: mime_type.startsWith('image/') ? 'image' : 'document',
        mime_type,
        data,
        ...(textoPdf !== undefined && { textoPdf }),
      });
    }
  }
  return { entrada };
}

export async function prepararLeituraAnexos(entrada, pergunta, signal) {
  const pedirVisual = /\b(imagem|imagens|gr[aá]ficos?|cores?|layout|diagrama[s]?|assinaturas?)\b/iu.test(pergunta);
  return Promise.all(entrada.map(async ({ textoPdf, ...parte }) => {
    if (parte.mime_type !== 'application/pdf' || pedirVisual) return parte;
    const texto = textoPdf === undefined ? await lerTextoPdf(Buffer.from(parte.data, 'base64'), signal) : textoPdf;
    return texto ? { type: 'text', text: texto } : parte;
  }));
}
