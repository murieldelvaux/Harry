# Design: Fatura de Cartão de Crédito e Propagação Bidirecional de Parcelas

## 1. Contexto e Estratégia Geral

Atualmente `Expense.date` representa simultaneamente a data da compra e a competência mensal usada por:
- Listagem e resumo do extrato (`GET /expenses`)
- Análise por categoria/evolução (`GET /expenses/analytics`)
- Prévia e fechamento de contas 50/50 (`GET /expenses/settlements/preview`, `POST /expenses/settlements`)

Para garantir que **todos** esses cálculos passem a refletir compras de cartão de crédito automaticamente no **mês de pagamento da fatura** (`billingMonth`), mantendo o histórico da data real em que a compra ocorreu (`purchaseDate`), adotamos a seguinte modelagem:
- **`Expense.date`**: passa a representar a **data de competência / pagamento** (para `STANDARD`, igual à data da compra; para `CREDIT_CARD`, deslocada para o `billingMonth`, padrão `M + 1`).
- **`Expense.purchaseDate`**: guarda a data original da compra (ex.: `22/11/2026`), exibida como subtítulo nos itens de cartão no extrato e preservada nas exportações.
- **`Expense.paymentMethod`**: enum `PaymentMethod` (`STANDARD` | `CREDIT_CARD`, default `STANDARD`).
- **`Expense.billingMonth`**: string `YYYY-MM` opcional (ex.: `"2026-12"`).
- **`Expense.cardName`**: apelido opcional do cartão (ex.: `"Nubank"`, `"Itaú"`), com bloqueio contra números completos de cartão (PAN).

---

## 2. Arquitetura e Fronteiras de Confiança (Trust Boundaries)

```mermaid
flowchart TD
    subgraph UntrustedInputs["Entradas Não Confiáveis"]
        App["Mobile / Web (ExpensesScreen + ExpenseImportModal)"]
        Wpp["WhatsApp Webhook (Texto / Áudio / Legenda)"]
        Sheet["Planilha (.xlsx / .csv / Google Sheets)"]
    end

    subgraph SecurityBoundary["Fronteira de Segurança NestJS"]
        Guards["JwtAuthGuard / HMAC-SHA256 + @nestjs/throttler"]
        Zod["Zod .strict() (billingMonth YYYY-MM, anti-PAN cardName, PaymentMethod)"]
        PromptIso["AiParserService: systemInstruction separado de <untrusted_user_message>"]
    end

    subgraph TrustedCore["Núcleo Confiável (Backend)"]
        ExpSvc["ExpensesService (M+1 default, calculateInstallmentDate euclidiano, dedup + createMany)"]
        SheetSvc["ExpensesSpreadsheetService (parseInstallmentInfo + preview bidirecional)"]
        WppSvc["WhatsappService (persiste M+1 e responde mês da fatura)"]
        DB[("PostgreSQL / Prisma (Expense + PaymentMethod)")]
    end

    App -->|"HTTPS + JWT"| Guards
    Sheet -->|"Upload / Sheets API"| Guards
    Wpp -->|"Webhook"| Guards
    Guards --> Zod --> ExpSvc
    Guards --> Zod --> SheetSvc --> ExpSvc
    Guards --> PromptIso --> Zod --> WppSvc
    ExpSvc <-->|"Queries scoped userId/householdId"| DB
    WppSvc -->|"create()"| DB
```

---

## 3. Diagramas de Fluxo (Sequência)

### 3.1 Importação de Fatura de Cartão com Propagação Bidirecional

```mermaid
sequenceDiagram
    actor U as Usuário
    participant FE as ExpenseImportModal
    participant API as ExpensesController
    participant XLS as ExpensesSpreadsheetService
    participant EXP as ExpensesService
    participant DB as PostgreSQL (Prisma)

    U->>FE: Envia planilha da fatura de Novembro
    FE->>API: POST /expenses/import/preview (ou google-sheets/preview)
    API->>XLS: parseAndPreview (detecta parcelas ex.: Lojas Edmil 09/10)
    XLS-->>FE: Rows com installmentNumber=9, totalInstallments=10, projectedPast=8, projectedFuture=1

    U->>FE: Marca "Fatura de Cartão", escolhe billingMonth=2026-12, cardName="Nubank"
    U->>FE: Mantém checkboxes "Propagar anteriores" e "Propagar futuras" e confirma
    FE->>API: POST /expenses/import/commit (Zod .strict())
    API->>EXP: commitImportedExpenses(userId, dto)
    EXP->>EXP: Valida userId/householdId, anti-PAN em cardName, ajusta date -> 2026-12 mantendo purchaseDate
    EXP->>EXP: Gera parcelas 01/10..08/10 (Abr..Nov/2026) e 10/10 (Jan/2027) com mesmo installmentGroupId
    EXP->>DB: findMany (intervalo das parcelas geradas para deduplicação)
    DB-->>EXP: Assinaturas já existentes no banco
    EXP->>EXP: Filtra parcelas duplicadas (lote e banco)
    EXP->>DB: $transaction { createMany(registros originais + passados + futuros) }
    alt Falha de banco
        DB-->>EXP: Rollback
        EXP-->>FE: 500 sanitizado (sem vazar detalhes internos)
    else Sucesso
        DB-->>EXP: Commit atômico
        EXP-->>FE: 201 { createdCount, projectedPastCount, projectedFutureCount }
    end
```

