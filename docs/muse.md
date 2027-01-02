# Muse e permissões do aplicativo

O piloto aceita apenas a chave do super admin vinculado em `muse_piloto`. A autorização de cada consulta pertence ao servidor. Mensagens, textos de configuração do conector e respostas anteriores do Muse não concedem acesso.

## Conexão individual por MCP

Aplique `scripts/sql/adicionar-muse-mcp.sql` após a migração dos setores. Publique o aplicativo com `APP_URL` apontando para a origem HTTPS pública. O conector usa Streamable HTTP em `/api/mcp` e descoberta OAuth em `/.well-known/oauth-protected-resource/api/mcp` e `/.well-known/oauth-authorization-server`.

1. Em **Minhas configurações → Muse**, ative um perfil com pelo menos uma consulta disponível e toque em **Copiar mensagem para o Muse**.
2. Cole no Muse e siga o link de autorização. Confira o domínio do aplicativo, a conta e as consultas antes de aprovar. O texto copiado é público e não identifica a conta.
3. Volte ao Muse e peça para testar o acesso. No aplicativo, use **Verificar conexão**. A autorização individual não vence automaticamente. O super admin pode encerrá-la em **Perfis por setor → Conexões individuais**. Para impedir nova autorização, remova a pessoa dos perfis. Cada conta mantém uma conexão por vez. **Desconectar** revoga o acesso e preserva os perfis.

O MCP oferece designações, confirmações, assistência, presenças por nome, horas, agenda de campo, territórios, mapas e avisos de recusas, conforme a conta. Edições, PDFs e sugestões de escala continuam exclusivas do piloto. A autorização acompanha os perfis ativos e as permissões atuais do aplicativo.

O registro aceita um cliente público com uma URL de retorno HTTPS e PKCE S256. OAuth e MCP aceitam por padrão `https://agent.meta.ai`, `https://muse.ai` e `https://www.muse.ai`. A variável `MUSE_CALLBACK_ORIGINS` substitui essa lista. Se estiver configurada, inclua `https://agent.meta.ai` entre as origens exatas, separadas por vírgula e sem barra final.

## Funcionamento do piloto OpenAPI

A chave do super admin permanece válida até a revogação. Para manter a chave ativa de uma instalação anterior sem prazo, aplique `scripts/sql/muse-chave-sem-vencimento.sql`. Chaves vencidas ou revogadas permanecem inválidas.

- A operação `acesso` de `POST /api/muse/v1/consulta` recebe apenas `{"operacao":"acesso"}` com a chave no cabeçalho de autenticação. Retorna as consultas permitidas e as áreas de recusa que a chave pode acompanhar. As consultas de dados também retornam o acesso vigente.
- O servidor cruza o titular autenticado, as permissões da conta e as opções habilitadas para a chave. O cliente nunca escolhe o titular, o perfil nem a área de responsabilidade.
- O super admin e quem tem a permissão geral de gerenciar confirmações recebem as recusas de todas as áreas no sininho. Os demais responsáveis recebem as das áreas atribuídas no aplicativo. A leitura confere novamente a responsabilidade e a validade da designação.
- O agendamento periódico no Muse é independente da autorização. No piloto, a tarefa externa deve ser confirmada no Muse. A primeira leitura sem cursor não reenvia o histórico. Guardar o cursor por conta e conexão.

## Acessos ao Muse

Os códigos de setor não vencem. Renovar o código impede novas ativações com o anterior e preserva as conexões existentes. O código OAuth de uso único para concluir o login dura cinco minutos. A credencial individual emitida em seguida não vence.

Em **Perfis por setor → Criar perfil → Usar modelo Publicador**, o modelo seleciona seis consultas básicas. É possível desmarcar qualquer uma antes de salvar. A identidade vem da autorização OAuth. Nenhuma dessas ferramentas aceita nome ou identificador de outra conta.

- `visao_geral` mostra até seis próximas reuniões em 90 dias, partes, leitura bíblica, temas, cancelamentos da semana, seis próximos eventos e mural geral ou do grupo. Não inclui avisos exclusivos de anciãos ou servos nem confirma leituras.
- `campo_fim_de_semana` mostra saídas de sábado e domingo do grupo da conta e saídas gerais, com horário, local, dirigente e mapas disponíveis. Sem datas, considera o fim de semana atual ou o próximo.
- `meu_cadastro` mostra nome, apelido e grupo.
- `minhas_designacoes` mostra as partes e respostas da conta nos próximos 30 dias ou no intervalo informado de até 63 dias.
- `meus_relatorios` mostra os relatórios mensais de um ano de serviço ou dos dois mais recentes com registros, sem observações.
- `meus_territorios` mostra número, data e situação das entregas abertas na área pessoal.

