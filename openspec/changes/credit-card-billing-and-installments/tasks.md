# Tasks: Fatura de Cartão de Crédito e Propagação Bidirecional de Parcelas

## 1. Contratos Compartilhados (`packages/shared`)

- [x] 1.1 Adicionar o enum `PaymentMethod` (`STANDARD`, `CREDIT_CARD`) em `packages/shared/src/enums.ts` e reexportar em `packages/shared/src/index.ts`.
- [x] 1.2 Estender `packages/shared/src/dtos.ts` com `paymentMethod`, `purchaseDate`, `billingMonth` (`YYYY-MM`) e `cardName` (com validação anti-PAN bloqueando 13–19 dígitos) em `CreateExpenseDtoSchema`, `UpdateExpenseDtoSchema`, `ExpenseDto` e `ParsedWhatsAppResultDto`.
- [x] 1.3 Estender os DTOs de importação em `packages/shared/src/dtos.ts` (`ImportPreviewRowDto`, `ImportExpensesPreviewResponseDto`, `CommitExpensesImportDtoSchema`, `CommitExpensesImportResponseDto`) com `isCreditCardBill`, `billingMonth`, `cardName`, `propagatePastInstallments`, `propagateFutureInstallments`, `projectedPastInstallments`, `projectedPastCount` e `projectedFutureCount`, e confirmar compilação via `npm run build:shared`.

## 2. Backend NestJS & Prisma (`backend`)

- [x] 2.1 Adicionar `enum PaymentMethod`, campos aditivos (`paymentMethod`, `purchaseDate`, `billingMonth`, `cardName`) e índices compostos (`@@index([userId, paymentMethod, date])`, `@@index([householdId, billingMonth])`) em `backend/prisma/schema.prisma` e gerar migration expand-only (`prisma migrate dev` + `prisma generate`) sem perda destrutiva.
- [x] 2.2 Atualizar `calculateInstallmentDate` em `backend/src/modules/expenses/expenses.service.ts` para usar aritmética modular euclidiana suportando offsets negativos (virada de ano) e ajustar `create`, `update` e `mapExpense` para aplicar a regra padrão `M + 1` no `CREDIT_CARD` (mantendo `purchaseDate` e jogando competência `date` para `billingMonth`, incluindo compras parceladas).
- [x] 2.3 Atualizar `backend/src/modules/expenses/expenses-spreadsheet.service.ts` para calcular `projectedPastInstallments` (`installmentNumber - 1`) e `projectedFutureInstallments` (`totalInstallments - installmentNumber`), incluir colunas `Pagamento`, `Data Compra` e `Cartão` na exportação `.xlsx`/`.csv`/Google Sheets e ajustar `buildDuplicateSignature` por mês de competência + parcela.
- [x] 2.4 Atualizar `commitImportedExpenses` em `backend/src/modules/expenses/expenses.service.ts` para suportar `isCreditCardBill` / `billingMonth` / `cardName` (preservando data da planilha em `purchaseDate` e ajustando competência `date` para `billingMonth`) e propagar parcelas anteriores e futuras conforme `propagatePastInstallments` e `propagateFutureInstallments`, com deduplicação contra o lote e contra o banco antes do `createMany`.
- [x] 2.5 Atualizar `backend/src/modules/ai-parser/ai-parser.service.ts` e `backend/src/modules/whatsapp/whatsapp.service.ts` para reconhecer gastos de cartão de crédito (`paymentMethod`, `cardName`) com delimitação `systemInstruction` vs entrada não confiável e validação Zod `.strict()`, lançando automaticamente para `M + 1` e confirmando o mês da fatura na resposta do WhatsApp.

## 3. Backend — Testes Unitários NestJS e Cenários de Segurança

