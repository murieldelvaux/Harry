# Proposal: Exportação e Importação de Gastos via Excel, CSV e Google Planilhas

## Why

Usuários do módulo **Financeiro & Extrato** precisam extrair seus lançamentos (gastos e ganhos) para análise externa, conferência contábil ou backup em planilhas do Excel e Google Planilhas, bem como trazer históricos ou planilhas financeiras já existentes para dentro do app sem precisar redigitar cada lançamento manualmente. Hoje o aplicativo oferece apenas entrada unitária no modal ou via parser de WhatsApp (que redireciona planilhas para lista de compras), não havendo fluxo dedicado de exportação nem importação em lote com revisão e proteção de privacidade.

## What Changes

1. **Contratos Compartilhados (`packages/shared`)**:
   - Adicionar schemas Zod e DTOs para consulta de exportação (`ExportExpensesQueryDto`), exportação para Google Planilhas (`ExportGoogleSheetsDto`, `ExportGoogleSheetsResponseDto`), pré-visualização de importação (`ImportExpensesPreviewResponseDto`, `ImportPreviewRowDto`, `ColumnMappingDto`, `ImportGoogleSheetsPreviewDto`) e confirmação transacional (`CommitExpensesImportDto`, `CommitExpensesImportResponseDto`).
2. **Backend NestJS (`backend/src/modules/expenses`)**:
   - Adicionar a biblioteca `exceljs` em `backend/package.json` (evitando vulnerabilidades conhecidas de `xlsx@0.18.5` e habilitando formatação rica de planilhas).
   - Importar `AuthModule` em `ExpensesModule` para reutilizar `AuthService.getValidGoogleAccessToken(userId)` com descriptografia AES-256-GCM e renovação automática de token OAuth.
   - Implementar `ExpensesSpreadsheetService` e `GoogleSheetsExpensesService` com os seguintes endpoints protegidos por `JwtAuthGuard`:
     - `GET /api/v1/expenses/export`: exportação `.xlsx` (abas `Lançamentos` e `Resumo`) ou `.csv` (UTF-8 com BOM e delimitador `;`) via `StreamableFile`, respeitando filtros ativos e aplicando sanitização contra **Formula Injection**.
     - `GET /api/v1/expenses/import/template`: download de planilha modelo padrão Nexo (`.xlsx`) com abas `Lançamentos` e `Instruções`.
     - `POST /api/v1/expenses/export/google-sheets`: criação direta de planilha formatada na Google Sheets API v4 (`valueInputOption=RAW`), retornando link (`spreadsheetUrl`) e contagem de registros exportados.
     - `POST /api/v1/expenses/import/preview`: upload multipart (`.xlsx`/`.csv`, máx. 5 MB e 1.000 linhas) retornando detecção automática de colunas (PT-BR/EN), lista de abas, linhas normalizadas, erros de validação por linha e marcação de possíveis duplicatas.
     - `POST /api/v1/expenses/import/google-sheets/preview`: leitura de planilha do Google Planilhas por URL/ID (com validação estrita anti-SSRF) usando o mesmo contrato de pré-visualização.
     - `POST /api/v1/expenses/import/commit`: gravação atômica em `$transaction` Prisma com `rawSource` identificando a origem (`excel_import`, `csv_import`, `google_sheets_import`), emissão de eventos SSE (`EXPENSE_CREATED`) e envio de **1 única notificação resumida** aos parceiros caso haja lançamentos `SHARED`.
3. **Frontend Mobile & Web (`mobile`)**:
   - Ampliar os escopos Google OAuth (`useGoogleSignIn.ts`, `useGoogleCalendarAuth.ts`) e criar `useGoogleSheetsAuth.ts` para consentimento incremental do escopo `https://www.googleapis.com/auth/spreadsheets`.
   - Criar `ExpenseExportModal.tsx` (escolha entre Excel `.xlsx`, CSV `.csv` e Google Planilhas, usando os filtros atuais da tela ou mês completo) e `ExpenseImportModal.tsx` (wizard em 3 etapas: Origem/Template → Pré-visualização, ajuste de aba/colunas e revisão de duplicatas → Resumo do resultado).
   - Integrar botões `Exportar` e `Importar` na tela `mobile/app/(tabs)/expenses.tsx` e mutações em `mobile/src/hooks/useExpenses.ts`, com suporte completo a Web e Native (`expo-document-picker`, `expo-file-system`, `expo-sharing`) e temas Light/Dark.

## Capabilities

### New Capabilities
- `expenses-spreadsheet-io`: Exportação de lançamentos financeiros para Excel (`.xlsx`), CSV (`.csv`) e Google Planilhas, download de template padrão e importação em duas etapas (pré-visualização com mapeamento automático e detecção de duplicatas + commit transacional) com isolamento estrito de privacidade e proteções de segurança.

### Modified Capabilities
<!-- Nenhuma capability existente sofre alteração de requisitos; a integração preserva integralmente os invariantes de openspec/specs/security-and-privacy/spec.md. -->

## Scope

