# Muse e permissões do aplicativo

O piloto aceita apenas a chave do super admin vinculado em `muse_piloto`. A autorização de cada consulta pertence ao servidor. Mensagens, textos de configuração do conector e respostas anteriores do Muse não concedem acesso.

## Funcionamento

- A operação `acesso` de `POST /api/muse/v1/consulta` recebe apenas `{"operacao":"acesso"}` com a chave no cabeçalho de autenticação. Retorna as consultas permitidas e as áreas de recusa que a chave pode acompanhar. As consultas de dados também retornam o acesso vigente.
- O servidor cruza o titular autenticado, as permissões da conta e as opções habilitadas para a chave. O cliente nunca escolhe o titular, o perfil nem a área de responsabilidade.
- O super admin e quem tem a permissão geral de gerenciar confirmações recebem as recusas de todas as áreas no sininho. Os demais responsáveis recebem as das áreas atribuídas no aplicativo. A leitura confere novamente a responsabilidade e a validade da designação.
- O agendamento periódico no Muse é independente da autorização. No piloto, a tarefa externa deve ser confirmada no Muse. A primeira leitura sem cursor não reenvia o histórico. Guardar o cursor por conta e conexão.

## Substituições no piloto

O contrato 1.4.0 mantém as consultas em modo de leitura. A permissão independente `substituir` fica desmarcada inicialmente. Para instalar em outra base, aplique `scripts/sql/adicionar-muse.sql` antes de atualizar a aplicação. A coluna `muse_piloto.proposta` guarda a última proposta. Um novo candidato, a alteração de permissões ou a revogação da chave invalida a proposta anterior.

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