### 3.2 Lançamento Avulso de Cartão (App e WhatsApp)

```mermaid
sequenceDiagram
    actor U as Usuário
    participant SRC as App / WhatsApp (ai-parser)
    participant VAL as Zod .strict() + Prompt Delimitation
    participant EXP as ExpensesService
    participant DB as PostgreSQL

    U->>SRC: "Gastei 120 no mercado no cartão Nubank" (em 09/12/2026)
    SRC->>VAL: Extrai paymentMethod=CREDIT_CARD, cardName="Nubank", purchaseDate=2026-12-09
    alt Payload inválido / Prompt Injection / PAN em cardName
        VAL-->>SRC: Rejeita (400) ou cai em fallback seguro sem mutação indevida
    else Válido
        VAL->>EXP: create(userId, dto)
        EXP->>EXP: Resolve billingMonth = "2027-01" (M + 1) e date = 2027-01-09T12:00:00Z
        EXP->>DB: expense.create (ou parcelas 1/N..N/N a partir de 2027-01)
        DB-->>EXP: Persistido
        EXP-->>SRC: Confirma lançamento na fatura de Janeiro/2027
    end
```

---

## 4. ADRs (Architecture Decision Records)

### ADR-001: `Expense.date` como Competência de Pagamento + `purchaseDate` para Data Original
- **Decisão**: Armazenar em `Expense.date` o mês em que o valor impacta o caixa/fatura (`billingMonth`), e guardar a data real da compra em `purchaseDate`.
- **Prós**: Extrato, saldo individual/casal, gráficos de análise e fechamento de contas 50/50 passam a considerar o cartão no mês certo sem duplicar lógica `COALESCE(billingDate, date)` em todas as queries agregadas.
- **Contras**: Ao consultar `date`, obtém-se a data da fatura; UI e exportação usam `purchaseDate` quando presente para exibir a data da compra.
- **Segurança & Performance**: Índices existentes em `Expense.date` continuam eficientes sem necessidade de computed columns.

### ADR-002: Regra Padrão `M + 1` com `billingMonth` Editável e `cardName` Opcional
- **Decisão**: Todo gasto marcado como `CREDIT_CARD` recebe `billingMonth` padrão igual ao mês seguinte da compra (`M + 1`), permitindo ao usuário ajustar manualmente o mês e informar um apelido opcional do cartão (`cardName`).
- **Prós**: Cobre 100% do fluxo pedido (fatura de novembro → dezembro; gasto avulso em dezembro → janeiro) sem exigir cadastro prévio de cartões/datas de fechamento.
- **Contras**: Caso um usuário compre após o fechamento do cartão e queira jogar para `M + 2`, precisará ajustar o seletor de mês manualmente (já suportado na UI).

### ADR-003: Aritmética Modular Euclidiana e Deduplicação por Competência na Propagação Bidirecional
- **Decisão**: Corrigir `calculateInstallmentDate(baseDate, offset)` para aceitar offsets negativos (`((totalMonths % 12) + 12) % 12`) e aplicar deduplicação por `YYYY-MM|valor|baseDesc|parcela/total` contra o lote e contra o banco antes de `createMany`.
- **Prós**: Impede erros em viradas de ano (`01/2026 - 2 = 11/2025`), preserva o dia válido do mês (ex.: 31 → 30/28) e evita duplicatas quando o usuário importa faturas de meses seguidos (Novembro e Dezembro).
- **Contras**: Se o usuário editar manualmente o valor de uma parcela já salva antes de importar outra fatura, a assinatura por valor detecta diferença.

### ADR-004: Bloqueio Anti-PAN em `cardName` e Hardening no `ai-parser`
- **Decisão**: Rejeitar via Zod qualquer `cardName` que contenha sequência de 13 a 19 dígitos (evitando armazenamento acidental de número completo de cartão) e delimitar a mensagem do WhatsApp em bloco não confiável no `ai-parser` validando a saída com Zod `.strict()`.
- **Prós**: Protege dados financeiros sensíveis e previne Prompt Injection em novas propriedades extraídas pela IA.

---

## 5. Checklist Obrigatório de Revisão Prisma (`backend/prisma/schema.prisma`)

