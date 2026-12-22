This is a [Next.js](https://nextjs.org) project bootstrapped with [`create-next-app`](https://github.com/vercel/next.js/tree/canary/packages/create-next-app).

## Getting Started

As datas completas exibidas na interface, nos relatórios e nas mensagens seguem
`dd/mm/aaaa`. Nomes de arquivos usam `dd-mm-aaaa`, sem barras, inclusive os S-89.
Use `app/lib/date-format.js` para novas telas e exportações. Datas civis mantêm
o dia registrado; arquivos gerados na data atual consideram o horário de Brasília.
Valores de API, filtros, ordenação, campos HTML de data e backup dos dados mantêm
seus formatos internos para preservar o funcionamento das consultas e restaurações.

First, run the development server:

```bash
npm run dev
# or
yarn dev
# or
pnpm dev
# or
bun dev
```

Open [http://localhost:3000](http://localhost:3000) with your browser to see the result.

You can start editing the page by modifying `app/page.js`. The page auto-updates as you edit the file.

This project uses [`next/font`](https://nextjs.org/docs/app/building-your-application/optimizing/fonts) to automatically optimize and load [Geist](https://vercel.com/font), a new font family for Vercel.

## Learn More

To learn more about Next.js, take a look at the following resources:

- [Next.js Documentation](https://nextjs.org/docs) - learn about Next.js features and API.
- [Learn Next.js](https://nextjs.org/learn) - an interactive Next.js tutorial.

You can check out [the Next.js GitHub repository](https://github.com/vercel/next.js) - your feedback and contributions are welcome!

## Deploy on Vercel

The easiest way to deploy your Next.js app is to use the [Vercel Platform](https://vercel.com/new?utm_medium=default-template&filter=next.js&utm_source=create-next-app&utm_campaign=create-next-app-readme) from the creators of Next.js.

Check out our [Next.js deployment documentation](https://nextjs.org/docs/app/building-your-application/deploying) for more details.

## Assistente

1. Execute `npm run migrate:assistente` com as variáveis do banco do ambiente onde o chat será usado.
2. Configure no servidor ao menos uma chave de API. O Assistente tenta os provedores configurados na ordem Gemini, Groq, Mistral, OpenRouter, NVIDIA e Cerebras. Use `GEMINI_MODEL` para trocar o modelo Gemini e `GEMINI_TIMEOUT_MS` para definir o tempo de espera em milissegundos, dentro do limite total de 50 segundos da chamada de chat. A NVIDIA usa `NVIDIA_API_KEY` e o modelo `nvidia/nemotron-3.5-lightning-30b-a3b` por padrão. `NVIDIA_MODEL` é opcional.
3. Em **Gestão de Acessos → Telas**, marque **Assistente** para os publicadores escolhidos. O link aparece na seção **Congregação**.

As sugestões de regras de **Vida e Ministério** ficam pendentes até o super admin revisá-las no botão **Aprovar regras**. Cada linha é aprovada ou rejeitada individualmente; regras aprovadas são compartilhadas com a congregação.

Ao cadastrar uma regra pelo chat, o Assistente pede a área ou os detalhes que faltarem e mostra o que entendeu. Responda **Sim** para prosseguir, **Não** para cancelar ou escreva uma correção.

O painel **Regras do Assistente** reúne a configuração compartilhada por quem usa o chat, respeitando o acesso de cada conta às áreas. O super admin gerencia as regras compartilhadas. As regras anteriores são lidas do cadastro do super admin com menor ID. Em um ambiente com vários super admins, configure `ASSISTENTE_REGRAS_RESPONSAVEL_ID` com o ID do super admin que cadastrou as regras que devem valer para todos.

Antes de exibir a resposta, o chat dá até 8 segundos para cada provedor começar a enviar texto. Se a tentativa falhar, o chat passa ao próximo provedor disponível. O histórico pertence à conta do publicador e fica fora da exportação de backup pela interface.

Com acesso a **Designações**, o Assistente consulta a escala pelo **Nome chamado** do publicador. Se houver mais de uma pessoa com o mesmo apelido, acrescente o sobrenome. O nome completo também pode ser usado na busca. **Gerenciar confirmações e receber recusas** habilita consultas de confirmações. **Editar Privilégios Mecânicos** habilita prévias da semana e sugestões de substitutos com as regras da escala. O servidor apresenta os resultados da consulta diretamente no chat, e o histórico exige a mesma permissão para reabri-los. O provedor interpreta as perguntas a partir do texto da conversa e recebe um resumo neutro no lugar dos resultados de consultas anteriores.

Ao pedir **“Monte os Privilégios Mecânicos de janeiro a fevereiro”**, o Assistente sugere nomes para as vagas em aberto de todo o período e abre **Revisar Privilégios Mecânicos** quando há novas sugestões. Você pode usar **Trocar** em cada sugestão para escolher outro publicador elegível ou deixar a vaga em aberto. As datas sem reunião mostram o motivo registrado no calendário. **Confirmar** preenche a escala revisada e registra o responsável na auditoria. **Cancelar** descarta a confirmação. A prévia vale por 15 minutos e precisa ser refeita se a escala ou as sugestões mudarem.

Peça **“Simule as designações de Vida e Ministério da próxima semana”** para revisar nomes sugeridos no chat. A simulação usa o programa importado para a reunião de meio de semana, preserva as partes já salvas e considera as regras pessoais da conta. A escala de Vida e Ministério pode ser preenchida na tela de Designações.

Quem pode editar Privilégios Mecânicos pode ensinar regras pessoais no chat. Diga **“Não sugira Ana, Beto e Clara”** para excluir essas pessoas das suas sugestões de Vida e Ministério, privilégios e substitutos. Quando a grafia não for encontrada, confirme o nome que o Assistente sugerir antes de alterar a regra. Abra **Minhas regras** no topo do Assistente para ver as exclusões da conta. Use **“Volte a considerar [apelido]”** para retirar uma exclusão. As regras são vinculadas à conta e valem também em novas conversas.

## Privilégios mecânicos

Em **Vida e Ministério**, o botão de **designações dos estudantes (S-89)** ao lado
do WhatsApp abre as opções de download: um PDF editável com todas as designações
ou um PDF separado por estudante. No modo separado, todos os arquivos são baixados
com nome chamado, data e número da parte no nome do arquivo; os links individuais
também ficam disponíveis na janela. No PDF único, cada designação ocupa uma página.
Inclui leitura da Bíblia e partes de estudantes, com nome chamado (ou nome
completo quando não cadastrado), ajudante, data da reunião e número com título
da parte. O local vem marcado como **Salão principal**. Usa as designações salvas;
salve as alterações da semana antes de gerar. O acesso segue a permissão de PDF.
O modelo está em `public/templates/S-89_T.pdf`. Para conferir um exemplo fictício,
execute `node scripts/preview-student-slips.mjs`.

Escolha uma semana na aba Privilégios Mecânicos para abrir o modal das reuniões.
O botão **Inserir automático** preenche os campos vazios, priorizando publicadores
sem designação há mais tempo e evitando repetir pessoas na semana. As sugestões
podem ser ajustadas antes de clicar em **Salvar semana**. O ancião de apoio é
escolhido entre os anciãos; os demais privilégios usam publicadores do sexo masculino
batizados. O leitor de A Sentinela aparece apenas na reunião de fim de semana.

O histórico e o resumo de próximas designações incluem Vida e Ministério,
privilégios mecânicos, discursos públicos e limpeza semanal. A limpeza por grupo
aparece para os integrantes do grupo; responsáveis informados por nome e oradores
são associados quando o nome corresponde ao cadastro.

## Alertas e lembretes automáticos

Na tela **Registrar Assistência**, os visitantes são informados separadamente em
**Presencial** e **Zoom**. O total geral soma publicadores e as duas modalidades
de visitantes; visitantes não alteram o cálculo de publicadores ausentes.
A listagem de reuniões, os gráficos e as exportações de assistência exibem a
separação. Valores antigos sem modalidade ficam como presenciais até serem
corrigidos ao editar a reunião. As colunas são criadas automaticamente pelas APIs;
o SQL equivalente está em `scripts/sql/separar-visitantes-modalidade.sql`.

### E-mail de ausentes após a reunião

Em **Configurações → Alertas e lembretes → Ausentes na reunião do dia anterior**,
ative a regra, selecione as pessoas que receberão a lista e salve os alertas.
A opção começa desativada e funciona independentemente dos lembretes de designações.
Configurar os destinatários exige `configuracoes_editar` e `designacoes_email`.
Só aparecem pessoas de grupos ativos (ou sem grupo) com e-mail válido cadastrado.

O agendador existente (`/api/cron/lembretes`, 13h UTC / 10h de Brasília) verifica
as reuniões do dia anterior. Por exemplo, a reunião de quarta gera o e-mail na quinta.
É necessário **salvar a assistência da reunião antes das 10h do dia seguinte**;
reuniões sem assistência salva após esta atualização não geram relatórios.
Presencial e Zoom contam como presença. A lista de ausentes inclui publicadores
dos grupos ativos e os sem grupo, seguindo a tela de assistência.
Reuniões canceladas e conflitos com eventos do calendário são ignorados.
O corpo do e-mail e o PDF anexo apresentam a lista por grupo, com uma seção
**Sem grupo** quando necessário. O PDF usa o cabeçalho da Congregação Praia dos
Corais. Quando todos estiverem presentes, o e-mail e o PDF informam que não há ausentes.

As tabelas de controle são criadas automaticamente ao salvar a assistência ou
executar a regra. O registro de assistência salva é gravado na mesma transação
das presenças. Envios confirmados não são repetidos; falhas de SMTP são tentadas
novamente por até sete dias, respeitando a regra e os destinatários atuais.
Os e-mails são individuais. São necessárias as variáveis `EMAIL_USER`,
`EMAIL_PASS` e `CRON_SECRET`, além do agendador ativo na hospedagem.

### Alertas pessoais e lembretes de designações

Em **Configurações → Alertas**, as regras de designações, limpeza e relatório
mensal valem para o sininho e para o push. Ative as notificações personalizadas
em **Minhas notificações no aparelho (push)** para receber os avisos nesse
navegador ou app. O cron diário das 10h (horário de Brasília) tenta entregar os
avisos não lidos uma vez por aparelho, inclusive com os lembretes por e-mail
desativados. Ao tocar na notificação, o site abre o aviso do sininho. Os pushes
enviados pela Agenda de Serviço de Campo continuam no momento do envio pela Agenda.

Para habilitar os avisos automáticos, execute `npm run migrate:field-service`
e configure `CRON_SECRET` e as [variáveis VAPID](#notificações-de-serviço-de-campo-no-aparelho).

O sininho mostra apenas alertas da pessoa conectada: próximas designações de todas
as categorias, limpeza do grupo/responsável e relatório do mês anterior pendente.
O prazo do relatório usa o mês civil; a consulta respeita o ano de serviço.
É possível marcar alertas como lidos. Alterações e exclusões nas designações são
refletidas automaticamente, e reuniões canceladas não geram lembretes.

Em **Configurações → Alertas e lembretes**, defina os tipos e a antecedência.
As regras são da congregação e a edição exige `configuracoes_editar`.
Ativar os e-mails também exige `designacoes_email`. O envio começa desativado.

Para ativar os e-mails, configure no servidor/hospedagem:

- `EMAIL_USER`: conta Gmail remetente.
- `EMAIL_PASS`: senha de aplicativo dessa conta (a mesma usada no envio manual).
- `CRON_SECRET`: segredo aleatório forte para autenticar o agendador.

Depois, publique e habilite os lembretes em Configurações. O `vercel.json` chama
`GET /api/cron/lembretes` diariamente às 13h UTC (10h em Brasília). A Vercel envia
`Authorization: Bearer <CRON_SECRET>` automaticamente; veja a
[documentação do agendador](https://vercel.com/docs/cron-jobs/manage-cron-jobs).
Em outra hospedagem, programe a mesma chamada diária com esse cabeçalho.
No ambiente local, o `next dev` não executa o agendamento sozinho.

Cada e-mail reúne as designações da pessoa para uma data. A rotina registra
sucesso/falha por destinatário e por antecedência, evita repetir envios confirmados
e tenta novamente falhas nas próximas execuções até a data da designação.
Limpeza pode ser incluída separadamente. Não há envio de relatório atrasado por
e-mail nesta versão. A configuração mostra os totais de envios e falhas pendentes.
As tabelas `alertas_*` são criadas automaticamente no primeiro uso; não é
necessário executar um SQL manual. Os testes simulam também o servidor de e-mail.

O recebimento por e-mail é ativado por padrão para cada pessoa, inclusive novos
cadastros. Quem não quiser receber pode desmarcar **Receber lembretes das minhas
designações por e-mail** em Configurações → Alertas → Meus lembretes por e-mail.
O menu do usuário também oferece **Minhas configurações**, disponível mesmo sem
permissão para acessar as configurações gerais. Essa preferência altera somente
o próprio recebimento; o sininho permanece funcionando.
O envio depende também da opção geral **Ativar envio automático para a congregação**.
O cron respeita as preferências pessoais tanto nos novos envios quanto nas tentativas
de reenvio, e quem nunca salvou uma preferência continua habilitado.

## Calendário compartilhado de reuniões e designações

Execute uma vez no banco de cada ambiente antes de usar esta versão:

```bash
npm run migrate:calendar
```

A migração acrescenta vínculos por `reuniao_id` e associa os registros existentes
quando a data e o tipo correspondem. Ela pode ser repetida. Registros sem reunião
correspondente ou com duplicidades permanecem preservados para revisão.

Em **Reuniões → Gerar reuniões do mês**, escolha o mês e confira a prévia.
As datas aparecem automaticamente nas quatro abas de Designações: meio de semana
em Vida e Ministério, fim de semana em Discursos Públicos, e todas as reuniões
em Privilégios Mecânicos e Limpeza. A criação prepara a agenda; os responsáveis
continuam sendo escolhidos em cada aba. A limpeza semanal tem uma designação por
reunião. **Limpeza Geral** permite marcar vários grupos na mesma designação e
pode ser agendada no mesmo dia da limpeza semanal. Os publicadores dos grupos
selecionados recebem o aviso conforme os prazos e as preferências de limpeza
configurados. A migração acima também habilita a Limpeza Geral em bancos existentes.

Em Vida e Ministério, as reuniões sem conteúdo aparecem como **Programação
pendente**. Selecione o ano da apostila antes de importar o RTF. A semana do arquivo
é vinculada à data real da reunião, incluindo visitas na terça-feira. Sem reunião
ativa ou com mais de uma reunião na semana, a importação solicita revisão do calendário.

O mês e o ano selecionados são mantidos ao trocar as abas. Limpeza também permite
consultar um intervalo de datas. Reuniões já existentes não são duplicadas pela
geração; “Próximo Mês” agora cobre o próximo mês civil inteiro. Períodos que cruzam
o ano exigem os dias de reunião configurados também para o ano seguinte.

Alterar a data de uma reunião atualiza a programação, as designações e a limpeza
vinculadas, incluindo as datas usadas pelos relatórios e lembretes. **Cancelar
reuniões** preserva o histórico e interrompe os lembretes. O botão **Restaurar**
reativa uma reunião cancelada manualmente; eventos especiais continuam sendo respeitados.

Além dos testes simulados, há uma verificação opcional do SQL:

```bash
npm run verify:calendar
```

Esse comando requer conexão ao PostgreSQL configurado em `.env.local`, usa uma
conexão direta e cria somente tabelas temporárias com dados fictícios. Verifica
migração repetida, geração, agendas pendentes, importação, preenchimento, mudança
de data, cancelamento e restauração sem modificar os registros persistentes.

## Confirmação das designações

Em **Minhas designações**, cada pessoa pode responder **Sim** ou **Não**.
Sem resposta, a designação continua válida e a pessoa permanece na escala.
Uma recusa mantém o registro e sinaliza **Recusada — aguardando substituição**;
a troca de publicador continua sendo feita pelo responsável na escala.

O super admin e quem tiver a permissão **Gerenciar confirmações e receber recusas**
acompanham as respostas em Designações e em Minhas designações. As recusas geram
avisos no sininho e emails para esses responsáveis. A permissão deve ser concedida
explicitamente aos demais usuários na gestão de acessos.

Os emails manuais de Vida e Ministério e os lembretes automáticos incluem links
individuais para as designações já salvas. O link abre uma página para concluir a
resposta sem login; apenas abrir o link não responde. A resposta é compartilhada
com o app, que atualiza a lista ao recuperar o foco e a cada 30 segundos.
A primeira resposta é preservada; links reenviados mostram a resposta registrada.
Links expiram ao final do dia da designação, no horário de Brasília, e deixam de
funcionar quando a designação é alterada, excluída ou a reunião é cancelada.

Configure `APP_URL` com a URL pública do app (por exemplo, `https://seu-app.com`).
Na Vercel, `VERCEL_PROJECT_PRODUCTION_URL` é usado como alternativa.
O SMTP usa `EMAIL_USER` e `EMAIL_PASS`, já utilizados pelos demais emails.
O cron existente `/api/cron/lembretes`, protegido por `CRON_SECRET`, também tenta
novamente os avisos de recusa que não foram entregues, mesmo com os lembretes
automáticos desativados. Esses avisos são administrativos e independem da
preferência pessoal de recebimento de lembretes.

As tabelas `designacoes_respostas`, `designacoes_respostas_tokens` e
`designacoes_recusas_avisos` são criadas no primeiro uso. Não é necessário SQL manual.

## Executar os testes

### Serviço de Campo

Para cadastrar vários territórios com seus mapas, use **Territórios → Cadastro e registro de territórios
→ Importar PDFs em lote**. Selecione os arquivos `1.pdf`, `2.pdf`, `3.pdf` etc.;
o nome preenche o número do território. Confira ou ajuste os números e clique em
**Importar**. PDFs têm limite de 10 MB por arquivo. Números repetidos no lote ou já
cadastrados bloqueiam a importação; mapas existentes são alterados pela edição
individual. Os arquivos são enviados um por vez. Em caso de erro, os concluídos
permanecem salvos e somente os pendentes são enviados na próxima tentativa.

Em **Relatórios → Designações do Serviço de Campo**, consulte a escala dos dirigentes
por período (inicialmente o mês atual), dirigente, grupo e local. As exportações
**PDF** (A4 paisagem) e **XLSX** respeitam os filtros e incluem data, horário,
dirigente, local e grupos. Saídas sem dirigente aparecem como **A definir**.
O relatório usa as saídas já cadastradas e exige acesso a Relatórios.

Em **Designações → Serviço de Campo**, cadastre locais e registre os territórios.
Na saída, escolha qualquer publicador pelo nome no campo **Dirigente**, sem cadastro
adicional, ou mantenha **A definir**. Selecionar o local preenche os grupos habituais,
que podem ser ajustados. A agenda aceita várias saídas no mesmo dia,
grupos distintos, horário definido ou pós reunião, cartas e revisitas/estudos.
Novas saídas podem se repetir semanalmente por até 12 semanas. Cada ocorrência
é independente para edição e exclusão; conflitos de dirigente ou grupos no mesmo
horário impedem a gravação de todo o lote. Sem grupos selecionados, a saída é da
congregação. Os dirigentes e suas saídas permanecem registrados na agenda.

Na agenda, marque **Registrar entrega dos territórios ao dirigente ao salvar**
para registrar a responsabilidade pelos territórios selecionados na mesma transação
da saída. Exige dirigente e territórios, sem conflito com entregas existentes.
Em saídas semanais, a entrega é registrada uma vez, com a primeira data.
Sem marcar a opção, os territórios ficam apenas planejados. A conclusão é sempre
manual, por território, no histórico. Editar a saída sincroniza as entregas pendentes
criadas por ela, mesmo sem marcar a opção novamente; entregas manuais, de outras
saídas e conclusões registradas são preservadas. Excluir a saída preserva as entregas.
Em **Territórios**, anexe o mapa geral da congregação no topo da seção e o mapa
individual no cadastro ou no card **Cadastro e registro de territórios**, organizado por território.
Cada território possui um PDF fixo, um link do Google Maps e referências de quadras
e ruas. Edite as referências ou substitua o PDF quando houver atualização; o mapa
continua vinculado ao mesmo território. Os arquivos devem ser PDFs
de até 10 MB. **Visualizar mapa** abre o PDF e **Baixar PDF** faz o download;
enviar outro arquivo substitui o anterior. Cadastro e PDF podem ser salvos juntos.
Os PDFs são preservados no PostgreSQL como referência para o desenho dos limites,
incluídos no backup e acessíveis somente a usuários com acesso a Designações.
Não há conversão de PDF em imagem no servidor.

Na aba **Territórios**, o **Mapa esquemático da congregação** usa o desenho
original: os 31 números, as cores dos cinco grupos, ruas e referências. Clique no
número de um território ou use o seletor para abrir seu cartão. Os controles
permitem ampliar, ajustar à tela e abrir em tela cheia. O esquema geral exige
login; cada cartão individual pode ser compartilhado por um link público.

Os cartões públicos usam as imagens dos PDFs originais, sem carregar a API do
Google e sem converter arquivos durante uma requisição. Os links são associados
a territórios ativos com PDF; não exigem limites geográficos desenhados. O cartão
mostra somente os dados do território. Desativar o cadastro interrompe o acesso.
A mensagem do WhatsApp inclui os cartões dos territórios selecionados, além de
data, horário, dirigente, grupos, consideração e orientações.

### Teste do cartão editável

O protótipo está ativado no cadastro original do Território 1. Abra **Territórios
→ Território 1 → Editar desenho**. O cartão é um SVG gerado de dados JSON salvos
no PostgreSQL, sem PNG ou PDF como base de sua edição.

É possível editar o número, escolher qualquer grupo cadastrado, mudar a cor do
grupo, adicionar e nomear ruas, posicionar referências com ícones e ajustar a forma.
Clique em uma rua para arrastar suas pontas ou editar seu nome. Arraste os ícones
para mover referências. **Adicionar ponto** permite detalhar a forma ou a rua;
botão direito em um ponto permite removê-lo. **Desfazer** recupera até 30 etapas
do rascunho. **Cancelar edição** descarta alterações; **Salvar desenho** atualiza
o cartão público no mesmo link.

A forma inicial foi baseada no limite geográfico já salvo. O esquema permite
organizar a apresentação; mover seus pontos não altera os limites geográficos.
O editor geográfico continua disponível separadamente. As ruas iniciais são uma
referência visual a conferir, não uma rota ou levantamento geográfico automático.

Grupo, cor, número, ruas e referências são dados editáveis. Não há limite fixo de
31 territórios ou cinco grupos no protótipo. O grupo vem da tabela `grupos`; sua
cor é compartilhada pelos cartões associados. A identificação interna e o link
permanecem estáveis ao renumerar. O protótipo é habilitado por registro, não por
uma regra que dependa de seu número continuar sendo 1.

Para habilitar um teste em outro banco, após a migração, use os números e IDs reais:

```bash
npm run pilot:territory -- --numero=1 --grupo=5
npm run verify:editable-territory
```

O comando preserva desenhos existentes e exige um limite geográfico inicial. Os
demais territórios continuam usando seus cartões de referência durante o teste.
O esquema geral original ainda é uma referência estática; a composição geral
editável será uma evolução após a avaliação deste protótipo.

### Ruas das laterais consultadas no Google

No editor do protótipo, abra **Ruas das laterais · Google**. Selecione um trecho
do limite geográfico e clique em **Consultar rua deste trecho**. O mapa real
marca o trecho em laranja. O seletor **Lateral no esquema** escolhe onde a rua
será colocada; a lateral correspondente fica destacada no desenho.

A consulta usa o ponto médio das coordenadas do limite salvo e busca nomes de
ruas pelo Geocoding do Google. Não utiliza nomes do PDF para preencher as laterais.
O resultado é uma identificação de rua próxima, não a geometria completa da rua:
confira no mapa antes de clicar em **Usar nesta lateral**. A rua é adicionada ao
rascunho, por fora da forma, e só é publicada com **Salvar desenho**.

Uma consulta Geocoding é feita por trecho solicitado; repetir o mesmo ponto na
mesma edição reutiliza o resultado da sessão. O mapa real exibido consome Dynamic
Maps separadamente. Não há consulta automática ao abrir o cartão público.

A Geocoding API precisa estar ativada **no mesmo projeto da chave do aplicativo**.
Nas restrições de API da chave, permita **Maps JavaScript API** e **Geocoding API**,
mantendo as restrições de sites. Ativar a API em outro projeto não autoriza a chave.
Configure as cotas no Google Cloud conforme o uso desejado; o aplicativo trata
recusas de autorização, ausência de resultados e esgotamento da cota.

A rua confirmada mantém o identificador do resultado e uma referência do limite
consultado. Se o limite mudar, o editor sinaliza a necessidade de conferir as ruas
novamente. Alterar manualmente o nome remove a identificação da consulta Google.
Consulte a [documentação de geocodificação](https://developers.google.com/maps/documentation/javascript/geocoding)
e as [regras de uso dos dados](https://developers.google.com/maps/documentation/geocoding/policies).

### Imagens dos cartões antigos no banco

As imagens de referência ficam em `campo_mapas.esquema_conteudo`, junto do hash do
PDF, dimensões e pontos clicáveis. **Não há PNGs de mapas no código ou no deploy.**
As rotas leem o PostgreSQL com autorização ou pelo token individual. O backup já
inclui a tabela com os PDFs e suas imagens. A verificação do hash impede exibir
uma imagem desatualizada depois de substituir um PDF.

Para preparar novamente um cartão antigo, a conversão é executada fora do servidor
web, usando uma pasta temporária do sistema operacional e gravando o resultado
no banco. Não produz arquivos na pasta do projeto:

```bash
python -m pip install pymupdf
npm run migrate:field-service
npm run prepare:schematics
```

O comando requer Python com PyMuPDF e acesso ao PostgreSQL em `.env.local`.
O ambiente de produção não precisa de Python. A edição do protótipo vetorial não
usa esse comando. Se o PDF geral for substituído, os pontos antigos não são
reaproveitados automaticamente; as seleções continuam disponíveis pelo seletor
até recalibrar os pontos de referência no banco.

### Google Maps opcional

O editor anterior continua em **Editar limites geográficos no Google Maps
(opcional)**, fechado por padrão. Os limites já desenhados foram preservados.
Abrir os esquemas e cartões não carrega a API do Google. O botão externo **Abrir
no Google Maps** usa o link cadastrado ou a localização geográfica já salva.

Se quiser usar o editor geográfico, ative a **Maps JavaScript API** no Google Cloud,
restrinja a chave aos seus sites e à API habilitada, e configure:

```dotenv
NEXT_PUBLIC_GOOGLE_MAPS_API_KEY=sua_chave_restrita_aos_sites
```

A API do Google tem regras próprias de uso e cobrança. Reinicie o desenvolvimento
ou faça novo build após alterar a variável. Consulte a
[configuração oficial](https://developers.google.com/maps/documentation/javascript/get-api-key)
e o [uso e faturamento](https://developers.google.com/maps/documentation/javascript/usage-and-billing).
O mapa esquemático funciona sem essa chave.

Use **Designar** para registrar a entrega ao publicador e **Registrar conclusão**
para devolver o território. O histórico é consultado por ano e mês da designação. Locais e territórios são desativados para preservar seus
vínculos históricos. As planilhas de referência não são importadas automaticamente.

No link do mapa, qualquer pessoa pode consultar as quadras concluídas e pendentes.
Entre na sua conta para editar como dirigente da saída do dia, ancião ou servo
ministerial. Toque nas quadras trabalhadas e use **Salvar marcações**. As marcações
acompanham a designação quando ela é transferida. Use **Concluir território**
quando todo o território tiver sido trabalhado. A conclusão aparece no Histórico.

Para instalar as tabelas em outro ambiente e verificar o banco:

```bash
npm run migrate:field-service
npm run verify:field-service
npm run verify:territories
npm run verify:editable-territory
```

A migração idempotente adiciona os limites geográficos, revisões e links dos
territórios, preservando PDFs e cadastros. Execute-a após atualizar a aplicação.
Ela também converte as saídas com antigos dirigentes para o vínculo
direto ao publicador, preservando os registros anteriores. A verificação grava registros de teste dentro de uma
transação e reverte todos eles no final. Requer `.env.local` com PostgreSQL.
Edição exige a permissão **Gerenciar Serviço de Campo e Territórios** na gestão de
acessos; visualização usa a permissão de Designações, e PDF usa **Gerar PDF
(Designações)**. As alterações são auditadas na mesma transação e as novas tabelas
de planejamento integram o backup.

### Notificações de Serviço de Campo no aparelho

Em **Serviço de Campo → Agenda → Enviar notificação**, o app salva no sino o
aviso de cada publicador, com os territórios de seu grupo e os mapas disponíveis.
O aviso fica no sininho até o fim do dia da saída, no horário de Brasília.
Na tela de login e no modal de convite, **Ativar notificações** ativa os avisos
da congregação no aparelho e vincula os avisos da conta ao entrar. No sininho,
o mesmo botão ativa os dois tipos. As preferências podem ser controladas
separadamente em **Configurações → Alertas**. O navegador
pede permissão ao clicar na opção de ativar, caso ainda não esteja concedida.
Sair da conta desvincula as notificações personalizadas e mantém os avisos
gerais que foram ativados nesse navegador.

Em navegadores compatíveis, as opções funcionam em uma aba comum e o push
pode chegar com a aba fechada. Ao tocar em um push de Serviço de Campo, o site
abre o aviso personalizado e pede login se a sessão tiver expirado.

Em **Configurações → Alertas → Avisos gerais no aparelho**, um super admin
pode publicar um título e uma mensagem para os aparelhos que ativaram avisos
gerais. Ao tocar na notificação, o visitante abre uma página pública com esse
texto. O conteúdo também aparece na tela bloqueada, conforme as configurações
do aparelho.

Em **Mural da congregação → Nova publicação → Anúncio**, salvar uma publicação
já visível adiciona o anúncio ao sininho do público escolhido e inicia o envio
ao aparelho após a gravação. O push vai para os
aparelhos com notificações personalizadas ativadas dentro do público escolhido
no formulário. **Anciãos** e **Anciãos e Servos Ministeriais** restringem a
leitura, os anexos e o push aos privilégios escolhidos. A lista de grupos do
mural mostra os grupos ativos, com exceção de Inativos e Removidos. Ao tocar,
o publicador abre o anúncio após autenticação. Editar
um anúncio que já teve o envio iniciado não dispara outro aviso.

Para anúncios com data futura, o cron `/api/cron/mural` processa as publicações
do dia a partir da meia-noite de Brasília (03h UTC), conforme a janela do
agendador. Ele usa o mesmo `CRON_SECRET` dos lembretes.

Antes de publicar a aplicação, aplique `npm run migrate:field-service` para
criar as tabelas e atualizar as inscrições existentes. Configure estas
variáveis VAPID no servidor:

```bash
npx web-push generate-vapid-keys
```

- `VAPID_PUBLIC_KEY` recebe a chave pública gerada.
- `VAPID_PRIVATE_KEY` recebe a chave privada gerada. Guarde-a nos segredos do
  ambiente, sem prefixo `NEXT_PUBLIC_` e fora do repositório.
- `VAPID_SUBJECT` identifica um contato válido, como `mailto:admin@example.com`.

Mantenha o mesmo par VAPID entre publicações. Após uma rotação, os publicadores
precisam desativar e reativar o push. O site precisa estar em HTTPS. No iPhone e
iPad, o Web Push exige iOS ou iPadOS 16.4 ou superior e que o site seja
adicionado à Tela de Início e aberto pelo ícone.
[WebKit](https://webkit.org/blog/13878/web-push-for-web-apps-on-ios-and-ipados/)

O push é tentado após o aviso e a auditoria serem confirmados no banco. Reenviar
uma programação idêntica não gera outra tentativa. Erros de entrega não afetam
o sino, e inscrições vencidas ou retornadas como inexistentes são removidas.
Para validar a entrega real, use um ambiente isolado, um par VAPID de teste e
somente contas e aparelhos de teste.

### Programação automática de Vida e Ministério

Nos geradores de reuniões (Designações, Reuniões e Configurações), a opção
**Buscar automaticamente a programação de Vida e Ministério no jw.org** vem
marcada. Após criar o calendário, o app consulta a página semanal em português
da Biblioteca On-line, valida as seções e salva as partes e cânticos sem participantes.
O resultado informa importações, registros preservados e pendências por data.
Programações e participantes já salvos são preservados. Não é necessária migração:
a origem e o horário da importação ficam em `dados_json.source`.

Em Vida e Ministério, abra uma reunião com **Programação pendente** e clique em
**Buscar programação no jw.org** para tentar novamente, inclusive em reuniões
criadas anteriormente. A importação RTF continua disponível. Uma falha de conexão,
apostila ainda não publicada ou estrutura não reconhecida deixa a reunião criada,
sem gravar uma programação incompleta. A busca usa duas requisições por semana,
com limite de tempo e domínio fixo; não executa scripts das páginas nem usa IA.
Cada programação salva é reutilizada ao abrir a reunião. Buscar pendências exige
`designacoes_importar`; o servidor também aceita `configuracoes_editar` para o
fluxo de geração. Não há sincronização periódica nem substituição automática.

```bash
npm test
```

Os testes usam somente pessoas, IDs e designações fictícios. As consultas e gravações
do aplicativo são simuladas nos testes; o comando não acessa nem altera o banco real.
