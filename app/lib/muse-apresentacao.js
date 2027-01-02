const exemplos = {
  visao_geral: [
    ['Reuniões', 'Posso resumir as partes e a duração de cada uma, informar a leitura bíblica, o tema do discurso e os cancelamentos.', 'Quais são as partes da reunião desta semana?'],
    ['Eventos especiais', 'Posso conferir as datas de assembleias, congressos, visitas e outros eventos.', 'Quando será a próxima assembleia?'],
    ['Mural', 'Posso consultar anúncios, saídas publicadas e materiais disponíveis para você.', 'Tem algum anúncio novo para o meu grupo?'],
  ],
  campo_fim_de_semana: [
    ['Serviço de campo', 'Posso conferir as saídas de sábado e domingo do seu grupo e as gerais, com horário, local, dirigente, territórios e mapas disponíveis.', 'Vai ter campo no sábado? Quem dirige e qual é o mapa?'],
  ],
  minhas_designacoes: [
    ['Suas designações', 'Posso consultar suas partes e ver quais você confirmou, recusou ou ainda precisa responder.', 'Qual é minha próxima designação?'],
  ],
  meus_relatorios: [
    ['Seus relatórios', 'Posso consultar seus registros mensais de serviço de campo, incluindo horas e estudos bíblicos.', 'Quantas horas relatei no mês passado?'],
  ],
  meus_territorios: [
    ['Seus territórios', 'Posso conferir as entregas em aberto, as datas e a situação de cada uma.', 'Tenho algum território pendente?'],
  ],
  meu_cadastro: [
    ['Seu cadastro', 'Posso conferir seu nome, apelido e grupo.', 'Qual é o meu grupo?'],
  ],
  designacoes: [['Escala da congregação', 'Posso consultar as designações por data, parte ou publicador.', 'Quem está na escala desta semana?']],
  confirmacoes: [['Confirmações', 'Posso conferir confirmações, recusas e pendências de hoje em diante.', 'Quais partes ainda aguardam resposta nesta semana?']],
  assistencia: [['Assistência', 'Posso consultar os totais de assistência das reuniões.', 'Qual foi a assistência do mês passado?']],
  consultar_presencas: [['Presenças', 'Posso consultar os nomes dos presentes por data.', 'Quem esteve na reunião de ontem?']],
  horas: [['Horas de serviço', 'Posso consultar totais por grupo, sem nomes.', 'Quantas horas os pioneiros regulares relataram no mês passado?']],
  agenda_campo: [['Agenda de campo', 'Posso consultar saídas, dirigentes, territórios e regras de distribuição.', 'Quem dirige as saídas desta semana?']],
  territorios_campo: [['Territórios da congregação', 'Posso consultar situação, pendências, reservas e histórico.', 'Quais territórios estão disponíveis?']],
  mapas_territorios: [['Mapas', 'Posso buscar os links dos mapas por número de território.', 'Pode me mostrar o mapa do território 12?']],
  avisos_recusas: [['Avisos de recusas', 'Posso consultar novas recusas destinadas à sua conta a partir do início do acompanhamento.', 'Há novas recusas para mim?']],
};

export function apresentarAcesso(consultas) {
  const itens = Object.entries(exemplos)
    .filter(([op]) => consultas.includes(op))
    .flatMap(([, lista]) => lista)
    .map(([titulo, resumo, pergunta]) => '• ' + titulo + ' — ' + resumo + '\n  “' + pergunta + '”');
  return [
    '✅ Controle de Publicadores conectado! Posso consultar informações, sem alterar dados.',
    ...itens,
    'O que você gostaria de consultar primeiro?',
  ].join('\n\n');
}