O modelo substitui a seleção do perfil em edição. Outros perfis ativos da mesma conta continuam concedendo suas próprias permissões.

Para habilitar perfis por setor em outra base, aplique `scripts/sql/adicionar-muse-setores.sql` depois de `scripts/sql/adicionar-muse.sql`. Em **Configurações → Integrações → Muse → Perfis por setor**, o titular cria um perfil, marca os recursos e seleciona as contas autorizadas. Copie o convite ao gerar o código. O banco guarda apenas o hash. Renovar invalida o código anterior e preserva os vínculos já ativados.

Cada pessoa entra em **Minhas configurações → Muse** e ativa o código. A prévia reúne os recursos dos perfis ativados que a conta pode usar no aplicativo. Desmarcar uma pessoa e salvar remove o vínculo com aquele setor. A ativação não gera credenciais externas nem conecta o Muse. O planejamento da aba **Por pessoa** permanece separado dos perfis.

Em Configurações → Integrações → Muse → Por pessoa, o titular pesquisa por nome ou apelido e salva um planejamento por pessoa. A seleção é armazenada em `muse_acessos_planejados`. Salvar ou limpar o planejamento não cria uma conexão, não envia convites e não modifica a chave do piloto. A API administrativa rejeita edições concorrentes da mesma revisão.

As opções dependem das permissões do aplicativo e das áreas atribuídas em Alertas. Receber recusas não autoriza sugerir nem gravar trocas. A opção de confirmar trocas inclui a de sugerir na mesma área. A prévia considera apenas recursos ainda disponíveis. Antes de abrir o piloto, será necessário habilitar autenticação individual, consentimento por conta e revogação por conexão. O servidor deve continuar validando as permissões sem depender de instruções pessoais ao Muse.

Com avisos e substituições habilitados, `avisos_recusas` consulta o Assistente para as áreas de `areasSugestao`, em lotes de até três registros. O campo opcional `substituicao` informa alternativas, eventual requisito da parte e exceção de intervalo. Uma falha na seleção preserva o aviso sem sugerir nomes. Apenas `areasTroca` permite preparar e confirmar uma alteração.

## Cadastro de discursos públicos

Em **Configurações → Integrações → Muse**, habilite **Registrar discursos públicos após confirmação** e atualize o conector a partir de `/muse-openapi.json`. A ação `prepararDiscursoPublico` recebe a data da reunião de fim de semana e o nome do orador. O tema pode ser informado pelo título ou pelo número cadastrado. Cântico, congregação do orador e presidente são opcionais. Para o presidente, informe o nome completo ou apelido cadastrado.

Mostre os dados retornados pela prévia e aguarde a confirmação em nova mensagem antes de chamar `confirmarDiscursoPublico` com `propostaId` e `confirmar: true`. A prévia vale por 15 minutos. A reunião precisa estar ativa e o cadastro exige uma vaga livre na escala de Discursos Públicos.

## Substituições no piloto

O contrato 1.17.2 mantém as consultas em modo de leitura. A permissão independente `substituir` fica desmarcada inicialmente. Para instalar em outra base, aplique `scripts/sql/adicionar-muse.sql` antes de atualizar a aplicação. A coluna `muse_piloto.proposta` guarda a última proposta. Um novo candidato, a alteração de permissões ou a revogação da chave invalida a proposta anterior.

Para recomendar nomes, chame `POST /api/muse/v1/substituicoes/sugerir` com o aviso ou a identificação da designação. Apresente o requisito e apenas os nomes retornados em `alternativas`. Essa consulta usa os mesmos critérios do assistente e preserva a prévia pendente. Estar livre na agenda não comprova que o publicador pode fazer a parte.

Em Configurações → Integrações → Muse, habilite **Alterar escala** apenas para uma chave de confiança. Atualize o conector a partir de `/muse-openapi.json` preservando a chave, as tarefas e o cursor. A operação `acesso` informa as ações habilitadas em `acesso.acoes`.

