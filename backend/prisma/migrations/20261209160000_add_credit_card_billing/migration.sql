-- CreateEnum
CREATE TYPE "PaymentMethod" AS ENUM ('STANDARD', 'CREDIT_CARD');

-- AlterTable
ALTER TABLE "Expense" ADD COLUMN "paymentMethod" "PaymentMethod" NOT NULL DEFAULT 'STANDARD',
ADD COLUMN "purchaseDate" TIMESTAMP(3),
ADD COLUMN "billingMonth" TEXT,
ADD COLUMN "cardName" TEXT;

-- CreateIndex
CREATE INDEX "Expense_userId_paymentMethod_date_idx" ON "Expense"("userId", "paymentMethod", "date");

-- CreateIndex
CREATE INDEX "Expense_householdId_billingMonth_idx" ON "Expense"("householdId", "billingMonth");
