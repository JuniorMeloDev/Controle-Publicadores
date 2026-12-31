# Programação e histórico de campo

## Pelo Assistente

Para consultar o histórico de um território, pergunte “Quando o território 21 foi trabalhado pela última vez?” ou “Mostre as três últimas conclusões do território 21”.

Para consultar as saídas salvas, envie “Consulte a agenda de campo deste mês”. Para criar novas saídas, envie “Monte a programação de campo do próximo mês” ou “Cadastre uma consideração de campo na próxima terça com Paulo César às 09:00 e território 20”. Confira as saídas, selecione as que deseja criar e clique em **Salvar na agenda**.

Os horários e dirigentes padrão da sua conta podem ser configurados em uma mensagem no Assistente. O último valor de cada dia ou do intervalo substitui o valor anterior dessa configuração.

```text
Adicione regras para Serviço de Campo:
Terça: 09:00 | Paulo César | 1
Quarta: 09:00 | Fabrício | 1
Quinta: 09:00 | Ives | 1
Sexta: inativa
Sábado: 09:00
Intervalo mínimo: 10
```

Os horários acima são exemplos. Cada linha de dia aceita horário, nome e quantidade de territórios, separados por barras verticais. Sem horários salvos, inclua na solicitação um horário para aquela prévia. A sexta fica inativa por padrão e pode ser ativada como saída de cartas com a regra “Sexta: 15:00 | nome do dirigente”. As demais orientações em texto livre continuam disponíveis ao Assistente para rascunhos e recomendações.

A prévia de sábado reúne os grupos ativos, sugere territórios vinculados a cada grupo no mapa e permite escolher qualquer publicador cadastrado como dirigente único. Durante a semana, o Assistente sugere territórios configurados para uso durante a semana ou em ambos os períodos, inclusive quando estão vinculados a um grupo. A prévia tenta distribuir as sugestões pelas semanas do mês, mantendo a opção cronológica quando ela consegue preencher mais vagas. Territórios podem ser usados mais de uma vez no mês, respeitando pelo menos 10 dias desde a última conclusão e entre datas já reservadas. Entregas pendentes ficam disponíveis para continuação pelo fluxo de transferências. A agenda existente e o histórico são preservados.

Em **Designações → Serviço de Campo**:

- **Cancelar designação sem trabalho:** no Histórico, encontre a entrega pendente e clique em “Cancelar designação”. A confirmação retira a entrega e as transferências vinculadas do Histórico, remove o território das saídas correspondentes e o libera para a programação. As outras designações dessas saídas são preservadas. Uma conclusão, um resultado parcial ou quadras trabalhadas impedem o cancelamento. A ação fica registrada na auditoria.

- **Transferir território pendente:** no Histórico ou em Territórios, use “Transferir território/pendência”, escolha o novo responsável e a data. A entrega anterior fica marcada como transferida, sem conclusão, e uma nova entrega recebe as observações do que falta trabalhar. Na próxima saída também é possível selecionar o território e marcar “Registrar entrega”, confirmando a transferência de cada pendência. Ao registrar resultados sem uma entrega prévia, confirme a transferência para registrar a continuação. Planejar uma saída sem registrar a entrega não muda o responsável atual. Cada transferência preserva o vínculo com a entrega anterior e os resultados parciais; só uma conclusão real atualiza a última data concluída. Transferências também aparecem no PDF do histórico, e as orientações de continuação acompanham o compartilhamento da saída. A migração `adicionar-transferencias-campo.sql` é incluída em `npm run migrate:field-service`.

- **Dirigente Único:** nas saídas de fim de semana, a opção vem marcada. Um dirigente faz a consideração para os grupos participantes, mas cada grupo recebe seus próprios territórios na saída. É possível salvar a agenda com os territórios a definir e editar cada data no dia da saída para distribuí-los. O mesmo território não pode ficar com dois grupos na mesma saída. Territórios sem grupo no mapa continuam genéricos; os já vinculados só podem ser atribuídos ao grupo responsável. Desmarque a opção para cadastrar saídas separadas, cada uma com seu dirigente. A divisão aparece na agenda, no compartilhamento/PDF da saída e no PDF mensal. Execute `npm run migrate:field-service` para adicionar os campos de armazenamento; a migração é repetível.

