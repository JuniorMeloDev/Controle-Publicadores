# Acompanhamento de territórios

## Como usar

Em **Designações → Serviço de Campo**, escolha o dirigente e os territórios da saída. Salvar já entrega os territórios. Para reservar somente o horário, deixe os territórios em branco. Nas saídas de dirigente único com distribuição por grupo, o dirigente responde pelo próprio grupo e os superintendentes pelos demais.

- **Agenda** mostra a situação em cada data, inclusive as saídas encerradas.
- **Territórios** mostra a situação atual e permite ordenar pela última conclusão.
- **Pendências** reúne resultados atrasados e trabalhos parciais. Os cartões no topo filtram os registros. Conclusões no mês usam a data de conclusão.
- **Histórico** permite consultar uma saída antiga e corrigir resultados registrados. Reabrir exige motivo e preserva os dados anteriores na auditoria. Uma transferência ou entrega posterior pode impedir a reabertura.
- **Revisão** reúne saídas sem entrega, designações avulsas e possíveis continuações. Uma transferência para a mesma pessoa pode representar continuidade legítima.

O responsável e o dirigente podem abrir **Pessoal → Meus territórios**. Cada um pode informar o resultado dos territórios sob sua responsabilidade. A API consulta a sessão e a entrega em aberto antes de aceitar a alteração. A tela pessoal não concede acesso à gestão das demais designações.

| Resultado | Efeito |
| --- | --- |
| Concluído | Encerra a entrega e preserva a data no histórico. |
| Parcial | Exige quadras ou descrição da pendência. Mantém o trabalho aberto e encerra os avisos de resultado. |
| Não trabalhado | Exige justificativa. Libera a entrega sem contar conclusão. Pendências herdadas continuam abertas. |

Existe uma única entrega aberta por território. Nas repetições e lotes, as próximas datas ficam reservadas. O encerramento da entrega anterior ativa a próxima reserva compatível. Se uma saída posterior chegar com a anterior ainda aberta, confira a aba Revisão e, se necessário, transfira a pendência na edição da saída.

## Revisar saídas antigas

Para uma saída sem vínculo, localize a data e confira o histórico do território antes de decidir.

1. Se souber o resultado, use **Informar resultado**.
2. As entregas antigas sem conflito já regularizadas aparecem em **Pendências**. Use **Enviar lembrete** para solicitar o retorno ao responsável, inclusive em transferências sem saída vinculada. Nenhum lembrete é enviado pela regularização.
3. Se o trabalho já estiver contabilizado em outro registro, use **Marcar como revisado** e registre a explicação. A revisão não cria conclusão nem apaga registros.

## Alertas

Em Configurações → Alertas, escolha o responsável em **Responsáveis por recusas e pelo serviço de campo**. A pessoa selecionada recebe avisos de pendências pelo sininho e por push. Essa escolha não altera as permissões de edição nem inclui o serviço de campo nas recusas por e-mail. Sem uma escolha individual, recebem os usuários com acesso a Designações e permissão para editar o serviço de campo.

Em **Regras da congregação → Serviço de campo**, as regras do sininho também valem para push. Os horários seguem o fuso de São Paulo.

| Destinatário | Padrão |
| --- | --- |
| Dirigente da saída | Aviso ao salvar uma saída de hoje ou futura. Inclui horário, local, territórios e mapas disponíveis. A troca de dirigente remove o aviso automático do anterior. |
| Publicadores dos grupos de sábado | Automação desativada. Ao ativar, escolha de 1 a 7 dias de antecedência. Cada grupo selecionado vê somente seus territórios e mapas. O botão de envio manual continua disponível. |
| Dirigente e responsável pela entrega | Sininho às 19h para saídas iniciadas antes das 19h. A partir das 8h do dia seguinte, lembrete diário no sininho e por push enquanto faltar o resultado. |
| Responsável pelo serviço de campo e super admin | Resumo diário a partir das 8h do dia seguinte, até a baixa, inclusive quando houver resultado parcial. Cada função tem seu próprio controle. |

Os dois intervalos de repetição aceitam de 1 a 30 dias. Uma pessoa que também dirige a saída recebe um único aviso de pendência para a mesma entrega, seguindo o intervalo da gestão. O resultado parcial encerra a cobrança pessoal de resultado, mas permanece no resumo da gestão. Conclusão ou devolução encerram a pendência. Uma transferência encerra a entrega antiga e o acompanhamento continua com a nova entrega. Saídas antigas regularizadas sem alerta automático não geram cobranças retroativas.

## Instalação e verificação

Em bancos que já possuem Serviço de Campo, aplique `scripts/sql/adicionar-transferencias-campo.sql` e depois `scripts/sql/adicionar-acompanhamento-campo.sql` antes de publicar a versão. A mudança é aditiva e idempotente. A migração completa `npm run migrate:field-service` também inclui esse arquivo.

Para outras bases, rode `node scripts/regularizar-entregas-campo.mjs` para conferir a prévia. A opção `--aplicar` registra somente entregas sem conflito, com auditoria. As outras ficam em Revisão.

O sininho calcula os avisos na consulta. O envio push em produção usa `/api/cron/territorios`, configurado no `vercel.json` para 11h UTC uma vez por dia (8h de Brasília). Depende do agendador, de `CRON_SECRET`, das chaves VAPID existentes e da inscrição do aparelho. O aviso ao dirigente e o lembrete manual solicitam push após a confirmação da transação, independentemente do agendador.

Execute `npm test` e `npm run verify:field-service`. As duas verificações de integração usam transações com reversão e não enviam notificações aos aparelhos.
