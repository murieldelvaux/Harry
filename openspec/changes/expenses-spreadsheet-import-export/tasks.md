# Tasks: Exportação e Importação de Gastos via Excel, CSV e Google Planilhas

## 1. Contratos Compartilhados (`packages/shared`)

- [x] 1.1 Adicionar em `packages/shared/src/dtos.ts` os schemas Zod (`.strict()`) e interfaces TypeScript para exportação (`ExportExpensesQueryDtoSchema`, `ExportGoogleSheetsDtoSchema`, `ExportGoogleSheetsResponseDto`), pré-visualização (`ColumnMappingDtoSchema`, `ImportPreviewRowDto`, `ImportExpensesPreviewResponseDto`, `ImportGoogleSheetsPreviewDtoSchema`) e commit (`CommitImportExpenseItemDtoSchema`, `CommitExpensesImportDtoSchema`, `CommitExpensesImportResponseDto`).
- [x] 1.2 Exportar os novos tipos/schemas em `packages/shared/src/index.ts` e executar `npm run build:shared` para validar compilação sem erros.

## 2. Backend NestJS (`backend`) — Sem alterações destrutivas em Prisma

- [x] 2.1 Instalar a dependência `exceljs` em `backend/package.json` (e `@types/multer` em `devDependencies`, se necessário) e confirmar que `backend/prisma/schema.prisma` permanece intacto (reutilizando `Expense.rawSource` e índices existentes).
- [x] 2.2 Criar `backend/src/modules/expenses/expenses-spreadsheet.service.ts` implementando:
  - Geração de planilha `.xlsx` (abas `Lançamentos` e `Resumo`) e `.csv` (UTF-8 BOM + `;`) via `exceljs`, com sanitização contra Formula Injection (`'`).
  - Geração da planilha template padrão Nexo `.xlsx` (abas `Lançamentos` e `Instruções`).
  - Parser de arquivos `.xlsx`/`.csv` e matrizes de valores (limite 5 MB, máx. 1.000 linhas), detecção automática de colunas (PT-BR/EN), normalização de datas/moedas e sinalização de possíveis duplicatas (`isDuplicate`).
- [x] 2.3 Criar `backend/src/modules/expenses/google-sheets-expenses.service.ts` implementando:
  - Extração e validação estrita anti-SSRF de `spreadsheetId` (allowlist `docs.google.com/spreadsheets/d/<ID>` e regex seguro).
  - Exportação para Google Sheets API v4 (`https://sheets.googleapis.com/v4/spreadsheets` + `values:batchUpdate` com `valueInputOption=RAW` e timeout de 15s) reutilizando `AuthService.getValidGoogleAccessToken(userId)`.
  - Leitura de metadados das abas e valores da planilha no Google Sheets API v4.
  - Tratamento de escopo insuficiente (`403` → `GOOGLE_SHEETS_REAUTH_REQUIRED` sanitizado) e suporte controlado a `dev_token_` em ambiente de desenvolvimento.
- [x] 2.4 Atualizar `backend/src/modules/expenses/expenses.module.ts` (importando `AuthModule`), `backend/src/modules/expenses/expenses.service.ts` (`findExportableExpenses` bloqueando `PRIVATE` do parceiro e `commitImportedExpenses` em `$transaction` com `rawSource`, evento SSE e no máximo 1 notificação resumida para itens `SHARED`) e `backend/src/modules/expenses/expenses.controller.ts` expondo os 6 novos endpoints com `FileInterceptor`, `ParseFilePipe`, `StreamableFile` e `@nestjs/throttler`.

## 3. Backend — Testes Unitários NestJS e Cenários de Segurança

- [x] 3.1 Criar `backend/src/__tests__/expenses-spreadsheet.spec.ts` cobrindo geração/leitura `.xlsx` e `.csv`, template, normalização de formatos BR/ISO/serial Excel, detecção automática de colunas e sinalização de duplicatas.
- [x] 3.2 Adicionar cenários negativos de segurança em `backend/src/__tests__/expenses-spreadsheet.spec.ts`:
  - Isolamento `PRIVATE` vs `SHARED` na exportação (parceiro com `sharePrivateExpenses = true` nunca tem gastos `PRIVATE` exportados).
  - Neutralização de Formula Injection (`=SUM`, `+cmd`, `-1+1`, `@IMPORTXML`).
  - Rejeição de uploads > 5 MB, tipos inválidos e > 1.000 linhas.
  - Bloqueio anti-SSRF em URLs/IDs maliciosos para Google Sheets e tratamento `403 GOOGLE_SHEETS_REAUTH_REQUIRED` sem vazamento de tokens.
  - Atomicidade do commit (`$transaction`), rejeição de `paidByUserId` fora do `householdId` e emissão de exatamente 1 notificação resumida quando houver itens `SHARED`.

