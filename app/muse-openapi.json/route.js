const periodo = {
  inicio: { type: 'string', format: 'date' },
  fim: { type: 'string', format: 'date' },
};
const pessoa = { type: 'string', maxLength: 100, description: 'Nome ou apelido do publicador' };
const pagina = { type: 'integer', minimum: 1, default: 1, description: 'Até 200 registros por página. Continue com paginacao.proximaPagina e os mesmos filtros até o valor ser nulo.' };

function consulta(operacao, description, campos, obrigatorios = []) {
  return {
    type: 'object', description, additionalProperties: false,
    required: ['operacao', 'inicio', 'fim', ...obrigatorios],
    properties: { operacao: { type: 'string', enum: [operacao] }, ...periodo, ...campos },
  };
}

export async function GET(request) {
  const oneOf = [
    {
      type: 'object', additionalProperties: false, required: ['operacao'],
      description: 'Descobre as consultas e áreas da conta conectada. Envie somente operacao acesso. Não solicite ao usuário nome, perfil, área ou permissões.',
      properties: { operacao: { type: 'string', enum: ['acesso'] } },
    },
    consulta('designacoes', 'Escala de até 63 dias. Os nomes são agrupados por data, categoria e função.', {
      pessoa, pagina, parte: { type: 'string', maxLength: 100 },
    }),
    consulta('confirmacoes', 'Confirmações a partir de hoje, até 63 dias. Totais do período repetidos em cada página.', {
      pessoa, pagina, estado: { type: 'string', enum: ['todas', 'pendentes', 'recusadas', 'confirmadas'] },
    }),
    consulta('assistencia', 'Assistência geral até hoje, intervalo máximo de 366 dias.', {
      tipo: { type: 'string', enum: ['Meio de Semana', 'Fim de Semana'] },
    }),
    consulta('horas', 'Horas agregadas. Use o primeiro e último dia dos meses consultados, até 366 dias.', {
      grupo: { type: 'string', enum: ['todos', 'regular', 'auxiliar', 'especial', 'anciao', 'servo_ministerial'] },
      modo: { type: 'string', enum: ['total', 'mensal'] },
    }, ['grupo', 'modo']),
    {
      type: 'object', additionalProperties: false, required: ['operacao'],
      description: 'Recusas ainda ativas dos publicadores nas áreas autorizadas pelo sininho. Super admin recebe todas. Sem apos, inicializa sem histórico. Depois envie o cursor anterior em apos. Processe cada ID uma vez e repita enquanto temMais for verdadeiro. Não marque como lido.',
      properties: {
        operacao: { type: 'string', enum: ['avisos_recusas'] },
        apos: { type: 'string', pattern: '^(0|[1-9][0-9]{0,18})$' },
      },
    },
  ];
  return Response.json({
    openapi: '3.0.3', info: { title: 'Consultas do piloto Muse', version: '1.3.0' },
    servers: [{ url: new URL(request.url).origin }],
    components: { securitySchemes: { chave: { type: 'http', scheme: 'bearer' } } },
    security: [{ chave: [] }],
    paths: { '/api/muse/v1/consulta': { post: {
      operationId: 'consultar', summary: 'Consultar dados em modo de leitura',
      description: 'Ao conectar ou em caso de dúvida sobre permissões, consulte a operação acesso. Use sempre o acesso retornado pelo aplicativo, sem configurar perfis por conversa. Respeite o retorno 403. Datas inclusivas em America/Sao_Paulo. Esclareça filtros ambíguos e preserve os filtros.',
      requestBody: { required: true, content: { 'application/json': { schema: { oneOf } } } },
      responses: {
        200: { description: 'Resultado ou pedido de esclarecimento', content: { 'application/json': { schema: {
          type: 'object', properties: {
            operacao: { type: 'string' }, texto: { type: 'string' },
            acesso: { type: 'object', properties: {
              consultas: { type: 'array', items: { type: 'string' } },
              areasRecusas: { type: 'array', items: { type: 'string' } },
            } },
            cursor: { type: 'string' }, temMais: { type: 'boolean' },
            avisos: { type: 'array', items: { type: 'object', properties: {
              id: { type: 'string' }, criadoEm: { type: 'string', format: 'date-time' },
              area: { type: 'string' }, publicador: { type: 'string' }, parte: { type: 'string' },
              data: { type: 'string', format: 'date' }, urgente: { type: 'boolean' },
            } } },
            paginacao: { type: 'object', properties: {
              pagina: { type: 'integer' }, paginas: { type: 'integer' }, total: { type: 'integer' },
              proximaPagina: { type: 'integer', nullable: true },
            } },
          },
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
