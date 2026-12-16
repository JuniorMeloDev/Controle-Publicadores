import assert from 'node:assert/strict';
import test from 'node:test';
import { PDFDocument, StandardFonts } from 'pdf-lib';
import { extrairEscalaPdf } from '../app/lib/assistente/escalaPdf.js';
import { comprovanteImportacao, correspondeImportacao, montarPreviaImportacao, pedidoDeImportacao, selecionarImportacao, verificarImportacao } from '../app/lib/assistente/importacao-privilegios.js';
import { loadRoute } from './helpers/load-source.mjs';

test('a leitura da tabela preserva células vazias e une nomes quebrados em duas linhas', async () => {
  const pdf = await PDFDocument.create();
  const page = pdf.addPage();
  const font = await pdf.embedFont(StandardFonts.Helvetica);
  const texto = (valor, x, y) => page.drawText(valor, { x, y, size: 10, font });
  texto('Privilégio', 54, 700);
  texto('03/01/27', 170, 700);
  texto('07/01/27', 270, 700);
  texto('10/01/27', 370, 700);
  texto('Leitor', 54, 660);
  texto('João Silva', 172, 660);
  texto('Paulo A.', 372, 660);
  texto('Volante', 54, 630);
  texto('Carlos', 275, 635);
  texto('da Silva', 274, 625);
  const escala = await extrairEscalaPdf({ data: Buffer.from(await pdf.save()).toString('base64') });
  assert.deepEqual(escala, {
    vagas: [
      { data: '2027-01-03', privilegio: 'Leitor de A Sentinela', nome: 'João Silva' },
      { data: '2027-01-10', privilegio: 'Leitor de A Sentinela', nome: 'Paulo A.' },
      { data: '2027-01-07', privilegio: 'Volante', nome: 'Carlos da Silva' },
    ], vazias: 3, inicio: '2027-01-03', fim: '2027-01-10', totalDatas: 3,
  });
  assert.equal(pedidoDeImportacao('Você consegue inserir essas designações no sistema?'), true);
  assert.equal(pedidoDeImportacao('Quem está na escala do PDF?'), false);
});

test('a prévia exige escolhas ambíguas e impede sobrescrita, inclusive de atribuições legadas', t => {
  const antiga = process.env.JWT_SECRET;
  process.env.JWT_SECRET = 'segredo-local-dos-testes';
  t.after(() => {
    if (antiga === undefined) delete process.env.JWT_SECRET;
    else process.env.JWT_SECRET = antiga;
  });
  const data = '2027-01-03';
  const escala = { inicio: data, fim: data, totalDatas: 1, vazias: 1, vagas: [
    { data, privilegio: 'Volante', nome: 'Paulo A.' },
    { data, privilegio: 'Indicador Interno', nome: 'Felipe Gomes' },
    { data, privilegio: 'Indicador Externo', nome: 'Felipe Gomes' },
    { data: '2027-01-10', privilegio: 'Volante', nome: 'Felipe Gomes' },
  ] };
  const pessoa = (id, nome_completo, nome_chamado) => ({ id, nome_completo, nome_chamado, sexo: 'Masculino', data_batismo: '2020-01-01' });
  const estado = {
    reunioes: [{ id: 8, data, tipo: 'Fim de Semana', indicador_externo_id: 4 }],
    tipos: [{ id: 10, nome: 'Volante' }, { id: 11, nome: 'Indicador Interno' }, { id: 12, nome: 'Indicador Externo' }],
    pessoas: [pessoa(1, 'Paulo Azevedo', ' Paulo Az. '), pessoa(2, 'Paulo Araújo', 'Paulo Ar.'),
      { ...pessoa(3, 'Felipe Gomes', ' '), data_batismo: null }, pessoa(4, 'Antônio Silva', 'Toninho')],
    atribuicoes: [],
  };
  const previa = montarPreviaImportacao(escala, estado);
  assert.equal(previa.linhas[0].publicadorId, null);
  assert.deepEqual(previa.linhas[0].opcoes, [{ id: 2, nome: 'Paulo Ar.' }, { id: 1, nome: 'Paulo Az.' }]);
  assert.equal(previa.linhas[1].publicadorId, 3);
  assert.deepEqual(previa.linhas[1].opcoes, [{ id: 3, nome: 'Felipe' }]);
  assert.equal(previa.linhas[2].motivo, 'Conflito com designação existente.');
  assert.equal(previa.linhas[2].atual, 'Toninho');
  assert.equal(previa.linhas[3].motivo, 'Reunião ainda não cadastrada.');
  assert.equal(selecionarImportacao(previa, [{ id: 0, publicadorId: 4 }]), null);
  assert.equal(selecionarImportacao(previa, [{ id: 2, publicadorId: 3 }]), null);
  assert.deepEqual(selecionarImportacao(previa, [{ id: 0, publicadorId: 2 }, { id: 1, publicadorId: 3 }]).map(vaga => vaga.publicadorId), [2, 3]);
  const semCorrespondencia = montarPreviaImportacao({ ...escala, vagas: [{ data, privilegio: 'Volante', nome: 'Desconhecido' }] }, estado);
  assert.equal(semCorrespondencia.linhas[0].usarCatalogo, true);
  assert.equal(semCorrespondencia.linhas[0].publicadorId, null);
  assert.deepEqual(semCorrespondencia.catalogo[10], [
    { id: 3, nome: 'Felipe' }, { id: 2, nome: 'Paulo Ar.' }, { id: 1, nome: 'Paulo Az.' }, { id: 4, nome: 'Toninho' },
  ]);
  const sugestaoUnica = montarPreviaImportacao({ ...escala, vagas: [{ data, privilegio: 'Volante', nome: 'Felipe G.' }] }, estado);
  assert.equal(sugestaoUnica.linhas[0].publicadorId, 3);
  assert.equal(sugestaoUnica.linhas[0].revisarNome, true);

  const token = comprovanteImportacao(previa, 'conversa', 42);
  assert.equal(verificarImportacao(token, 'outra', 42), null);
  assert.equal(verificarImportacao(token, 'conversa', 43), null);
  const assinatura = verificarImportacao(token, 'conversa', 42);
  assert.equal(correspondeImportacao(previa, assinatura), true);
  const atualizada = montarPreviaImportacao(escala, { ...estado, atribuicoes: [{ reuniao_id: 8, tipo_id: 11, publicador_id: 3 }] });
  assert.equal(correspondeImportacao(atualizada, assinatura), false);
  assert.equal(atualizada.linhas[1].motivo, 'Já consta na escala.');
});