1. A pedido do titular, o conector chama `POST /api/muse/v1/substituicoes/preparar` com `recusaId` ou com `data`, `pessoa` e `parte`. A data deve ser de hoje ou futura. O campo opcional `alternativas: true` lista candidatos. Para escolher um deles, envie a identificação da designação e `substituto` em nova prévia.
2. Mostre o titular anterior, substituto, data, parte, área e eventual exceção ao intervalo. Solicite uma nova confirmação explícita. A prévia vale por 15 minutos e não altera a escala.
3. Após aprovação, `POST /api/muse/v1/substituicoes/confirmar` recebe somente `propostaId`, `confirmar: true` e, se necessário, `autorizarExcecao: true`. O servidor revalida a proposta e executa a troca e auditoria na mesma transação. Em caso de conflito, peça nova prévia e aprovação. Uma repetição da última confirmação não reaplica a troca.

O servidor identifica a chave e confere os dados da proposta. A confirmação humana na conversa depende do conector. Quem tiver a chave com essa permissão pode executar as duas chamadas. Exija aprovação para a ação de confirmar no Muse e mantenha os agendamentos restritos à leitura. Não habilite a escrita se não puder exigir a aprovação. A troca não envia um convite ou e-mail por conta própria.

## Antes de liberar a outros publicadores

1. Substituir a chave única por conexões individuais com consentimento, expiração, revogação, limite e auditoria por titular. Manter o bloqueio atual até existir isolamento completo.
2. Aplicar `acessoMuse` com dados obtidos do banco. O acesso futuro de responsáveis a recusas não concede consultas gerais de designações, confirmações ou relatórios. Consultas pessoais exigem filtros de titular impostos pelo servidor.
3. Usar um único contrato de conector. Novas funções e mudanças de responsáveis devem valer pela configuração do aplicativo, sem exigir prompts individuais para habilitar recursos. Confirmar suporte da Meta ao fluxo de conexão e agendamento antes de prometer ativação automática.
4. Testar duas chaves simultâneas, troca e remoção de responsáveis, revogação de uma chave sem afetar a outra, isolamento dos avisos e tentativa de declarar outra identidade pelo cliente.


## Agenda de serviço de campo

A permissão independente `agenda_campo` vem desmarcada. Marque **Agenda de serviço de campo — saídas, dirigentes e territórios** em Configurações → Integrações → Muse e salve as permissões da chave. No planejamento de outros perfis, a opção depende das permissões do Assistente e de Designações, como a consulta interna da agenda de campo.

O POST de consulta recebe `{"operacao":"agenda_campo","inicio":"2030-01-07","fim":"2030-01-13"}` e aceita o filtro opcional `dirigente`, com nome ou apelido, e `pagina`. O período inclusivo é de até 63 dias e pode ser passado ou futuro. A resposta traz `texto` em tabela com data, horário, tipo da saída, local, dirigente e território, além de `acesso` e `paginacao` com até 200 saídas por página; continue com `paginacao.proximaPagina` e os mesmos filtros até o valor ser nulo.

A consulta inclui apenas saídas salvas. O campo `saidas` traz o ID de cada saída para a edição. Observações, dados de moradores e detalhes de revisitas ficam fora da resposta.

### Mapas dos territórios

Habilite **Consultar mapas dos territórios** nas permissões do Muse e salve. A permissão independente `mapas_territorios` libera apenas a consulta dos links já cadastrados. Quem receber o link compartilhável poderá visualizar o mapa. Desativar a consulta mantém os links enviados anteriormente.

Para “JJ, me mande os mapas dos territórios 15 e 16”, use `POST /api/muse/v1/consulta` com `{"operacao":"mapas_territorios","numeros":[15,16]}`. Consulte até 20 números por vez. A resposta traz o cartão do aplicativo e a localização do Google Maps quando disponíveis. O cartão requer o endereço HTTPS em `APP_URL`. O registro de progresso continua sujeito às permissões do aplicativo.

Para “JJ, envie os mapas da saída de amanhã”, habilite também `agenda_campo`. Consulte a agenda e identifique a saída pelo horário ou dirigente em caso de dúvida. Use `{"operacao":"mapas_territorios","saidaId":42}` com o ID retornado. O aplicativo monta a mensagem com data, horário, dirigente, grupos, modalidade e distribuição dos mapas. Os grupos sem território mantêm a indicação “Territórios a definir”. Observações internas, referências e histórico de trabalho ficam fora do texto.

