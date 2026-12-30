import test from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { loadRoute } from './helpers/load-source.mjs';
import * as muse from '../app/lib/muse.js';
import * as server from '../app/lib/muse-server.js';
import * as links from '../app/lib/muse-link-pdf.js';
import { gerarPdfMuse, dadosPdfMuse } from '../app/lib/muse-pdf.js';

const periodo = { inicio: '2030-01-01', fim: '2030-01-31' };
const pedido = { operacao: 'pdf_designacoes', area: 'vida_ministerio', ...periodo };
const data = '2030-01-09';
const escala = { data, tipo: 'Meio de Semana', schedule: { treasures: [{ title: 'Parte fictícia (10 min)' }] },
  descricao_texto: 'Semana de teste', partes: [{ id: 5, nome_parte: 'Presidente', nome_completo: 'Perfil Ficticio' }] };

test('PDF exige área, intervalo de até 31 dias e nenhum filtro extra', () => {
  for (const extra of [{ area: null }, { area: 'todas' }, { pessoa: 'Teste' }, { fim: '2030-02-01' }])
    assert.ok(muse.planoMuse({ ...pedido, ...extra }).erro);
  assert.equal(muse.planoMuse(pedido).area, pedido.area);
});

test('PDFs usam os modelos do app, descartam cancelamentos e separam semanas', async () => {
  const db = { query: async sql => ({ rows: sql.includes('reunioes_dados')
    ? [escala, { ...escala, cancelada: true }, { ...escala, partes: [] }] : [] }) };
  const itens = await dadosPdfMuse(db, pedido);
  assert.equal(itens.length, 1);
  const visualizar = (area, dados) => Buffer.from(gerarPdfMuse(area, dados)).toString('latin1');
  const vida = visualizar('vida_ministerio', itens);
  assert.match(vida, /^%PDF/);
  assert.match(vida, /Perfil Ficticio/);
  const item = { data, id: 4, tipo: 'Meio de Semana', types: [{ id: 1, nome: 'Som' }],
    publishers: [{ id: 3, nome_completo: 'Perfil Mecanico' }], assignments: { 1: 3 } };
  const mecanico = visualizar('privilegios_mecanicos', [item, { ...item, id: 5, data: '2030-01-16' }]);
  assert.match(mecanico, /Perfil Mecanico/);
  assert.match(mecanico, /2 \/ 2/);
  assert.match(visualizar('limpeza', [{ data, grupo: 'Grupo ficticio' }]), /Grupo ficticio/);
});

test('Consulta e download validam escopo, assinatura, validade e substituição da chave', async t => {
  process.env.JWT_SECRET = randomBytes(32).toString('hex');
  process.env.APP_URL = 'https://example.test';
  const chave = 'muse_' + randomBytes(32).toString('hex');
  const piloto = { super_admin: true, publicador_id: 1, escopos: ['designacoes'], consultas: 1 };
  let hash = server.hashMuse(chave);
  let salvas = [];
  const db = { release() {}, async query(sql) {
    if (sql.includes('SELECT p.chave_hash')) return { rows: piloto.escopos.includes('pdf_designacoes') ? [{ chave_hash: hash }] : [] };
    return { rows: [piloto] };
  } };
  const deps = { ...muse, ...server, ...links, Response, poolMuse: { connect: async () => db },
    autenticarMuse: async () => piloto, dadosPdfMuse: async () => salvas, gerarPdfMuse };
  const { POST } = loadRoute('../../app/api/muse/v1/consulta/route.js', deps);
  const { GET } = loadRoute('../../app/api/muse/v1/pdf/route.js', deps);
  const pedir = () => POST(new Request('https://example.test', { method: 'POST', body: JSON.stringify(pedido),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + chave } }));
  assert.equal((await pedir()).status, 403);
  piloto.escopos.push('pdf_designacoes');
  assert.equal((await pedir()).status, 404);
  salvas = [{ ...escala, weekText: 'Semana', assignments: { presidente: 'Perfil Ficticio' } }];
  const { download, datas } = await (await pedir()).json();
  assert.deepEqual(datas, [data]);
  assert.ok(!download.includes(chave) && !download.includes(hash));
  const baixar = (url = download) => GET(new Request(url));
  const arquivo = await baixar();
  assert.equal(arquivo.headers.get('content-type'), 'application/pdf');
  assert.match(arquivo.headers.get('cache-control'), /no-store/);
  assert.equal((await baixar(download + 'x')).status, 403);
  piloto.escopos.pop();
  assert.equal((await baixar()).status, 403);
  piloto.escopos.push('pdf_designacoes');
  hash = server.hashMuse('outra');
  assert.equal((await baixar()).status, 403);
  hash = server.hashMuse(chave);
  t.mock.method(Date, 'now', () => new Date().getTime() + 601000);
  assert.equal((await baixar()).status, 403);
});