test('a prévia explica reuniões ausentes e canceladas pelas informações do calendário', () => {
  const datas = ['2027-03-11', '2027-03-18', '2027-03-25', '2027-03-26', '2027-04-01'];
  const escala = { vagas: datas.map(data => ({ data, privilegio: 'Volante', nome: 'Felipe' })) };
  const estado = {
    reunioes: [{ data: '2027-04-01', cancelado: true, motivo_cancelamento: 'Manutenção do salão.' }],
    tipos: [], pessoas: [], atribuicoes: [],
    calendario: {
      configs: new Map([['2027', { dia_meio_semana: 'Quinta-feira', dia_fim_semana: 'Domingo' }]]),
      events: [
        { data: '2027-03-15', tipo: 'Visita do Superintendente', nome: 'Visita' },
        { data: '2027-03-25', tipo: 'Celebração', nome: 'Celebração anual' },
      ],
    },
  };
  assert.deepEqual(montarPreviaImportacao(escala, estado).linhas.map(linha => linha.motivo), [
    'Reunião de meio de semana prevista no calendário e ainda não cadastrada.',
    'Sem reunião. Semana de visita: reunião transferida para terça-feira.',
    'Sem reunião. Celebração: Celebração anual',
    'Fora dos dias de reunião configurados (Quinta-feira e Domingo).',
    'Manutenção do salão.',
  ]);
});

test('a rota distingue prévia de confirmação, que exige comprovante', async () => {
  const conversaId = '00000000-0000-4000-8000-000000000001';
  const chamadas = [];
  const rota = loadRoute('../../app/api/admin/assistente/importar-privilegios/route.js', {
    Pool: class {}, getUserIdFromRequest: () => 42, getUserAccess: async () => ({ permissions: {} }), podeConsultar: () => true,
    resolverImportacao: async (_pool, id, user) => { chamadas.push(['prévia', id, user]); return { dados: {}, status: 200 }; },
    registrarImportacao: async (_pool, id, user, corpo) => { chamadas.push(['confirmar', id, user, corpo.comprovante]); return { dados: {}, status: 409 }; },
  });
  const enviar = corpo => rota.POST(new Request('http://localhost/api/admin/assistente/importar-privilegios', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(corpo),
  }));
  assert.equal((await enviar({ conversaId })).status, 200);
  assert.equal((await enviar({ conversaId, comprovante: 'inválido' })).status, 409);
  assert.deepEqual(chamadas, [['prévia', conversaId, 42], ['confirmar', conversaId, 42, 'inválido']]);
});
