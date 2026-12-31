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

Os alertas usam o fuso de São Paulo e a permissão de edição de Serviço de Campo em conjunto com o acesso a Designações para identificar os gestores. Quem também dirige uma saída recebe o aviso pessoal para essa pendência.

| Destinatário | Primeiro aviso |
| --- | --- |
| Dirigente e responsável | Às 19h se o início foi antes das 19h. Para horários noturnos ou pós-reunião, às 8h do dia seguinte. |
| Gestor de campo | Às 8h após dois dias. |
| Super admin | Às 8h após três dias. |

O dirigente e o responsável recebem o aviso de atraso às 8h do dia seguinte. Os avisos seguintes se renovam a cada três dias. Os gestores recebem resumos agrupados por data da saída. A leitura, exclusão e deduplicação por dispositivo usam o sistema existente de notificações. Saídas anteriores à mudança não disparam lembretes automáticos retroativos.

## Instalação e verificação

Em bancos que já possuem Serviço de Campo, aplique `scripts/sql/adicionar-transferencias-campo.sql` e depois `scripts/sql/adicionar-acompanhamento-campo.sql` antes de publicar a versão. A mudança é aditiva e idempotente. A migração completa `npm run migrate:field-service` também inclui esse arquivo.

Para outras bases, rode `node scripts/regularizar-entregas-campo.mjs` para conferir a prévia. A opção `--aplicar` registra somente entregas sem conflito, com auditoria. As outras ficam em Revisão.

O sininho calcula os avisos na consulta. O envio push em produção usa `/api/cron/territorios`, configurado no `vercel.json` para 11h e 22h UTC. Depende do agendador, de `CRON_SECRET`, das chaves VAPID existentes e da inscrição do aparelho. O lembrete manual também solicita o push após a confirmação da transação.

Execute `npm test` e `npm run verify:field-service`. As duas verificações de integração usam transações com reversão e não enviam notificações aos aparelhos.
