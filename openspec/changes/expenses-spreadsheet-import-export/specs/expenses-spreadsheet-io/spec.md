## ADDED Requirements

### Requirement: Exportação de Lançamentos Financeiros para Excel e CSV

O sistema SHALL permitir exportar os lançamentos financeiros visíveis ao usuário autenticado para arquivos `.xlsx` (Excel) ou `.csv` (UTF-8 com BOM e delimitador `;`), respeitando os filtros de período, tipo, escopo e categoria selecionados e sanitizando células contra Formula Injection.

#### Scenario: Exportação em formato Excel (.xlsx) com filtros ativos

- **WHEN** o usuário autenticado solicita a exportação em formato `xlsx` com filtros ativos (ex.: `month`, `startDate`/`endDate`, `scope`, `type`, `category`)
- **THEN** o backend SHALL gerar um arquivo `.xlsx` válido contendo a aba `Lançamentos` (colunas: Data, Descrição, Valor, Tipo, Categoria, Escopo, Pago por, Parcela) e a aba `Resumo` (totais e saldo do recorte)
- **AND** SHALL responder com `Content-Type` `application/vnd.openxmlformats-officedocument.spreadsheetml.sheet` e cabeçalho `Content-Disposition: attachment`

#### Scenario: Exportação em formato CSV (.csv) compatível com Excel PT-BR e Google Planilhas

- **WHEN** o usuário autenticado solicita a exportação em formato `csv`
- **THEN** o backend SHALL gerar um arquivo UTF-8 com BOM (`\uFEFF`), delimitador `;` e escape adequado de aspas e quebras de linha
- **AND** SHALL responder com `Content-Type: text/csv; charset=utf-8` e cabeçalho `Content-Disposition: attachment`

#### Scenario: Prevenção contra Formula Injection na exportação

- **WHEN** um lançamento possui descrição ou nome de pagador iniciado por `=`, `+`, `-`, `@`, `\t` ou `\r` (ex.: `=cmd|' /C calc'!A0` ou `+SUM(A1:A2)`)
- **THEN** o exportador SHALL prefixar o valor textual com apóstrofo `'` antes de gravar a célula em `.xlsx` ou `.csv`
- **AND** na exportação para Google Planilhas SHALL enviar valores usando `valueInputOption=RAW`

---

### Requirement: Exportação Direta para Google Planilhas (Google Sheets)

O sistema SHALL permitir criar uma planilha diretamente na conta Google do usuário autenticado via Google Sheets API v4 utilizando os mesmos filtros da tela de gastos, com tratamento explícito de ausência de conexão ou escopo OAuth insuficiente.

#### Scenario: Criação bem-sucedida de planilha no Google Planilhas

- **WHEN** o usuário autenticado possui conta Google conectada com escopo `https://www.googleapis.com/auth/spreadsheets` e aciona a exportação para Google Planilhas
- **THEN** o backend SHALL criar uma nova planilha na Google Sheets API v4 com abas `Lançamentos` e `Resumo`, preencher os dados filtrados e retornar HTTP 201 com `spreadsheetId`, `spreadsheetUrl`, `title` e `exportedCount`
- **AND** nenhum token OAuth do Google SHALL ser exposto na resposta HTTP ou nos logs (em conformidade com `openspec/specs/security-and-privacy/spec.md`)

#### Scenario: Reconsentimento OAuth incremental quando o usuário ainda não autorizou Google Planilhas

- **WHEN** o usuário já possui Google conectado apenas para Google Calendar (sem escopo `spreadsheets`) e a Google Sheets API retorna HTTP 403 de permissão insuficiente
- **THEN** o backend SHALL retornar HTTP 403 sanitizado com código `GOOGLE_SHEETS_REAUTH_REQUIRED` sem vazar payload interno de erro do Google
- **AND** o aplicativo SHALL exibir a opção de autorizar o acesso ao Google Planilhas via fluxo OAuth incremental

#### Scenario: Usuário sem conta Google vinculada

- **WHEN** um usuário sem `googleAccessToken` nem `googleRefreshToken` tenta exportar para Google Planilhas
- **THEN** o backend SHALL rejeitar a requisição com HTTP 400 orientando conectar a conta Google antes de prosseguir

---

