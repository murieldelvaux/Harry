# Design: Exportação e Importação de Gastos via Excel, CSV e Google Planilhas

## 1. Contexto e Objetivos

A tela **Financeiro & Extrato** ([expenses.tsx](file:///Users/murieldaher/Desktop/mestrado/nexo/mobile/app/(tabs)/expenses.tsx)) já possui filtros completos (`month`, `startDate`/`endDate`, `scope`, `type`) e o backend ([expenses.service.ts](file:///Users/murieldaher/Desktop/mestrado/nexo/backend/src/modules/expenses/expenses.service.ts)) já possui `AuthService.getValidGoogleAccessToken(userId)` em [auth.service.ts](file:///Users/murieldaher/Desktop/mestrado/nexo/backend/src/modules/auth/auth.service.ts) com criptografia AES-256-GCM e renovação automática de `refresh_token`.

Este design define uma arquitetura híbrida e segura para:
1. Exportar lançamentos filtrados para **Excel (`.xlsx`)**, **CSV (`.csv`)** e **Google Planilhas (Google Sheets API v4)**.
2. Disponibilizar download de **Template `.xlsx`** padrão Nexo.
3. Importar planilhas **`.xlsx`**, **`.csv`** e **Google Planilhas** em duas etapas (**Pré-visualização/Revisão → Commit transacional**), com detecção automática de colunas, detecção de possíveis duplicatas, preservação de isolamento `PRIVATE`/`SHARED` e zero alterações destrutivas no banco.

---

## 2. Arquitetura e Fronteiras de Confiança (Trust Boundaries)

```mermaid
flowchart TD
    subgraph Client["Cliente Mobile / Web (Fronteira Não Confiável)"]
        UI["ExpensesScreen + ExportModal + ImportModal"]
        OAuthClient["expo-auth-session (OAuth Google PKCE + scope spreadsheets)"]
        Picker["expo-document-picker / Web File API / Blob & Sharing"]
    end

    subgraph ApiBoundary["Fronteira de Segurança da API NestJS"]
        Jwt["JwtAuthGuard + CurrentUser"]
        Throttle["@nestjs/throttler"]
        Pipes["Multer (5MB max) + Zod ValidationPipe (.strict()) + Anti-SSRF Validator"]
    end

    subgraph BackendCore["Módulo Expenses (Zona Confiável)"]
        Ctrl["ExpensesController (/api/v1/expenses/*)"]
        ExpSvc["ExpensesService (Escopo PRIVATE/SHARED + $transaction)"]
        SheetSvc["ExpensesSpreadsheetService (exceljs: parse, export, formula-guard, duplicatas)"]
        GoogleSvc["GoogleSheetsExpensesService (Allowlist sheets.googleapis.com)"]
        AuthSvc["AuthService.getValidGoogleAccessToken (AES-256-GCM decrypt + refresh)"]
        Notify["NotificationsService (1 alerta resumido SHARED) + RealtimeService (SSE)"]
    end

    subgraph External["Serviços Externos & Persistência"]
        DB[("PostgreSQL / Prisma (Tabela Expense)")]
        GoogleAPI["Google Sheets API v4 (https://sheets.googleapis.com) — Dado Externo Não Confiável"]
    end

    UI -->|"JWT Bearer / Multipart / JSON"| Jwt
    OAuthClient -->|"PKCE code"| AuthSvc
    Picker -->|"Arquivo .xlsx/.csv <= 5MB"| Jwt
    Jwt --> Throttle --> Pipes --> Ctrl
    Ctrl --> ExpSvc
    Ctrl --> SheetSvc
    Ctrl --> GoogleSvc
    GoogleSvc --> AuthSvc
    GoogleSvc <-->|"HTTPS timeout 15s (RAW / Allowlist)"| GoogleAPI
    ExpSvc <-->|"Queries scoped por userId/householdId"| DB
    ExpSvc --> Notify
```

> **Invariante de Confiança**: Arquivos enviados pelo usuário (`.xlsx`/`.csv`) e células retornadas pela Google Sheets API são tratados estritamente como **dados não confiáveis**. Nenhuma fórmula é avaliada no servidor, nenhuma URL arbitrária fornecida pelo usuário é chamada pelo servidor, e nenhum token Google sai do backend.

---

## 3. Fluxos de Sequência (Caminho Feliz e Erros/Segurança)

### 3.1 Fluxo de Exportação (`.xlsx`, `.csv` e Google Planilhas)

```mermaid
sequenceDiagram
    actor U as Usuário
    participant FE as ExpenseExportModal
    participant API as ExpensesController
    participant EXP as ExpensesService
    participant XLS as ExpensesSpreadsheetService
    participant GS as GoogleSheetsExpensesService
    participant GAPI as Google Sheets API v4

    U->>FE: Seleciona formato e aciona Exportar
    alt Formato Excel (.xlsx) ou CSV (.csv)
        FE->>API: GET /expenses/export?format=xlsx&month=... (JWT)
        API->>EXP: findExportableExpenses(userId, filters)
        Note over EXP: Exclui PRIVATE de parceiro mesmo se sharePrivateExpenses=true
        EXP-->>API: Lista de lançamentos + resumo
        API->>XLS: generateWorkbookBuffer / generateCsvBuffer (aplica guard contra Formula Injection)
        XLS-->>API: Buffer
        API-->>FE: 200 StreamableFile (Content-Disposition: attachment)
        FE-->>U: Download (Web Blob) / Share sheet (Native)
    else Formato Google Planilhas
        FE->>API: POST /expenses/export/google-sheets (JWT + filtros + título)
        API->>EXP: findExportableExpenses(userId, filters)
        API->>GS: exportToSpreadsheet(userId, expenses, title)
        GS->>GAPI: POST /v4/spreadsheets + PUT values?valueInputOption=RAW
        alt Sucesso (200)
            GAPI-->>GS: { spreadsheetId, spreadsheetUrl }
            GS-->>FE: 201 { spreadsheetId, spreadsheetUrl, exportedCount }
            FE-->>U: Exibe link clicável para abrir no Google Planilhas
        else Token ausente
            GS-->>FE: 400 "Conecte sua conta Google..."
        else Google retorna 403 insufficientPermissions
            GAPI-->>GS: 403 insufficient_scope
            GS-->>FE: 403 { code: "GOOGLE_SHEETS_REAUTH_REQUIRED" }
            FE-->>U: Exibe botão "Autorizar Google Planilhas" (OAuth incremental)
        end
    end
```

### 3.2 Fluxo de Importação em Duas Etapas (Preview → Commit)

```mermaid
sequenceDiagram
    actor U as Usuário
    participant FE as ExpenseImportModal
    participant API as ExpensesController
    participant XLS as ExpensesSpreadsheetService
    participant GS as GoogleSheetsExpensesService
    participant EXP as ExpensesService
    participant DB as PostgreSQL (Prisma)
    participant NOTIF as NotificationsService

    U->>FE: Escolhe Arquivo (.xlsx/.csv) ou URL/ID Google Sheets
    alt Upload de Arquivo
        FE->>API: POST /expenses/import/preview (multipart/form-data <= 5MB)
        API->>XLS: parseAndPreview(buffer, fileName, sheetName?, columnMapping?)
    else Google Planilhas
        FE->>API: POST /expenses/import/google-sheets/preview ({ spreadsheetUrlOrId, sheetName?, columnMapping? })
        API->>GS: validateSpreadsheetId(input)
        alt Host fora de docs.google.com ou ID inválido (SSRF)
            GS-->>FE: 400 "URL ou ID do Google Planilhas inválido"
        else ID válido
            GS->>XLS: parseRowsAndPreview(values, sheetNames, ...)
        end
    end

    XLS->>EXP: findExistingSignaturesForDuplicateCheck(userId, householdId, dateRange)
    EXP-->>XLS: Assinaturas (data + valor + descrição normalizada)
    XLS-->>FE: 200 { sheets, detectedColumns, columnMapping, rows (com errors e isDuplicate), summary }

    U->>FE: Revisa pré-visualização, desmarca duplicatas e confirma
    FE->>API: POST /expenses/import/commit (Zod .strict(), rows[], source)
    API->>EXP: commitImportedExpenses(userId, dto)
    EXP->>EXP: Valida householdId e paidByUserId pertence ao mesmo lar
    EXP->>DB: $transaction (createMany/create dos N itens com rawSource)
    alt Falha em qualquer item
        DB-->>EXP: Rollback automático
        EXP-->>FE: 400/500 sem gravação parcial
    else Sucesso
        DB-->>EXP: N registros criados
        EXP->>NOTIF: Se houver M itens SHARED, envia 1 única notificação resumida
        EXP-->>FE: 201 { createdCount, sharedCount, privateCount }
    end
```

---

## 4. Contratos de API, Formato da Planilha e DTOs (`packages/shared`)

### 4.1 Endpoints

| Método & Rota | Entrada | Saída | Segurança / Limites |
|---|---|---|---|
| `GET /api/v1/expenses/export` | Query: `format` (`xlsx` \| `csv`), `month`, `startDate`, `endDate`, `scope`, `type`, `category` | Binário `StreamableFile` + `Content-Disposition` | JWT + exclui `PRIVATE` do parceiro + Formula Guard |
| `GET /api/v1/expenses/import/template` | — | Binário `.xlsx` modelo (`Lançamentos` + `Instruções`) | JWT |
| `POST /api/v1/expenses/export/google-sheets` | JSON Zod `.strict()`: `{ title?, month?, startDate?, endDate?, scope?, type?, category? }` | `201`: `{ spreadsheetId, spreadsheetUrl, title, exportedCount }` | JWT + Allowlist `sheets.googleapis.com` + `RAW` |
| `POST /api/v1/expenses/import/preview` | Multipart `file` + form fields opcionais `sheetName`, `columnMapping` (JSON) | `200`: `ImportExpensesPreviewResponseDto` | JWT + 5 MB max + MIME/ext allowlist + máx. 1.000 linhas |
| `POST /api/v1/expenses/import/google-sheets/preview` | JSON Zod `.strict()`: `{ spreadsheetUrlOrId, sheetName?, columnMapping? }` | `200`: `ImportExpensesPreviewResponseDto` | JWT + Regex `spreadsheetId` anti-SSRF + máx. 1.000 linhas |
| `POST /api/v1/expenses/import/commit` | JSON Zod `.strict()`: `{ source, items: CommitImportExpenseItemDto[] }` | `201`: `{ createdCount, sharedCount, privateCount, skippedCount }` | JWT + máx. 1.000 itens + `$transaction` + validação `householdId`/`paidByUserId` |

### 4.2 Estrutura das Colunas da Planilha (Aba `Lançamentos`)

| Coluna | Sinônimos Aceitos na Detecção Automática | Formato na Exportação / Template | Regra de Normalização na Importação |
|---|---|---|---|
| `Data` | `data`, `date`, `dia`, `dt`, `vencimento`, `competencia` | `DD/MM/AAAA` | Aceita `DD/MM/AAAA`, `YYYY-MM-DD`, `Date` nativo e serial numérico do Excel (UTC 12:00:00Z). |
| `Descrição` | `descrição`, `descricao`, `description`, `titulo`, `título`, `item`, `estabelecimento`, `histórico` | Texto sanitizado | Obrigatório, `trim()`, máx. 200 caracteres. |
| `Valor` | `valor`, `amount`, `quantia`, `preço`, `preco`, `total`, `value` | Numérico `#,##0.00` (positivo; tipo indica entrada/saída) | Aceita `1.234,56`, `1234.56`, `R$ 50,00`; se negativo sem coluna Tipo, converte para `EXPENSE` com valor absoluto. |
| `Tipo` | `tipo`, `type`, `natureza`, `movimento`, `entrada/saída` | `Gasto` / `Ganho` | Mapeia `Gasto`, `Despesa`, `Saída`, `EXPENSE` → `EXPENSE`; `Ganho`, `Receita`, `Entrada`, `INCOME` → `INCOME` (default: `EXPENSE`). |
| `Categoria` | `categoria`, `category`, `grupo` | Label PT-BR (ex.: `Mercado`) | Aceita enum exato (`FOOD_MARKET`), label PT-BR (`Mercado`, `Restaurante`, `Moradia`, etc.) ou fallback para `OTHER`. |
| `Escopo` | `escopo`, `scope`, `visibilidade`, `divisão` | `Compartilhado` / `Privado` | Mapeia `Compartilhado`, `Casal`, `SHARED` → `SHARED` (se houver `householdId`); `Privado`, `Individual`, `PRIVATE` → `PRIVATE` (default: `SHARED` se tiver lar, senão `PRIVATE`). |
| `Pago por` | `pago por`, `pagador`, `paid by`, `paidby`, `responsável` | Nome do membro | Tenta casar nome/email com membros do `householdId`; fallback para o usuário autenticado. |
| `Parcela` | `parcela`, `installment` | `1/3` (somente leitura na exportação) | Informativo na exportação; na importação, linhas já parceladas entram como lançamentos individuais da respectiva data. |

---

## 5. ADRs (Architecture Decision Records)

### ADR-001: Adoção de `exceljs` no Backend para Gastos
- **Decisão**: Instalar `exceljs` em `backend/package.json` para leitura e escrita `.xlsx`/`.csv` do módulo `expenses`.
- **Prós**: Sem CVEs de Prototype Pollution/ReDoS presentes na `xlsx@0.18.5`; API assíncrona baseada em buffer/stream; suporte nativo a múltiplas abas, largura de colunas, congelamento de cabeçalho e formato numérico monetário.
- **Contras**: Adiciona uma dependência ao `backend/package.json` (pacote puro JS, sem binários nativos).
- **Segurança & Performance**: Leitura estritamente via `workbook.xlsx.load(buffer)` com limite de 5 MB e 1.000 linhas, evitando exaustão de heap.

### ADR-002: Escopo Google OAuth Incremental (`spreadsheets`)
- **Decisão**: Solicitar `https://www.googleapis.com/auth/spreadsheets` nos fluxos Google OAuth e fornecer um fluxo incremental dedicado (`useGoogleSheetsAuth`) quando um usuário conectado apenas ao Calendar receber `403 GOOGLE_SHEETS_REAUTH_REQUIRED`.
- **Prós**: Permite tanto criar planilhas (exportação) quanto ler planilhas selecionadas pelo usuário por URL/ID (importação) sem exigir o escopo amplo `drive` (leitura de todos os arquivos do Drive).
- **Contras**: Usuários já conectados anteriormente precisarão conceder permissão uma única vez no modal ao usar Google Planilhas.
- **Segurança**: Tokens criptografados em repouso (AES-256-GCM) no PostgreSQL; escopo menor que `drive` completo; chamadas restritas à allowlist `https://sheets.googleapis.com`.

### ADR-003: Importação Stateless em Duas Fases (Preview + Commit)
- **Decisão**: O endpoint `preview` retorna os dados parseados e validados sem gravar no banco; o cliente envia os itens confirmados no endpoint `commit`.
- **Prós**: Zero tabelas temporárias ou jobs de expiração no PostgreSQL; o usuário pode inspecionar, corrigir mapeamento de colunas e desmarcar duplicatas antes de gravar.
- **Contras**: O payload do `commit` reenvia até 1.000 itens em JSON (~150–300 KB).
- **Segurança**: Todo item enviado no `commit` é revalidado integralmente no backend via Zod `.strict()`, e `userId`/`householdId` são sempre impostos pelo JWT.

### ADR-004: Isolamento Estrito de Privacidade na Exportação (`PRIVATE` do Parceiro)
- **Decisão**: Criar `findExportableExpenses(userId, filters)` que **sempre** exclui registros `PRIVATE` cujo `userId !== currentUserId`, independentemente da preferência `sharePrivateExpenses` do parceiro.
- **Prós**: Impede exfiltração em massa de dados pessoais do parceiro via arquivos ou planilhas no Google Drive do usuário.
- **Contras**: Caso um usuário queira exportar os próprios gastos privados, ele mesmo deve realizar a exportação na sua sessão.

### ADR-005: Proteção contra Formula Injection e SSRF
- **Decisão**: (1) Na exportação `.xlsx`/`.csv`, prefixar com `'` qualquer string iniciada por `=`, `+`, `-`, `@`, `\t`, `\r`; no Google Sheets usar `valueInputOption=RAW`. (2) Na importação Google Sheets, aceitar apenas IDs que casem com `^[a-zA-Z0-9_-]{15,120}$` extraídos exclusivamente de URLs com `hostname === 'docs.google.com'` e `pathname` iniciado por `/spreadsheets/d/`.
- **Prós**: Mitiga execução de fórmulas maliciosas em planilhas locais e elimina vetores de SSRF no backend.

---

## 6. Checklist de Revisão Prisma

- **Alteração em `backend/prisma/schema.prisma`**: **Nenhuma** (0 migrations, 0 risco de perda destrutiva).
- **Tipos monetários e datas**: Reutiliza `Expense.amount` (`Decimal(10, 2)`) e `Expense.date` (`DateTime` gravado em UTC ao meio-dia `12:00:00.000Z` para evitar deslocamento de fuso horário, seguindo padrão já adotado em `calculateInstallmentDate`).
- **Rastreabilidade (`rawSource`)**: Reaproveita o campo `rawSource String?` já existente (`'excel_import'`, `'csv_import'`, `'google_sheets_import'`).
- **Índices existentes (`@@index`)**: Os índices `[userId, scope]`, `[householdId, scope]` e `[date]` no modelo `Expense` atendem diretamente às queries de exportação e à janela de busca de duplicatas na importação.
- **Criptografia de campos sensíveis**: `User.googleAccessToken` e `User.googleRefreshToken` permanecem criptografados via `TokenCryptoService` (AES-256-GCM).
- **Impacto em `seed.ts` e `packages/shared`**: `seed.ts` não é afetado; `packages/shared` recebe apenas novos DTOs/schemas aditivos.

---

## 7. Plano de Testes

### 7.1 Testes Unitários e de Segurança Backend (`npm run test:backend`)
Adicionar suíte em `backend/src/__tests__/expenses-spreadsheet.spec.ts` cobrindo:
- Geração e leitura round-trip `.xlsx` (2 abas) e `.csv` (BOM + `;`) via `exceljs`.
- Sanitização contra Formula Injection (`=SUM`, `+cmd`, `-1+1`, `@IMPORTXML`) na exportação.
- Isolamento de privacidade: parceiro com `sharePrivateExpenses = true` tem seus gastos `PRIVATE` excluídos da exportação.
- Detecção automática de colunas (PT-BR e EN), normalização de datas/moedas BR e marcação de duplicatas (`isDuplicate`).
- Rejeição de arquivo > 5 MB, tipo inválido ou > 1.000 linhas.
- Rejeição anti-SSRF no endpoint Google Sheets (URLs internas/IPs/hosts não oficiais e `spreadsheetId` malformado).
- Mapeamento de `403 insufficientPermissions` do Google para `GOOGLE_SHEETS_REAUTH_REQUIRED` sem vazar token/segredo.
- Commit transacional atômico: rollback quando item falha, `paidByUserId` de outro lar rejeitado e emissão de exatamente **1** notificação resumida para itens `SHARED`.

### 7.2 Validação Interativa via Playwright MCP (`http://localhost:8081`)
- Navegar para `/expenses`, inspecionar árvore e snapshots com `browser_snapshot` e `browser_find`.
- Testar interações reais nos modais `ExpenseExportModal` e `ExpenseImportModal` (seleção de formato `.xlsx`/`.csv`/Google Sheets, upload de arquivo de teste, revisão de preview, commit).
- Validar viewports **Mobile (`390×844`)** e **Desktop (`1280×800`)** via `browser_resize`, e temas **Light** e **Dark** via `browser_emulate_media`.
- Auditar `browser_console_messages` (0 erros) e `browser_network_requests`/`browser_network_request` (sem vazamento de tokens Google/JWT).
- Capturar evidências visuais com `browser_take_screenshot`.

### 7.3 Testes E2E Automatizados (`e2e/helpers/mockApi.ts` + `e2e/expenses.spec.ts`)
- Atualizar `e2e/helpers/mockApi.ts` com mocks para os 6 novos endpoints (`/expenses/export`, `/expenses/import/template`, `/expenses/export/google-sheets`, `/expenses/import/preview`, `/expenses/import/google-sheets/preview`, `/expenses/import/commit`), incluindo cenário simulado de `GOOGLE_SHEETS_REAUTH_REQUIRED`.
- Adicionar cenários em `e2e/expenses.spec.ts`:
  1. Exportar extrato em Excel (`.xlsx`) e CSV (`.csv`) verificando evento de download e filtros aplicados.
  2. Exportar para Google Planilhas (sucesso com link + fluxo de erro `403 GOOGLE_SHEETS_REAUTH_REQUIRED`).
  3. Baixar template `.xlsx` e importar planilha com pré-visualização, alerta de duplicata, desmarcação e confirmação atualizando o extrato.
  4. Importar a partir de link do Google Planilhas com preview e commit.