### In-Scope
- Exportação de gastos e ganhos filtrados para `.xlsx`, `.csv` e Google Sheets API v4.
- Download de planilha template `.xlsx` padrão Nexo.
- Importação de `.xlsx`, `.csv` e Google Sheets via pré-visualização interativa (seleção de aba, remapeamento de colunas, alerta de duplicatas, seleção/desmarcação de linhas) e confirmação transacional.
- Atualização de escopo OAuth do Google e fluxo de consentimento incremental quando o usuário ainda não autorizou Google Planilhas (`GOOGLE_SHEETS_REAUTH_REQUIRED`).
- Testes unitários/segurança no NestJS, validação interativa via Playwright MCP (`390×844` e `1280×800`, Light e Dark) e atualização da suíte E2E (`e2e/helpers/mockApi.ts` e `e2e/expenses.spec.ts`).

### Out-of-Scope
- Sincronização bidirecional contínua em segundo plano com Google Planilhas (webhooks do Drive / cron).
- Importação inteligente com LLM (Gemini) de extratos bancários PDF ou planilhas totalmente não tabulares.
- Migração do parser de planilhas existente em `backend/src/modules/ai-parser/ai-parser.service.ts` (será tratada em mudança separada, se necessário).
- Alteração no schema Prisma (`backend/prisma/schema.prisma`) ou criação de novas tabelas/migrations.

## Risks & Rollback

- **Risco 1 — Reconsentimento e verificação de escopo OAuth no Google Cloud**: Usuários conectados anteriormente possuem apenas escopos do Google Calendar, e o escopo `spreadsheets` pode exigir reautorização ou configuração na tela de consentimento OAuth.
  - *Mitigação*: Retornar erro estruturado `GOOGLE_SHEETS_REAUTH_REQUIRED` (HTTP 403) com botão de autorização incremental no modal e manter exportação/importação `.xlsx`/`.csv` 100% funcional sem depender do OAuth Google.
- **Risco 2 — Formula Injection em planilhas exportadas/importadas**: Células iniciadas por `=`, `+`, `-`, `@`, `\t` ou `\r` podem executar fórmulas ao abrir no Excel/Google Sheets.
  - *Mitigação*: Sanitizar campos textuais na exportação com apóstrofo `'` e usar `valueInputOption=RAW` na Google Sheets API.
- **Risco 3 — DoS / exaustão de memória ou SSRF na importação**: Planilhas muito grandes, corrompidas ou URLs manipuladas no endpoint de Google Sheets.
  - *Mitigação*: Limite de arquivo de 5 MB, máximo de 1.000 linhas por importação, timeout de 15s em chamadas externas, rate-limiting (`@nestjs/throttler`), validação estrita de `spreadsheetId` por regex (`^[a-zA-Z0-9_-]{15,120}$`) e allowlist exclusiva para `sheets.googleapis.com`.
- **Rollback**: Reversão via `git revert` dos arquivos criados/alterados no backend, `packages/shared`, `mobile` e `e2e`, mais remoção de `exceljs` do `backend/package.json`. Como não há alteração de schema Prisma nem migration, o rollback é imediato e sem perda de dados.

## Privacy & Integrations Impact

- **Privacidade (`PRIVATE` vs `SHARED`)**: Em conformidade estrita com `openspec/specs/security-and-privacy/spec.md`, a exportação **nunca** inclui registros `PRIVATE` do parceiro (mesmo quando `sharePrivateExpenses === true`); exporta apenas registros `PRIVATE` do próprio usuário autenticado e registros `SHARED` do seu `householdId`. Na importação, `userId` e `householdId` são sempre derivados do JWT no backend, e `paidByUserId` é validado como membro do mesmo `householdId`.
- **Integrações Externas**:
  - **Google**: Amplia escopos OAuth para incluir `https://www.googleapis.com/auth/spreadsheets`. Tokens permanecem criptografados em repouso (`AES-256-GCM`) e nunca são expostos ao frontend ou logs. Chamadas HTTP restritas a `https://sheets.googleapis.com`.
  - **Garmin, Strava, MFIT e WhatsApp**: Sem impacto nem alteração.

## Context7 MCP Consultations

- **NestJS (`/nestjs/docs.nestjs.com`)**: Validado uso de `FileInterceptor` + `ParseFilePipe` (`MaxFileSizeValidator`) para upload multipart e `StreamableFile` para streaming de arquivos binários com headers de download.
- **ExcelJS (`/exceljs/exceljs`)**: Validado uso de `workbook.xlsx.load(buffer)` e `workbook.xlsx.writeBuffer()` para processamento em memória sem gravação em disco.
- **Expo (`/websites/expo_dev`)**: Validado uso de `expo-document-picker` (`getDocumentAsync` em Web via `File` API e Native via URI em cache) e envio via `FormData`.

## Impact

- `packages/shared/src/dtos.ts`, `packages/shared/src/index.ts`
- `backend/package.json`, `backend/src/modules/expenses/*`
- `mobile/src/hooks/useGoogleSignIn.ts`, `mobile/src/hooks/useGoogleCalendarAuth.ts`, `mobile/src/hooks/useGoogleSheetsAuth.ts`, `mobile/src/hooks/useExpenses.ts`, `mobile/src/components/ExpenseExportModal.tsx`, `mobile/src/components/ExpenseImportModal.tsx`, `mobile/app/(tabs)/expenses.tsx`
- `backend/src/__tests__/*`, `e2e/helpers/mockApi.ts`, `e2e/expenses.spec.ts`
