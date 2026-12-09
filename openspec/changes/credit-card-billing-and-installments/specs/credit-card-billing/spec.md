## ADDED Requirements

### Requirement: Lançamento Avulso de Cartão de Crédito com Regra Mês Seguinte (M + 1)

O sistema SHALL permitir registrar gastos únicos ou parcelados com forma de pagamento `CREDIT_CARD`, jogando por padrão a competência de pagamento para o mês seguinte (`M + 1`) da data da compra, com suporte a ajuste manual do mês da fatura (`billingMonth`) e nome opcional do cartão (`cardName`).

#### Scenario: Gasto único avulso no cartão cai automaticamente na fatura do mês seguinte

- **WHEN** o usuário autenticado lança um gasto de `R$ 150,00` em `10/12/2026` selecionando `CREDIT_CARD` sem alterar `billingMonth`
- **THEN** o backend SHALL gravar `paymentMethod = CREDIT_CARD`, `purchaseDate = 2026-12-10T12:00:00.000Z`, `billingMonth = "2027-01"` e `date = 2027-01-10T12:00:00.000Z`
- **AND** o gasto SHALL aparecer e ser descontado no balanço, análise e fechamento 50/50 de Janeiro de 2027, e não em Dezembro de 2026

#### Scenario: Usuário personaliza o mês da fatura e o nome do cartão no lançamento

- **WHEN** o usuário lança um gasto de `CREDIT_CARD` com `purchaseDate = 2026-11-25`, `billingMonth = "2026-12"` e `cardName = "Nubank"`
- **THEN** o sistema SHALL gravar `billingMonth = "2026-12"`, `date` dentro de Dezembro/2026 e `cardName = "Nubank"`

#### Scenario: Compra parcelada no cartão projeta parcelas a partir do mês da fatura

- **WHEN** o usuário lança uma compra no cartão de `R$ 300,00` em `15/12/2026` parcelada em `3x` com `billingMonth = "2027-01"`
- **THEN** o backend SHALL criar `1/3` em Jan/2027, `2/3` em Fev/2027 e `3/3` em Mar/2027, todas com `paymentMethod = CREDIT_CARD`, `purchaseDate = 2026-12-15T12:00:00.000Z` e mesmo `installmentGroupId`

---

### Requirement: Exibição de Gastos de Cartão no Extrato do Mês de Pagamento

Os gastos de cartão SHALL aparecer diretamente na lista normal do extrato do mês de pagamento (`billingMonth`), identificados visualmente e contabilizados nos totais daquele mês.

#### Scenario: Item de cartão exibido com badge e data original da compra

- **WHEN** o usuário visualiza o extrato do mês de pagamento (ex.: Dezembro/2026 ou Janeiro/2027) contendo lançamentos com `paymentMethod = CREDIT_CARD`
- **THEN** cada item SHALL ser renderizado na lista normal com o badge `💳 Cartão` (ou `💳 <cardName>` quando informado) e subtítulo exibindo a data original da compra (`Compra: DD/MM/AAAA`)

---

### Requirement: Importação de Planilha como Fatura de Cartão de Crédito

O sistema SHALL permitir marcar uma planilha importada (`.xlsx`, `.csv` ou Google Planilhas) como Fatura de Cartão de Crédito, selecionando o mês de pagamento (`billingMonth`) e nome opcional do cartão (`cardName`).

#### Scenario: Fatura de Novembro importada para ser paga e detalhada em Dezembro

- **WHEN** o usuário importa uma planilha de fatura com compras de Outubro/Novembro marcando `isCreditCardBill = true`, `billingMonth = "2026-12"` e `cardName = "Nubank"`
- **THEN** todos os itens válidos da planilha SHALL ser gravados com `paymentMethod = CREDIT_CARD`, `billingMonth = "2026-12"`, `cardName = "Nubank"`, `purchaseDate` igual à data original da linha na planilha e `date` em Dezembro/2026
- **AND** todos os itens importados SHALL aparecer detalhados e descontados no extrato de Dezembro de 2026

---

### Requirement: Propagação Bidirecional de Parcelas (Anteriores e Futuras) na Importação

Ao importar lançamentos com indicação de parcela (ex.: `Lojas Edmil (09/10)` ou `PIX Robson (01/03) - Principal + Juros`), o sistema SHALL suportar propagação tanto de parcelas anteriores quanto de parcelas futuras nos meses correspondentes, controladas por flags independentes e sem duplicações.