## 4. Frontend Mobile & Web (`mobile`)

- [x] 4.1 Atualizar escopos Google OAuth em `mobile/src/hooks/useGoogleSignIn.ts` e `mobile/src/hooks/useGoogleCalendarAuth.ts` para incluir `https://www.googleapis.com/auth/spreadsheets`, e criar `mobile/src/hooks/useGoogleSheetsAuth.ts` para autorização incremental.
- [x] 4.2 Verificar/adicionar suporte nativo a download e compartilhamento de arquivos (`expo-file-system` / `expo-sharing`, se ainda ausentes em `mobile/package.json`) mantendo fallback Blob nativo no Web.
- [x] 4.3 Adicionar hooks e chamadas de API em `mobile/src/hooks/useExpenses.ts` (download `.xlsx`/`.csv`/template, export Google Sheets, preview arquivo, preview Google Sheets e commit com invalidação de `queryKeys.expenses.all`).
- [x] 4.4 Criar `mobile/src/components/ExpenseExportModal.tsx` (seleção de formato Excel/CSV/Google Sheets, escopo de filtro atual ou mês, feedback de loading, link clicável do Google Sheets e CTA de reautorização quando `GOOGLE_SHEETS_REAUTH_REQUIRED`).
- [x] 4.5 Criar `mobile/src/components/ExpenseImportModal.tsx` (wizard em 3 etapas: Origem/Template/URL Google Sheets → Pré-visualização com seletor de aba, mapeamento de colunas, badges de erro/duplicata e seleção de linhas → Resumo do resultado).
- [x] 4.6 Integrar os botões `Exportar` e `Importar` e os modais na tela `mobile/app/(tabs)/expenses.tsx` garantindo compatibilidade Light/Dark e responsividade Mobile/Desktop.

## 5. Validação Interativa via Playwright MCP

- [x] 5.1 Subir ambiente local (`http://localhost:8081`) e validar a tela `/expenses` + modais `ExpenseExportModal` e `ExpenseImportModal` usando Playwright MCP (`browser_navigate`, `browser_snapshot`, `browser_find`, `browser_click`, `browser_fill_form`, `browser_type`, `browser_select_option`).
- [x] 5.2 Validar layout e legibilidade em Mobile (`390×844`) e Desktop (`1280×800`) via `browser_resize`, nos temas Light e Dark via `browser_emulate_media`, coletando evidências com `browser_take_screenshot`.
- [x] 5.3 Auditar `browser_console_messages` (0 erros) e `browser_network_requests` / `browser_network_request` (confirmar ausência de vazamento de tokens Google/JWT).

## 6. Testes E2E (`e2e/helpers/mockApi.ts` e `e2e/expenses.spec.ts`)

- [x] 6.1 Atualizar `e2e/helpers/mockApi.ts` adicionando mocks para `/expenses/export`, `/expenses/import/template`, `/expenses/export/google-sheets`, `/expenses/import/preview`, `/expenses/import/google-sheets/preview` e `/expenses/import/commit`.
- [x] 6.2 Adicionar testes E2E em `e2e/expenses.spec.ts` cobrindo exportação Excel/CSV, exportação Google Sheets (sucesso e `GOOGLE_SHEETS_REAUTH_REQUIRED`), download de template, importação de arquivo com revisão/duplicatas e importação via URL do Google Planilhas.

## 7. Verificação Final

- [x] 7.1 Executar `npm run build:backend` e confirmar build limpo sem erros TypeScript.
- [x] 7.2 Executar `npm run test:backend` e confirmar 100% de aprovação nos testes unitários e de segurança.
- [x] 7.3 Executar `npm run test:e2e` e confirmar 100% de aprovação em toda a suíte Playwright.
- [x] 7.4 Executar `npm run openspec:validate` garantindo exit code `0`.
