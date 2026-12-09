# Proposal: Fatura de Cartão de Crédito e Propagação Bidirecional de Parcelas

## Why

Faturas de cartão de crédito reúnem compras efetuadas em um mês (ex.: Novembro) que só serão pagas e descontadas do orçamento no mês seguinte (ex.: Dezembro), além de conterem parcelas em andamento (ex.: `Lojas Edmil (09/10)`) cujo histórico anterior (`01/10..08/10`) e futuro (`10/10`) precisa aparecer nos meses correspondentes para controle financeiro real. Da mesma forma, gastos avulsos lançados no cartão de crédito em um mês (ex.: Dezembro, pelo App ou WhatsApp) precisam ser contabilizados automaticamente na fatura do mês seguinte (Janeiro).

## What Changes

1. **Modelo de Dados Prisma (`backend/prisma/schema.prisma`) — Migração Expand-Only**:
   - Criar enum `PaymentMethod` (`STANDARD`, `CREDIT_CARD`).
   - Adicionar colunas aditivas em `Expense`: `paymentMethod PaymentMethod @default(STANDARD)`, `purchaseDate DateTime?`, `billingMonth String?` (formato `YYYY-MM`) e `cardName String?`.
   - Adicionar índices compostos `@@index([userId, paymentMethod, date])` e `@@index([householdId, billingMonth])`.
2. **Contratos Compartilhados (`packages/shared`)**:
   - Exportar enum `PaymentMethod` e estender `CreateExpenseDtoSchema`, `UpdateExpenseDtoSchema`, `ExpenseDto` e `ParsedWhatsAppResultDto` com `paymentMethod`, `purchaseDate`, `billingMonth` e `cardName` (com validação que rejeita números reais de cartão/PAN em `cardName`).
   - Estender os DTOs de importação/preview/commit (`ImportPreviewRowDto`, `ImportExpensesPreviewResponseDto`, `CommitExpensesImportDtoSchema`, `CommitExpensesImportResponseDto`) com `isCreditCardBill`, `billingMonth`, `cardName`, `propagatePastInstallments`, `propagateFutureInstallments`, `projectedPastInstallments` e `projectedFutureInstallments`.
3. **Backend NestJS (`backend`)**:
   - Corrigir `calculateInstallmentDate(baseDate, offset)` para suportar offsets negativos via aritmética modular euclidiana (`((totalMonths % 12) + 12) % 12`) sem erros de módulo negativo ou shift de timezone.
   - Atualizar `ExpensesService.create` e `ExpensesService.update` para tratar `paymentMethod: CREDIT_CARD` com regra padrão **Mês Seguinte (`M + 1`)**, mantendo a data real da compra em `purchaseDate`, gravando a competência de pagamento em `date` (`billingMonth` editável) e iniciando parcelamentos no cartão a partir do `billingMonth`.
   - Atualizar `ExpensesSpreadsheetService` e `ExpensesService.commitImportedExpenses` para suportar:
     - Marcação da planilha importada como fatura de cartão (`isCreditCardBill`, `billingMonth`, `cardName`), preservando a data original de cada compra da planilha em `purchaseDate` e jogando o vencimento/competência (`date`) para `billingMonth`.
     - Propagação bidirecional de parcelas: **passadas** (`1 .. installmentNumber - 1`) e **futuras** (`installmentNumber + 1 .. totalInstallments`) com flags independentes (`propagatePastInstallments`, `propagateFutureInstallments`), compartilhando `installmentGroupId` e aplicando deduplicação no lote e no banco (por mês de competência + valor + descrição base + número da parcela).
     - Inclusão das colunas `Pagamento`, `Data Compra` e `Cartão` nas exportações `.xlsx`, `.csv` e Google Planilhas.
   - Atualizar `AiParserService` e `WhatsappService` para reconhecer menções a cartão de crédito (`"no cartão"`, `"no crédito"`, `"fatura"`, nome opcional do cartão) em texto/áudio com separação estrita de `systemInstruction` vs entrada não confiável e validação Zod `.strict()`, lançando automaticamente para `M + 1` e confirmando o mês da fatura na resposta.
4. **Frontend Mobile & Web (`mobile`)**:
   - `mobile/app/(tabs)/expenses.tsx`: adicionar seletor de forma de pagamento (`À vista / Débito / Pix` vs `💳 Cartão de Crédito`) nos modais de criação e edição, com campo editável de **Mês da Fatura** (pré-preenchido com `M + 1`) e **Nome do Cartão** (opcional); na listagem normal do extrato, exibir badge `💳 Cartão` (ou `💳 <cardName>`) e subtítulo `Compra: DD/MM/AAAA`.
   - `mobile/src/components/ExpenseImportModal.tsx`: adicionar opção **"Importar como Fatura de Cartão de Crédito"** com seletor do mês de pagamento (`billingMonth`) e nome opcional do cartão, além de dois checkboxes separados no preview (**Propagar parcelas anteriores** e **Propagar parcelas futuras**, ambos ligados por padrão) e contadores detalhados.

## Capabilities

### New Capabilities
- `credit-card-billing`: Lançamento e importação de gastos/faturas de cartão de crédito com competência por mês de pagamento (`M + 1` padrão editável), exibição detalhada no extrato com data original da compra, propagação bidirecional de parcelas (anteriores e futuras) e reconhecimento via WhatsApp (`ai-parser`).