Para consultar as regras vigentes e os números dos territórios vinculados a cada grupo, envie `incluirDistribuicao: true` na consulta `agenda_campo`. A resposta inclui `distribuicao` mesmo quando a agenda está vazia. As regras são editadas em **Designações → Serviço de Campo → Regras** e são as mesmas usadas pelo Assistente.

Desde a versão 1.17.2, quando há links em `mapas_territorios`, o campo `formato` indica `bloco_codigo`. A JJ deve apresentar `texto` em um único bloco de código copiável sem linguagem, com os links e asteriscos literais. Copie o conteúdo do bloco e cole na conversa de destino para usar a formatação do WhatsApp. As respostas sem links usam `texto_simples`. A exibição final depende do cliente. O compartilhamento manual do aplicativo continua usando o texto original.

### Criar, alterar e excluir saídas

Em **Configurações → Integrações → Muse**, marque **Editar agenda de campo** e salve. A opção `editar_campo` inclui a consulta `agenda_campo`. A chave existente continua válida. No planejamento de outros perfis, a edição também exige acesso a Editar Serviço de Campo. O piloto continua fechado.

1. Para criar, chame `POST /api/muse/v1/campo/preparar` com, por exemplo, `{"acao":"criar","data":"2030-01-10","horario":"09:00","modalidade":"territorio","dirigente":"Ana Silva","territorios":[20],"semanas":2}`. A repetição inclui a primeira data e aceita até 12 semanas. Ao incluir territórios, informe o dirigente. O local é opcional. O dirigente pode ser qualquer publicador cadastrado, inclusive aos sábados.

Para sugerir territórios por grupo em uma saída de fim de semana, envie `sugerirPorGrupo: true` e omita as listas de territórios. Se os grupos forem omitidos, entram os grupos ativos. O aplicativo respeita o mapa, o período, as reservas, as entregas abertas, a prioridade e o intervalo salvo. O número na regra do dia indica quantos territórios serão sugeridos por grupo. Para uma distribuição informada pelo usuário, envie `territoriosPorGrupo: [{"grupo":"Grupo Alfa","territorios":[20]}]`. Mostre a distribuição e os avisos retornados antes de pedir confirmação.

Depois de publicar esta alteração, reimporte o OpenAPI 1.19.0 e atualize as instruções do JJ em **Configurações → Integrações → Muse**.
2. Para alterar ou excluir, consulte a agenda e identifique a saída pelo ID. Se houver dúvida, pergunte. Envie ao mesmo endpoint `{"acao":"alterar","id":42,"horario":"10:00"}` ou `{"acao":"excluir","id":42}`. Campos omitidos são preservados. Use nomes para local, dirigente e grupos, e números para territórios. A exclusão é definitiva e afeta só a data selecionada.
3. Mostre a prévia completa. Após nova mensagem explícita de aprovação, envie `propostaId` e `confirmar: true` a `POST /api/muse/v1/campo/confirmar`. Cada prévia vale 15 minutos e substitui a anterior. Se os dados mudarem, faça nova prévia. Apenas `confirmada: true` indica sucesso.

As operações são para hoje ou datas futuras. Salvar uma saída com território registra a entrega automaticamente. Nas repetições, as próximas reservas aguardam a entrega anterior. Confira o responsável de cada território na prévia. É possível ajustar entregas sem progresso. Resultados e transferências ficam protegidos. Faça mudanças na distribuição por grupo no aplicativo.

### Acompanhamento pelo JJ

Depois de publicar, atualize o esquema do JJ com `/muse-openapi.json` e copie as instruções atuais em Configurações → Integrações → Muse. Habilite `territorios_campo` para consultar. A chave pode receber separadamente `registrar_resultado_campo`, `transferir_campo` e `lembrar_campo`. Confira as permissões efetivas em `acesso.territorios`.

Use `POST /api/muse/v1/consulta` com `{"operacao":"territorios_campo","visao":"situacao","numero":14}` para saber como está o território agora. Para entender por que voltou a aparecer, consulte também `historico` pelo número e compare as datas das entregas. Uma conclusão anterior permanece registrada quando há nova designação.