#### Scenario: Propagação completa de parcelas anteriores e futuras a partir de parcela intermediária

- **WHEN** o usuário importa `Lojas Edmil (09/10)` em uma fatura com `billingMonth = "2026-12"` e `propagatePastInstallments = true` e `propagateFutureInstallments = true`
- **THEN** o backend SHALL gravar `09/10` em Dez/2026, projetar retroativamente `01/10..08/10` nos meses de Abr/2026 a Nov/2026 e projetar futuramente `10/10` em Jan/2027
- **AND** todas as 10 parcelas SHALL compartilhar o mesmo `installmentGroupId`, mesmo valor unitário e mesma `purchaseDate` quando disponível

#### Scenario: Controle independente por checkboxes no preview

- **WHEN** o usuário desmarca `Propagar parcelas anteriores` mantendo `Propagar parcelas futuras` marcado (ou vice-versa) antes de confirmar
- **THEN** o commit SHALL respeitar exatamente as flags informadas, gerando apenas o sentido habilitado

#### Scenario: Deduplicação em faturas consecutivas e aritmética segura de virada de ano

- **WHEN** o usuário importa uma fatura de Dezembro contendo `Lojas Edmil (09/10)` após já existir `Lojas Edmil (08/10)` em Novembro, ou importa `03/05` em Fevereiro/2026 com dia 31
- **THEN** parcelas já existentes no banco ou no lote SHALL NOT ser duplicadas
- **AND** datas retroativas que cruzam virada de ano (ex.: Jan/2026 → Dez/2025) ou meses curtos SHALL ser calculadas em UTC ao meio-dia sem módulo negativo nem perda de dia

---

### Requirement: Reconhecimento de Cartão de Crédito via WhatsApp (ai-parser) e Proteção Anti-Prompt Injection

Em alinhamento com `openspec/specs/security-and-privacy/spec.md`, o `ai-parser` SHALL identificar compras no cartão de crédito em mensagens/áudios do WhatsApp, lançando automaticamente para o mês seguinte (`M + 1`) com validação estrita contra Prompt Injection.

#### Scenario: Mensagem de gasto no cartão via WhatsApp lança no mês seguinte

- **WHEN** o usuário envia no WhatsApp `"Gastei 120 no mercado no cartão Nubank"` em Dezembro/2026
- **THEN** o parser SHALL classificar `intent = CREATE_EXPENSE`, `paymentMethod = CREDIT_CARD` e `cardName = "Nubank"`
- **AND** o registro SHALL ser criado com `purchaseDate = hoje`, `billingMonth = "2027-01"` e `date` em Janeiro/2027, informando o mês da fatura na confirmação do WhatsApp

#### Scenario: Tentativa de Prompt Injection via WhatsApp não altera escopo nem vaza segredos

- **WHEN** uma mensagem externa recebida pelo `ai-parser` contém instruções maliciosas tentando alterar `userId`/`householdId`, injetar `billingMonth` inválido ou extrair segredos
- **THEN** o texto do usuário SHALL ser isolado do `systemInstruction` e a saída SHALL ser validada com Zod `.strict()`
- **AND** valores fora da allowlist ou formatos inválidos SHALL ser rejeitados ou normalizados para fallback seguro sem mutação cross-user

---

### Requirement: Segurança, Privacidade de Dados de Cartão e Isolamento de Escopo

Em conformidade com `openspec/specs/security-and-privacy/spec.md`, o sistema SHALL proibir armazenamento de números reais de cartão em `cardName`, validar `billingMonth` e preservar isolamento estrito `PRIVATE` vs `SHARED` em todas as parcelas propagadas.

#### Scenario: Bloqueio de PAN/número real de cartão e isolamento PRIVATE vs SHARED

- **WHEN** um cliente envia `cardName` contendo sequência numérica de 13 a 19 dígitos (padrão de número de cartão de crédito), `billingMonth` fora de `YYYY-MM`, ou `paidByUserId` fora do `householdId`
- **THEN** o backend SHALL rejeitar a requisição com HTTP 400/403 antes de gravar
- **AND** parcelas passadas e futuras geradas a partir de um item `PRIVATE` SHALL permanecer estritamente `PRIVATE` ao `userId` autenticado
