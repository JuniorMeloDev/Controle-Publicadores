# Muse e permissões do aplicativo

O piloto aceita apenas a chave do super admin vinculado em `muse_piloto`. A autorização de cada consulta pertence ao servidor. Mensagens, textos de configuração do conector e respostas anteriores do Muse não concedem acesso.

## Funcionamento

- A operação `acesso` de `POST /api/muse/v1/consulta` recebe apenas `{"operacao":"acesso"}` com a chave no cabeçalho de autenticação. Retorna as consultas permitidas e as áreas de recusa que a chave pode acompanhar. As consultas de dados também retornam o acesso vigente.
- O servidor cruza o titular autenticado, as permissões da conta e as opções habilitadas para a chave. O cliente nunca escolhe o titular, o perfil nem a área de responsabilidade.
- O super admin e quem tem a permissão geral de gerenciar confirmações recebem as recusas de todas as áreas no sininho. Os demais responsáveis recebem as das áreas atribuídas no aplicativo. A leitura confere novamente a responsabilidade e a validade da designação.
- O agendamento periódico no Muse é independente da autorização. No piloto, a tarefa externa deve ser confirmada no Muse. A primeira leitura sem cursor não reenvia o histórico. Guardar o cursor por conta e conexão.

## Antes de liberar a outros publicadores

1. Substituir a chave única por conexões individuais com consentimento, expiração, revogação, limite e auditoria por titular. Manter o bloqueio atual até existir isolamento completo.
2. Aplicar `acessoMuse` com dados obtidos do banco. O acesso futuro de responsáveis a recusas não concede consultas gerais de designações, confirmações ou relatórios. Consultas pessoais exigem filtros de titular impostos pelo servidor.
3. Usar um único contrato de conector. Novas funções e mudanças de responsáveis devem valer pela configuração do aplicativo, sem exigir prompts individuais para habilitar recursos. Confirmar suporte da Meta ao fluxo de conexão e agendamento antes de prometer ativação automática.
4. Testar duas chaves simultâneas, troca e remoção de responsáveis, revogação de uma chave sem afetar a outra, isolamento dos avisos e tentativa de declarar outra identidade pelo cliente.