- **Migração segura sem perda destrutiva (expand-and-contract)**:
  - Migration exclusivamente aditiva:
    1. `CREATE TYPE "PaymentMethod" AS ENUM ('STANDARD', 'CREDIT_CARD');`
    2. `ALTER TABLE "Expense" ADD COLUMN "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'STANDARD', ADD COLUMN "purchaseDate" TIMESTAMP(3), ADD COLUMN "billingMonth" TEXT, ADD COLUMN "cardName" TEXT;`
  - Zero `DROP COLUMN`, zero `ALTER TYPE` destrutivo, zero perda de registros existentes (todos os gastos antigos assumem `STANDARD` automaticamente).
- **`onDelete` explícito em relações**: Nenhuma relação nova adicionada; todas as relações existentes em `Expense` (`user` Cascade, `paidBy` SetNull, `settlement` SetNull, `household` Cascade) permanecem íntegras.
- **Índices compostos (`@@index`) alinhados às queries reais**:
  - Adicionar `@@index([userId, paymentMethod, date])` e `@@index([householdId, billingMonth])` em `Expense` para otimizar listagens de fatura e verificação de duplicatas.
- **Tipos monetários seguros**: Mantém `amount Decimal @db.Decimal(10, 2)`.
- **Timestamps UTC**: Tanto `date` quanto `purchaseDate` são normalizados em UTC ao meio-dia (`12:00:00.000Z`), imunes a shifts de timezone.
- **Criptografia / dados sensíveis**: `cardName` armazena somente apelido/bandeira; validação Zod bloqueia sequências de 13–19 dígitos (PAN) para não persistir dados sensíveis de cartão.
- **Impacto em `seed.ts` e `packages/shared`**: `seed.ts` continua compatível sem alterações obrigatórias (novos campos têm `@default(STANDARD)` ou são opcionais); `packages/shared` recebe enum `PaymentMethod` e extensões retrocompatíveis nos DTOs.

---

## 6. Plano de Testes

### 6.1 Testes Unitários e de Segurança (`npm run test:backend`)
Adicionar/estender suíte em `backend/src/__tests__/credit-card-billing.spec.ts` e `expenses-spreadsheet.spec.ts`:
- `calculateInstallmentDate`: offsets negativos cruzando virada de ano (`2026-01-31` com `-2` → `2025-11-30T12:00:00.000Z`) e offsets positivos.
- `ExpensesService.create`: `CREDIT_CARD` sem `billingMonth` joga `date` para `M + 1` preservando `purchaseDate`; parcelamento 3x no cartão inicia em `M + 1`; `cardName` com 16 dígitos (PAN) rejeitado com `BadRequestException`.
- `ExpensesService.commitImportedExpenses`: importação de fatura de novembro marcada para `billingMonth = "2026-12"` com `Lojas Edmil (09/10)` gera `01/10..08/10` (Abr..Nov/2026), `09/10` (Dez/2026) e `10/10` (Jan/2027), respeita flags separadas (`propagatePastInstallments` / `propagateFutureInstallments`), deduplica parcelas já existentes e preserva isolamento `PRIVATE` vs `SHARED`.
- `AiParserService`: reconhece `"Gastei 120 no mercado no cartão Nubank"` → `CREDIT_CARD` + `cardName: "Nubank"`, e teste negativo de Prompt Injection rejeitando/sanitizando saída fora do schema Zod `.strict()`.

### 6.2 Validação Interativa Playwright MCP (`http://localhost:8081`)
- Navegar para `/expenses` em **Desktop (`1280×800`, Light)** e **Mobile (`390×844`, Dark)**.
- Validar modal **Novo Lançamento** alternando para `💳 Cartão de Crédito`, verificando preenchimento automático de `billingMonth = M + 1` e input `cardName`.
- Validar exibição no extrato do badge `💳 Cartão` / `💳 Nubank` e subtítulo `Compra: DD/MM/AAAA`.
- Validar modal **Importar Planilha** com opção "Fatura de Cartão de Crédito" + seletor de mês da fatura + dois checkboxes independentes ("Propagar parcelas anteriores" e "Propagar parcelas futuras").
- Auditar `browser_console_messages` (0 erros), `browser_network_requests` e screenshots.

### 6.3 Testes E2E (`e2e/helpers/mockApi.ts` + `e2e/expenses.spec.ts`)
- Atualizar `mockApi.ts` suportando `paymentMethod`, `purchaseDate`, `billingMonth`, `cardName` e propagação bidirecional no `/expenses/import/commit`.
- Novos cenários em `e2e/expenses.spec.ts`:
  1. Lançar gasto avulso de Cartão de Crédito em Dezembro e verificar que aparece em Janeiro (`next-month-btn`) com badge `💳` e data original da compra.
  2. Importar fatura de Novembro selecionando pagamento em Dezembro/2026 com `Lojas Edmil (09/10)`: validar `09/10` em Dezembro, `10/10` em Janeiro e `08/10` em Novembro (`prev-month-btn`).
