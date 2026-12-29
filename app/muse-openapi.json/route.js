const periodo = {
  inicio: { type: 'string', format: 'date' },
  fim: { type: 'string', format: 'date' },
};
const pessoa = { type: 'string', maxLength: 100, description: 'Nome ou apelido do publicador' };

function consulta(operacao, description, campos, obrigatorios = []) {
  return {
    type: 'object', description, additionalProperties: false,
    required: ['operacao', 'inicio', 'fim', ...obrigatorios],
    properties: { operacao: { type: 'string', enum: [operacao] }, ...periodo, ...campos },
  };
}

export async function GET(request) {
  const oneOf = [
    consulta('designacoes', 'Escala de até 63 dias. Máximo de 40 linhas. Preserve avisos de truncamento.', {
      pessoa, parte: { type: 'string', maxLength: 100 },
    }),
    consulta('confirmacoes', 'Confirmações a partir de hoje, até 63 dias. Máximo de 40 linhas.', {
      pessoa, estado: { type: 'string', enum: ['todas', 'pendentes', 'recusadas', 'confirmadas'] },
    }),
    consulta('assistencia', 'Assistência geral até hoje, intervalo máximo de 366 dias.', {
      tipo: { type: 'string', enum: ['Meio de Semana', 'Fim de Semana'] },
    }),
    consulta('horas', 'Horas agregadas. Use o primeiro e último dia dos meses consultados, até 366 dias.', {
      grupo: { type: 'string', enum: ['todos', 'regular', 'auxiliar', 'especial', 'anciao', 'servo_ministerial'] },
      modo: { type: 'string', enum: ['total', 'mensal'] },
    }, ['grupo', 'modo']),
  ];
  return Response.json({
    openapi: '3.0.3', info: { title: 'Consultas do piloto Muse', version: '1.0.0' },
    servers: [{ url: new URL(request.url).origin }],
    components: { securitySchemes: { chave: { type: 'http', scheme: 'bearer' } } },
    security: [{ chave: [] }],
    paths: { '/api/muse/v1/consulta': { post: {
      operationId: 'consultar', summary: 'Consultar dados em modo de leitura',
      description: 'Datas inclusivas em America/Sao_Paulo. Esclareça filtros ambíguos antes de consultar. Não descarte filtros.',
      requestBody: { required: true, content: { 'application/json': { schema: { oneOf } } } },
      responses: {
        200: { description: 'Resultado ou pedido de esclarecimento', content: { 'application/json': { schema: {
          type: 'object', properties: { operacao: { type: 'string' }, texto: { type: 'string' } },
        } } } },
        400: { description: 'Peça esclarecimento conforme o campo erro' },
        401: { description: 'Verifique a credencial no cofre' },
        403: { description: 'Consulta sem permissão' },
        429: { description: 'Limite de 30 consultas por minuto' },
        503: { description: 'Serviço indisponível' },
      },
    } } },
  });
}