### Requirement: Isolamento Estrito de Privacidade (PRIVATE vs SHARED) na Exportação e Importação

Em estrita conformidade com `openspec/specs/security-and-privacy/spec.md`, toda operação de exportação e importação SHALL validar `userId` e `householdId` a partir do token JWT autenticado e **jamais** expor ou gravar dados cruzados entre usuários ou lares.

#### Scenario: Exportação nunca inclui lançamentos PRIVATE do parceiro

- **WHEN** o Usuário A e o Usuário B pertencem ao mesmo `householdId`, o Usuário B tem `sharePrivateExpenses = true` e possui gastos com `scope = PRIVATE`
- **THEN** qualquer exportação solicitada pelo Usuário A (`.xlsx`, `.csv` ou Google Planilhas), mesmo sem filtro de escopo (`ALL`), SHALL incluir exclusivamente os registros `PRIVATE` do próprio Usuário A e os registros `SHARED` do `householdId`
- **AND** SHALL NOT exportar nenhum registro `PRIVATE` pertencente ao Usuário B

#### Scenario: Importação rejeita ou bloqueia vínculo cruzado de household ou pagador externo

- **WHEN** um usuário envia no commit de importação um `paidByUserId` de usuário que não pertence ao seu `householdId`, ou solicita `scope = SHARED` sem pertencer a nenhum `householdId`
- **THEN** o backend SHALL rejeitar o `paidByUserId` externo com HTTP 403/400 (ou forçar `scope = PRIVATE` e `paidByUserId = userId` quando sem `householdId`)
- **AND** todo registro gravado SHALL ter `userId` igual ao usuário autenticado no JWT

---

### Requirement: Template Padrão e Pré-visualização de Importação (.xlsx, .csv e Google Planilhas)

O sistema SHALL disponibilizar download de uma planilha modelo padrão Nexo (`.xlsx`) e oferecer um fluxo de pré-visualização antes de gravar dados importados, com detecção automática de colunas, seleção de aba, normalização de valores/datas e sinalização de possíveis duplicatas.

#### Scenario: Download do template padrão Nexo

- **WHEN** o usuário solicita o modelo de planilha em `GET /api/v1/expenses/import/template`
- **THEN** o backend SHALL retornar um arquivo `.xlsx` contendo a aba `Lançamentos` com cabeçalhos padrão e exemplos preenchidos, e a aba `Instruções` descrevendo os valores aceitos para Tipo, Categoria, Escopo e Data

#### Scenario: Pré-visualização de arquivo Excel/CSV com detecção automática de colunas e duplicatas

- **WHEN** o usuário envia um arquivo `.xlsx` ou `.csv` válido no endpoint de pré-visualização (opcionalmente informando `sheetName` ou `columnMapping`)
- **THEN** o backend SHALL detectar automaticamente colunas equivalentes em PT-BR e EN (Data, Descrição, Valor, Tipo, Categoria, Escopo, Pago por), normalizar datas (`DD/MM/AAAA`, `YYYY-MM-DD`, serial Excel) e valores monetários (`R$ 1.234,56`, `1234.56`), e retornar lista de abas, cabeçalhos detectados, linhas normalizadas, erros por linha e indicador `isDuplicate` comparando data, valor e descrição normalizada contra lançamentos já existentes do usuário/lar
- **AND** nenhum registro SHALL ser persistido no banco durante a fase de pré-visualização

#### Scenario: Pré-visualização de planilha a partir do Google Planilhas

- **WHEN** o usuário informa uma URL oficial `https://docs.google.com/spreadsheets/d/<ID>/...` ou um `spreadsheetId` válido no endpoint de pré-visualização do Google Planilhas
- **THEN** o backend SHALL ler os metadados das abas e os valores da aba selecionada via Google Sheets API v4 e retornar o mesmo contrato estruturado de pré-visualização

---

### Requirement: Segurança no Upload, Anti-SSRF e Validação Estrita de Payloads

Todas as entradas de planilhas (arquivos enviados pelo usuário e payloads lidos da API externa do Google) SHALL ser tratadas como dados externos não confiáveis e submetidas a limites rígidos, allowlist de domínio e validação estrita de schema.

#### Scenario: Rejeição de arquivo inválido, acima do limite de tamanho ou excesso de linhas