- **Grupos no fim de semana:** territórios sem grupo responsável no mapa ficam disponíveis para qualquer grupo, tanto na edição da saída quanto nas sugestões automáticas. Ao definir o grupo responsável no mapa, o território passa a ficar disponível no fim de semana apenas para saídas que incluam esse grupo. Ao usar dirigentes separados, cadastre uma saída por grupo. Saídas sem grupos selecionados são da congregação; durante a semana, o vínculo não restringe a escolha.

- **Agenda → Registrar resultado:** escolha a data e o resultado de cada território. “Marcar todos como concluídos” preenche a seleção; salvar registra uma conclusão para cada território. É necessário definir o dirigente da saída primeiro.
- **Histórico ao designar:** clicar em “Designar” no território ou selecionar um território no formulário abre uma telinha com até três datas de conclusão, da mais recente para a mais antiga, e os responsáveis. Isso também acontece ao adicionar territórios à saída na Agenda. “OK, continuar” fecha apenas a consulta, mantendo o formulário preenchido. Os botões de histórico permitem consultar novamente antes de salvar. Entregas pendentes não contam como trabalho concluído.
- **Parcial:** informe o que falta trabalhar. A entrega permanece pendente e pode ser concluída posteriormente pelo Histórico.
- **Não trabalhado:** registra o resultado sem gerar uma conclusão. Uma entrega que já existia permanece pendente.
- É possível trocar o dirigente de uma saída com resultados, mantendo a data e os territórios por grupo. As entregas sem progresso acompanham a troca. Resultados, progresso e transferências mantêm o vínculo com os responsáveis já registrados. Excluir a saída remove as entregas pendentes criadas por ela que não tenham resultados nem transferências. A migração de campo também remove pendências sem resultados deixadas por saídas já excluídas, com auditoria dos registros removidos.
- **Histórico:** consulte as entregas e conclusões dos territórios. A carga dos registros antigos é feita pelo SQL conferido, sem importação de PDF na tela.
- **Histórico → Exportar histórico (PDF):** escolha o ano de serviço e clique em “Baixar PDF”. A tabela em A4 paisagem contém território, FDS, última conclusão, responsáveis e datas de entrega/conclusão. Territórios ativos sem registros ficam com células vazias; designações pendentes são identificadas. Há cinco blocos por linha e continuação automática para históricos maiores. O período é setembro a agosto e independe dos filtros de calendário da lista. A exportação usa a permissão existente de gerar PDFs de designações, sem exigir permissão de edição de campo.
- **Histórico → Exportar dirigentes do mês:** escolha mês e ano e clique em “Baixar PDF”. A tabela mensal contém data, dia da semana, horário, dirigente, local, grupos e territórios ou modalidade. O PDF usa cabeçalho roxo, linhas alternadas e paginação. O mês e ano selecionados no Histórico são sugeridos; quando estiverem em “Todos”, é sugerido o período atual. A tabela vem das saídas da Agenda e inclui dirigentes a definir. Usa a mesma permissão de gerar PDFs de designações.
- **Territórios → Editar → Quando usar este território:** escolha durante a semana, fim de semana ou ambos. A antiga preferência por fim de semana é migrada para uso no fim de semana.
- **Agenda → Gerar programação:** configure período, dias, horários, locais, grupos e quantidade de territórios. Confira a prévia, selecione dirigentes ou mantenha “A definir” e salve o lote. As regras dos territórios também podem ser ajustadas nessa tela.

## Conferência das demarcações dos territórios

Em **Territórios → Editar limites geográficos no Google Maps**, selecione um território marcado **A validar** e clique em **Conferir demarcação sugerida**. Um modal apresenta o mapa ampliado com o contorno azul e as ruas internas e ao redor e o PDF original lado a lado, ou empilhados em telas menores. Compare os dois, marque **Conferi o contorno no mapa e as divisas do cartão PDF** e clique em **Validar e salvar limites**. Para corrigir o desenho, use **Voltar para ajustar pontos**, arraste os vértices e clique em **Validar limites** para reabrir a comparação. Alterar um ponto exige marcar a conferência novamente. Fechar o modal não salva; cancelar a edição descarta o rascunho. Desenhos manuais também passam pela comparação antes de salvar; o limite geral mantém seu fluxo de edição.

