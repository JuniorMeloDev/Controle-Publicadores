import test from 'node:test';
import assert from 'node:assert/strict';
import { identificarPresencas, validarPresencas, previaVisitantes } from '../app/lib/muse-presencas.js';
import { recursosDisponiveis } from '../app/lib/muse-acessos.js';
import { acessoMuse } from '../app/lib/muse-server.js';
import { GET } from '../app/muse-openapi.json/route.js';

const cadastro = [
  { id: 1, nome_completo: 'Perfil Fictício Um', nome_chamado: 'Exemplo Alfa' },
  { id: 2, nome_completo: 'Perfil Fictício Dois', nome_chamado: 'Exemplo Beta' },
];
const pessoa = (nome, modalidade = 'Presencial') => ({ nome, modalidade });

test('Muse pede esclarecimento para nomes ambíguos e reúne apelido e nome da mesma pessoa', () => {
  assert.equal(identificarPresencas([pessoa('Perfil')], cadastro).opcoes.length, 2);
  assert.ok(identificarPresencas([pessoa('Pessoa inexistente')], cadastro).erro);
  const nomes = [pessoa('perfil ficticio um'), pessoa('Exemplo Alfa')];
  assert.equal(identificarPresencas(nomes, cadastro).itens.length, 1);
  assert.ok(identificarPresencas([...nomes, pessoa('Exemplo Alfa', 'Zoom')], cadastro).erro);
});

test('Muse só aceita data válida, nomes e modalidade explícita para registrar presença', () => {
  const data = '2030-01-09';
  for (const pessoas of [[], [{ nome: 'Teste' }], [pessoa('Teste', 'Ausente')], [pessoa('Teste', null)],
    [{ ...pessoa('Teste'), id: 1 }], Array(201).fill(pessoa('Teste'))])
    assert.ok(validarPresencas({ data, pessoas }, data));
  assert.ok(validarPresencas({ data: '2030-02-30', pessoas: [pessoa('Teste')] }, '2030-04-01'));
  assert.equal(validarPresencas({ data, pessoas: [pessoa('Teste', 'Zoom')] }, data), undefined);
});

test('a consulta geral não autoriza lançamentos e o planejamento exige edição de reuniões', async () => {
  const operacao = 'registrar_presencas';
  const conta = { ativa: true, areas: [], permissoes: { pages: { reunioes: true }, actions: {} } };
  assert.ok(!recursosDisponiveis(conta).includes(operacao));
  conta.permissoes.actions.reunioes_editar = true;
  assert.ok(recursosDisponiveis(conta).includes(operacao));
  const titular = { super_admin: true, escopos: ['assistencia'] };
  assert.equal((await acessoMuse(null, titular)).acoes, undefined);
  titular.escopos.push(operacao);
  const acesso = await acessoMuse(null, titular);
  assert.deepEqual(acesso.consultas, ['assistencia']);
  const spec = await (await GET(new Request('https://example.test/muse-openapi.json'))).json();
  assert.deepEqual(acesso.acoes, ['preparar', 'confirmar', 'abrir'].map(op => spec.paths['/api/muse/v1/presencas/' + op].post.operationId));
});

test('visitantes exigem modalidade, modo e quantidades inteiras não negativas', () => {
  const data = '2030-01-09';
  const validar = visitantes => validarPresencas({ data, visitantes }, data);
  for (const invalido of [null, {}, { zoom: 2 }, { modo: 'total' }, { modo: 'total', sala: 3 },
    { modo: 'total', presencial: -1 }, { modo: 'total', zoom: 1.2 }, { modo: 'acrescentar', zoom: '1' }])
    assert.ok(validar(invalido));
  assert.equal(validar({ modo: 'total', presencial: 0 }), undefined);
  assert.equal(validar({ modo: 'acrescentar', zoom: 1 }), undefined);
  assert.throws(() => previaVisitantes({ visitantes: 2147483647 }, { modo: 'acrescentar', zoom: 1 }));
});

test('visitantes podem ser definidos ou somados sem alterar a modalidade omitida', async () => {
  const dados = { visitantes_presencial: 5, visitantes_zoom: 2, visitantes: 7 };
  assert.deepEqual(previaVisitantes(dados, { modo: 'total', zoom: 1 }).depois,
    { visitantes_presencial: 5, visitantes_zoom: 1, visitantes: 6 });
  assert.deepEqual(previaVisitantes(dados, { modo: 'acrescentar', presencial: 1, zoom: 2 }).depois,
    { visitantes_presencial: 6, visitantes_zoom: 4, visitantes: 10 });
  const acesso = await acessoMuse(null, { super_admin: true, escopos: ['registrar_visitantes'] });
  assert.deepEqual(acesso.registros, ['registrar_visitantes']);
  assert.deepEqual(acesso.consultas, []);
  assert.deepEqual(acesso.acoes, ['prepararPresencas', 'confirmarPresencas']);
});