- **WHEN** um usuário envia um arquivo maior que 5 MB, com extensão/MIME não suportado (fora de `.xlsx`/`.csv`) ou contendo mais de 1.000 linhas de dados
- **THEN** o backend SHALL rejeitar a requisição com HTTP 400, 413 ou 422 e mensagem sanitizada sem stack trace

#### Scenario: Bloqueio anti-SSRF em URL ou ID do Google Planilhas

- **WHEN** um cliente envia uma URL de host não permitido (ex.: `http://169.254.169.254/latest/meta-data`, `http://localhost:3000/...`) ou `spreadsheetId` contendo caracteres inválidos/path traversal (`../`, `?`, `#`)
- **THEN** o backend SHALL rejeitar a requisição com HTTP 400 antes de realizar qualquer chamada HTTP externa
- **AND** requisições outbound do backend SHALL apontar exclusivamente para `https://sheets.googleapis.com` com timeout explícito

#### Scenario: Rejeição de payload malformado ou com campos extras no commit

- **WHEN** uma requisição `POST /api/v1/expenses/import/commit` envia campos desconhecidos fora do contrato Zod `.strict()`, valores negativos/zero, mais de 1.000 itens ou enum inválido
- **THEN** o backend SHALL rejeitar toda a requisição com HTTP 400 sem gravar nenhum registro

---

### Requirement: Confirmação Transacional da Importação e Notificação Resumida

O sistema SHALL persistir em lote os lançamentos aprovados pelo usuário em uma única transação atômica, marcando a origem em `rawSource` e evitando spam de notificações ao parceiro.

#### Scenario: Gravação atômica e notificação única resumida para itens SHARED

- **WHEN** o usuário confirma a importação de N linhas válidas (incluindo M itens com `scope = SHARED` em um lar com parceiro)
- **THEN** o backend SHALL inserir todos os N lançamentos em uma única transação (`$transaction`) no PostgreSQL com `rawSource` igual a `excel_import`, `csv_import` ou `google_sheets_import`
- **AND** SHALL emitir atualização realtime e enviar **no máximo 1 notificação resumida** aos parceiros do `householdId` informando a quantidade importada e o valor total compartilhado (quando M > 0)

#### Scenario: Falha durante a transação não deixa gravação parcial

- **WHEN** ocorre erro de validação ou falha de persistência em qualquer item durante o commit
- **THEN** a transação SHALL sofrer rollback completo, mantendo o banco exatamente no estado anterior ao commit

#### Scenario: Propagação automática de parcelas futuras ao importar lançamentos parcelados

- **WHEN** o usuário importa uma despesa com indicação de parcela na descrição ou na coluna `Parcela` (ex.: `Lojas Edmil (09/10)` ou `PIX Robson (01/03) - Principal + Juros`) com a propagação automática habilitada
- **THEN** o sistema SHALL detectar `installmentNumber` e `totalInstallments` na pré-visualização e exibir quantas parcelas futuras serão projetadas
- **AND** no commit SHALL gravar a parcela da planilha e projetar as parcelas restantes nos meses seguintes (`10/10`, `02/03`, `03/03`) com o mesmo valor da parcela, mesmo `installmentGroupId` e sem duplicar parcelas que já existam no próprio lote ou no banco de dados

---

### Requirement: Interface Web e Mobile Responsiva para Exportação e Importação

A tela **Financeiro & Extrato** (`/expenses`) SHALL oferecer ações acessíveis de **Exportar** e **Importar** com modais dedicados compatíveis com Web e Mobile, temas Light e Dark, viewports `390×844` e `1280×800`, e bloqueio de duplo clique durante operações assíncronas.

#### Scenario: Fluxo completo de exportação e importação via modais na tela de gastos

- **WHEN** o usuário abre os modais de Exportação ou Importação na tela `/expenses` em Desktop (`1280×800`) ou Mobile (`390×844`) nos temas Light ou Dark
- **THEN** os controles de formato (`.xlsx`, `.csv`, Google Planilhas), download de template, seleção de arquivo/URL, revisão na pré-visualização (incluindo remoção de duplicatas e ajuste de colunas) e confirmação SHALL permanecer legíveis sem overflow horizontal e com feedback de loading bloqueando cliques repetidos