As demais visões são `pendencias`, `atrasados`, `parciais`, `disponiveis` (sem histórico primeiro, depois da conclusão mais antiga à mais recente), `reservados` e `revisao`. Revisão indica registros para conferência e pode incluir entregas que já constam das pendências. Filtre por `responsavel` ou `numero`. Histórico, reservas e revisão aceitam `inicio` e `fim` inclusivos. Siga `paginacao.proximaPagina` até o fim, com os mesmos filtros.

Para alterar uma entrega aberta, consulte a situação e envie a ação a `POST /api/muse/v1/territorios/preparar`.

- `{"acao":"resultado","numero":14,"resultado":"parcial","observacoes":"Faltam as quadras 3 e 4"}`. Aceita também `concluido` e `nao_trabalhado`. Parcial e não trabalhado exigem explicação.
- `{"acao":"transferir","numero":21,"responsavel":"Ana Silva"}` preserva o progresso. Resultado e transferência usam a data de hoje quando `data` é omitida.
- `{"acao":"lembrar","numero":14}` solicita um lembrete pelo aplicativo. Use `{"acao":"lembrar","todos":true}` somente para pedido explícito de todos os atrasados. O lote ignora entregas com lembrete manual no dia e aceita até 100 entregas.

Mostre a prévia inteira, incluindo os destinatários. Aguarde uma nova mensagem de aprovação explícita antes de enviar `propostaId` e `confirmar: true` a `POST /api/muse/v1/territorios/confirmar`. Nunca confirme em automações. A prévia dura 15 minutos. Se a entrega ou o lote mudar, solicite nova aprovação. O registro do lembrete no aplicativo não garante que o aparelho recebeu a notificação.

## PDFs de designações

A permissão `pdf_designacoes` é independente e vem desmarcada. Para o piloto, marque **Gerar PDFs das escalas** e salve as permissões da chave. Na atualização do conector, preserve a credencial e o cursor do sininho.

O POST de consulta recebe `{"operacao":"pdf_designacoes","area":"vida_ministerio","inicio":"2030-01-07","fim":"2030-01-13"}`. Também aceita `privilegios_mecanicos`, `limpeza` e `servico_campo`. O período inclusivo é de até 31 dias. A resposta contém as datas com escalas salvas, `download` e `expiraEm`. Sem escalas disponíveis, retorna 404.

Para “JJ, gere o PDF do serviço de campo de janeiro de 2030”, envie `{"operacao":"pdf_designacoes","area":"servico_campo","inicio":"2030-01-01","fim":"2030-01-31"}`. O documento usa o modelo **Dirigentes do Serviço de Campo** do aplicativo, com as saídas salvas no período. Se o intervalo cruzar dois meses, cada mês começa em uma página nova. O PDF inclui o nome do local, sem links de mapas ou observações internas.

O servidor gera o documento com os dados vigentes ao baixar. A URL usa APP_URL em HTTPS e uma assinatura vinculada à chave ativa. Quem tiver o link pode baixar durante até 10 minutos, sem login. Não compartilhe o link em grupos. Revogar a chave ou retirar a permissão bloqueia novos downloads. A API não armazena cópias dos PDFs.

## Prévia e gravação de Vida e Ministério

A consulta `designacoes` lista atribuições salvas. Para montar uma escala use a permissão independente **Sugerir a escala de Vida e Ministério** e envie `{"operacao":"sugerir_vida_ministerio","inicio":"2027-02-01","fim":"2027-02-28"}`. O intervalo é de até 31 dias. A simulação usa o programa importado, mantém as atribuições existentes e aplica o rodízio e as regras do Assistente. Exclui das novas sugestões quem já tem privilégio mecânico na mesma reunião. A consulta retorna texto e datas sem gravar designações. Cada sugestão inclui até três designações de Vida e Ministério já salvas com data anterior à reunião sugerida, da mais recente à mais antiga. Envie uma mensagem por reunião. Preserve a formatação do WhatsApp com `📅 *Reunião de DD/MM/AAAA*`, `🔹 *Parte — Nome*` e `📋 _Últimas designações_`. Separe esses blocos e as pessoas com uma linha em branco. Deixe uma linha em branco antes do histórico e inicie cada registro em uma nova linha com a data. Mantenha os históricos individuais nas duplas e peça uma única confirmação depois de mostrar o período inteiro.