Há rascunhos para os territórios 2 a 31, preparados a partir dos cartões PDF, da geometria das ruas e dos limites geral e do território 1 já cadastrados. O território 1 é preservado. Os cartões usam nomes que podem diferir das bases atuais: por exemplo, José Nunes da Cunha e Presidente Kennedy exigem conferir também a posição das quadras. O território 23 tem um prolongamento estimado no trecho sul da divisa com o 22, explicitamente sinalizado no modal. No 28, a divisa com Inocop segue o limite geral cadastrado.

A interpretação dos cartões 19 e 20 apresenta uma faixa em comum entre Presidente Kennedy e Maria Digna, ao sul da Travessa Candelária. As duas sugestões preservam essa pendência, sem escolher a qual território a faixa pertence. O modal oferece um link para o outro PDF e bloqueia a confirmação enquanto houver sobreposição com a outra sugestão. O servidor aplica o mesmo bloqueio, mesmo antes de qualquer um dos dois ser publicado. Após resolver e ajustar a divisa, é possível validar normalmente.

As prévias não são publicadas nem gravadas automaticamente. O salvamento usa a validação de área, sobreposição, revisão e auditoria existentes. A sugestão deixa de aparecer após salvar, substituir seu PDF de origem ou alterar a divisa de referência do território 1. Cada cartão tem seu próprio hash de origem em `app/lib/territory-boundary-proposal-data.js`; os rascunhos devem ser revisados caso os PDFs ou as divisas mudem.

## Sugestões automáticas

O gerador prioriza territórios nunca concluídos ou com conclusões mais antigas. Exclui territórios inativos ou com entrega pendente e considera saídas já planejadas no intervalo mínimo entre usos. O intervalo padrão é de 14 dias. Faltas de territórios são sinalizadas; remova as saídas vazias ou ajuste as regras antes de salvar.

As referências, disponibilidade e conflitos são verificados novamente ao salvar. Qualquer falha reverte o lote inteiro, incluindo suas alterações de regras. As operações usam a permissão existente de edição de Serviço de Campo e são auditadas.

## Carga inicial do histórico

O arquivo `scripts/sql/carga-historico-territorios-2027.sql` contém os 51 registros extraídos e conferidos nas duas páginas do controle do ano de serviço 2027. Ele não faz parte da migração automática: execute-o separadamente depois de revisar os dados.

O ano de serviço 2027 vai de setembro de 2026 a agosto de 2027. As datas de setembro e outubro do PDF foram interpretadas como 2026. Os nomes são mantidos conforme a fonte, sem vincular abreviações ou “Visita” a publicadores por suposição. No SQL, os vínculos podem ser preenchidos explicitamente na coluna `publicador_id` antes da execução.

São considerados os 31 territórios. Os nove marcados como FDS recebem a regra de fim de semana: 17, 20, 21, 22, 23, 28, 29, 30 e 31. As regras dos demais territórios são preservadas. Os territórios 21, 23 e 30 não recebem histórico, pois estão sem registros no PDF. A coluna “Última data concluída” é conferida contra os registros e não gera uma designação adicional.

O SQL exige que todos os territórios já estejam cadastrados, ignora registros já existentes com o mesmo território e datas e registra auditoria. Registros sobrepostos são listados como conflitos e ficam fora da carga, preservando o histórico existente. A execução é transacional. Não são criadas saídas antigas na Agenda: os registros alimentam o Histórico e a prioridade do gerador de programação.

Na conferência inicial com o banco configurado, quatro linhas do PDF apresentaram divergências nos territórios 6, 8, 11 e 12. Os registros existentes terminam em 04/11/2026, enquanto o PDF traz registros de “Visita” em 29 ou 30/10/2026. A carga não escolhe qual fonte está correta: importa os 47 registros sem conflito e lista essas quatro linhas para decisão separada. O resultado depende do estado do banco no momento da execução.

## Banco e verificação

Em cada ambiente que receber a atualização, execute:

```sh
npm run migrate:field-service
```

A migração `scripts/sql/adicionar-planejamento-campo.sql` é repetível e preserva os registros existentes. Resultados das saídas também são incluídos no backup.

```sh
npm test
npm run verify:field-service
npm run build
```

A verificação de integração usa o banco configurado e reverte seus registros ao terminar.