- [x] 3.1 Criar `backend/src/__tests__/credit-card-billing.spec.ts` cobrindo `calculateInstallmentDate` negativo/virada de ano, lançamento avulso único e parcelado no `CREDIT_CARD` (`M + 1` e `billingMonth` customizado), propagação bidirecional (passadas + futuras) em faturas importadas, checkboxes independentes, deduplicação em faturas consecutivas e reconhecimento no `ai-parser`.
- [x] 3.2 Adicionar cenários negativos de segurança em `backend/src/__tests__/credit-card-billing.spec.ts`: bloqueio de número real de cartão (PAN 13–19 dígitos) em `cardName`, rejeição de `billingMonth` inválido e campos extras (`.strict()`), tentativa de Prompt Injection no `ai-parser` e isolamento estrito `PRIVATE` vs `SHARED` em todas as parcelas propagadas e exportações.

## 4. Frontend Mobile & Web (`mobile`)

- [x] 4.1 Atualizar os modais de criação e edição em `mobile/app/(tabs)/expenses.tsx` adicionando seletor de forma de pagamento (`À vista / Débito / Pix` vs `💳 Cartão de Crédito`), seletor editável de Mês da Fatura (pré-preenchido com `M + 1`) e campo opcional Nome do Cartão.
- [x] 4.2 Atualizar a renderização dos itens na lista do extrato em `mobile/app/(tabs)/expenses.tsx` para exibir o badge `💳 Cartão` (ou `💳 <cardName>`) e o subtítulo com a data original da compra (`Compra: DD/MM/AAAA`) mantendo o card limpo e responsivo em Mobile e Desktop.
- [x] 4.3 Atualizar `mobile/src/components/ExpenseImportModal.tsx` adicionando a opção "Importar como Fatura de Cartão de Crédito" (com seletor de `billingMonth` e campo opcional `cardName`), os dois checkboxes separados no preview ("Propagar parcelas anteriores" e "Propagar parcelas futuras", ambos ligados por padrão), badges por linha e resumo atualizado.

## 5. Validação Interativa via Playwright MCP

- [x] 5.1 Validar em `http://localhost:8081/expenses` via Playwright MCP (`browser_navigate`, `browser_snapshot`, `browser_find`, `browser_click`, `browser_fill_form`, `browser_type`) os fluxos de lançamento avulso no cartão (`M + 1`), visualização no extrato (badge + `Compra: DD/MM/AAAA`) e importação de fatura com checkboxes separados de parcelas passadas/futuras.
- [x] 5.2 Validar layout em Mobile (`390×844`) e Desktop (`1280×800`) via `browser_resize`, nos temas Light e Dark via `browser_emulate_media`, coletando evidências com `browser_take_screenshot`.
- [x] 5.3 Auditar `browser_console_messages` (0 erros) e `browser_network_requests` / `browser_network_request` (sem vazamento de tokens ou dados sensíveis).

## 6. Testes E2E (`e2e/helpers/mockApi.ts` e `e2e/expenses.spec.ts`)

- [x] 6.1 Atualizar `e2e/helpers/mockApi.ts` suportando `paymentMethod`, `purchaseDate`, `billingMonth`, `cardName` nos endpoints `/expenses` e propagação bidirecional + fatura de cartão em `/expenses/import/preview` e `/expenses/import/commit`.
- [x] 6.2 Adicionar testes E2E em `e2e/expenses.spec.ts` cobrindo lançamento avulso de cartão em Dezembro aparecendo em Janeiro (`M + 1`) com badge `💳` e data original da compra, e importação de fatura de Novembro para Dezembro com propagação anterior (`08/10` em Nov) e futura (`10/10` em Jan).

## 7. Verificação Final

- [x] 7.1 Executar `npm run build:backend` e `npx --workspace=mobile tsc --noEmit` confirmando compilação limpa sem erros.
- [x] 7.2 Executar `npm run test:backend` garantindo 100% de aprovação nos testes unitários e de segurança.
- [x] 7.3 Executar `npm run test:e2e` garantindo 100% de aprovação em toda a suíte Playwright.
- [x] 7.4 Executar `npm run openspec:validate` garantindo exit code `0`.