A permissão adicional **Gravar as sugestões de Vida e Ministério** (`gravar_vida_ministerio`) habilita `confirmarEscalaVidaMinisterio`. Quando houver sugestões, a prévia inclui `propostaId` e `expiraEm`. Apresente a escala inteira e aguarde uma nova mensagem explícita do titular. Nunca grave em tarefas agendadas. A API valida a proposta e a credencial. A verificação da mensagem humana depende do Muse.

Em até 15 minutos, envie `propostaId` e `confirmar: true` por POST para `/api/muse/v1/vida-ministerio/confirmar`. A última proposta substitui a anterior, inclusive entre escalas e trocas individuais. A API recalcula a escala, verifica a assinatura e grava apenas as vagas sugeridas. O total conta sugestões, sem somar comentários e cântico vinculados à presidência. Em conflito, obtenha nova prévia e nova aprovação. Repetir a última confirmação não duplica registros.

## Registro de presenças

Marque **Consultar os nomes dos publicadores presentes em uma reunião** nas permissões da chave do Muse. Para “quem esteve presente na reunião de hoje?”, use `POST /api/muse/v1/consulta` com `{"operacao":"consultar_presencas","data":"2027-01-06"}`, substituindo a data pela data local da reunião. O filtro `tipo` aceita `Meio de Semana` ou `Fim de Semana`. A consulta lista os publicadores com presença registrada, por modalidade. Um total de assistência sem registros individuais não fornece os nomes.

A permissão independente `registrar_presencas` vem desmarcada. O planejamento de outros perfis requer a página Reuniões e a ação Editar Reuniões e Assistência. O piloto continua restrito ao titular.

### Chamada pelo celular

Para “registrar a assistência de hoje”, use `abrirListaPresencas` com a data local em `POST /api/muse/v1/presencas/abrir`. Envie o link retornado. Ele usa o endereço HTTPS de `APP_URL` e abre a tela existente em modo compacto, com login e permissões do aplicativo. O link não contém a chave e não grava dados.

Marque Presencial ou Zoom e toque de novo para desmarcar. Informe os visitantes por modalidade. O rascunho fica no navegador por usuário e reunião. Ao confirmar **Finalizar**, todos os publicadores sem marcação contam como ausentes, inclusive os ocultos pelos filtros. Se os dados da reunião mudarem, confira as alterações antes de recarregar.

### Lançamentos pelo chat

1. Envie a data e até 200 pessoas em `POST /api/muse/v1/presencas/preparar`. Cada item de `pessoas` exige `nome` e `modalidade` (Presencial ou Zoom). Use somente pessoas indicadas pelo titular.
2. Esclareça nomes ambíguos, modalidades conflitantes ou datas sem reunião ativa. Confira a lista completa com o titular. A última proposta de qualquer operação substitui a anterior e vale por 15 minutos.
3. Só após nova mensagem de aprovação, envie `propostaId` e `confirmar: true` em `POST /api/muse/v1/presencas/confirmar`. Exija aprovação da ação no Muse. A API verifica a chave e a proposta, sem acesso à conversa.

A gravação de publicadores acrescenta apenas presenças novas, sem apagar nomes ou mudar modalidades. Sem o campo `visitantes`, as contagens permanecem inalteradas. Só o salvamento da lista completa na tela de Reuniões conclui o lançamento para o fluxo de alertas de faltas. Os relatórios que usam presenças individuais já refletem registros parciais.

### Visitantes

Marque **Registrar visitantes presenciais e pelo Zoom**. A permissão `registrar_visitantes` funciona sozinha ou em conjunto com `registrar_presencas`. Confira `acesso.registros`. Use as mesmas operações de prévia e confirmação, sem informar nomes de visitantes.

- Para definir quantidades, envie `{"data":"2030-01-09","visitantes":{"modo":"total","presencial":8,"zoom":3}}`.
- Para somar dois visitantes presenciais, envie `{"data":"2030-01-09","visitantes":{"modo":"acrescentar","presencial":2}}`. O Zoom será mantido.
- Para zerar uma modalidade, use `total` com zero explícito. Em caso de dúvida, pergunte a modalidade e se a quantidade é o total ou um acréscimo.

Apresente `visitantes.anterior` e `visitantes.depois` antes de confirmar. O campo `total` na raiz conta só os novos publicadores. Uma prévia mista salva as duas alterações na mesma transação. Repetir a confirmação da mesma proposta não soma novamente.