### Modified Capabilities
<!-- Nenhuma capability existente tem seus requisitos alterados; preserva integralmente os invariantes de openspec/specs/security-and-privacy/spec.md. -->

## Scope

### In-Scope
- Migração aditiva no `backend/prisma/schema.prisma` (`PaymentMethod`, `purchaseDate`, `billingMonth`, `cardName` e índices).
- Lançamentos avulsos (únicos e parcelados) em Cartão de Crédito no app com regra padrão `M + 1`, `billingMonth` editável e `cardName` opcional.
- Exibição dos itens de cartão na lista normal do extrato do mês de pagamento com badge `💳 Cartão` (ou nome do cartão) e subtítulo da data original da compra, contabilizados em saldo, análise e fechamento 50/50.
- Importação de planilhas (`.xlsx`, `.csv` e Google Planilhas) marcada como fatura de cartão com escolha de `billingMonth` + dois toggles independentes de propagação de parcelas (anteriores e futuras) + deduplicação contra faturas consecutivas.
- Reconhecimento de cartão de crédito no `ai-parser` / `WhatsappService` com proteção contra Prompt Injection e validação Zod `.strict()`.
- Testes unitários/segurança NestJS, validação interativa Playwright MCP (Mobile/Desktop, Light/Dark) e suíte E2E Playwright.

### Out-of-Scope
- Cadastro dedicado de cartões de crédito (`CreditCard` table) com limite, bandeira ou cálculo automático por dia de fechamento/vencimento.
- Card agrupado/colapsável de fatura no extrato (decisão explícita por itens individuais na lista normal do mês de pagamento).
- Quitação parcial ou pagamento avulso de fatura no app.
- Migração retroativa automática de gastos antigos já salvos no banco antes desta feature.

## Risks & Rollback

- **Risco 1 — Aritmética de datas em parcelas retroativas**: Em JavaScript, `%` com números negativos retorna negativo (ex.: `-1 % 12 === -1`), o que quebraria o cálculo de meses anteriores em viradas de ano.
  - *Mitigação*: Usar módulo euclidiano (`((totalMonths % 12) + 12) % 12`) e `Math.floor(totalMonths / 12)` em `calculateInstallmentDate`, com testes cobrindo virada de ano e dias 29/30/31.
- **Risco 2 — Duplicação ao importar faturas consecutivas (Novembro e Dezembro)**: Uma compra `08/10` em Novembro e `09/10` em Dezembro geraria sobreposição se a deduplicação não considerar a competência + parcela.
  - *Mitigação*: Deduplicar por mês de competência (`YYYY-MM`) + valor + descrição base normalizada + número/total da parcela tanto no lote quanto no banco antes do `createMany`.
- **Risco 3 — Prompt Injection e dados sensíveis via WhatsApp / `cardName`**: Usuário ou atacante tentar injetar comandos no `ai-parser` ou digitar número completo de cartão em `cardName`.
  - *Mitigação*: Manter `systemInstruction` separado do dado não confiável no `ai-parser`, validar 100% da saída com Zod `.strict()`, e rejeitar padrões numéricos de PAN (13–19 dígitos) em `cardName`.
- **Rollback**: A migration Prisma é 100% aditiva (`CREATE TYPE` + `ADD COLUMN` com default/nullable); o código pode ser revertido via `git revert` sem downtime nem perda de dados.

## Privacy & Integrations Impact

- **Privacidade (`PRIVATE` vs `SHARED`)**: Em conformidade com `openspec/specs/security-and-privacy/spec.md`, toda criação, edição, importação de fatura e propagação de parcelas (anteriores e futuras) preserva estritamente `userId` e `householdId` validados pelo backend. Exportações continuam nunca incluindo registros `PRIVATE` do parceiro.
- **Integrações Externas**:
  - **WhatsApp / Gemini (`ai-parser`)**: Passa a extrair `paymentMethod` e `cardName` sob delimitação estrita de prompt e schema Zod `.strict()`.
  - **Google Sheets**: Usa o mesmo fluxo OAuth já existente sem novos escopos.
  - **Garmin, Strava, MFIT**: Sem impacto.

## Context7 MCP Consultations

- **Prisma (`/prisma/web`)**: Validado o padrão **expand-and-contract** para adição segura de `enum` com `@default`, colunas nullable e criação de índices sem perda destrutiva em PostgreSQL.
- **NestJS (`/nestjs/docs.nestjs.com`)** e **Expo (`/websites/expo_dev`)**: Consultados nesta sessão para contratos de API, validação e pickers/modais multiplataforma.

## Impact

- `backend/prisma/schema.prisma` + nova migration Prisma aditiva
- `packages/shared/src/enums.ts`, `packages/shared/src/dtos.ts`
- `backend/src/modules/expenses/*`, `backend/src/modules/ai-parser/ai-parser.service.ts`, `backend/src/modules/whatsapp/whatsapp.service.ts`
- `mobile/src/components/ExpenseImportModal.tsx`, `mobile/app/(tabs)/expenses.tsx`, `mobile/src/hooks/useExpenses.ts`
- `backend/src/__tests__/*`, `e2e/helpers/mockApi.ts`, `e2e/expenses.spec.ts`
