import {
  Injectable,
  NotFoundException,
  ForbiddenException,
  BadRequestException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { randomUUID } from 'crypto';
import { PrismaService } from '../../database/prisma.service';
import { NotificationsService } from '../notifications/notifications.service';
import { RealtimeService } from '../../common/realtime/realtime.service';
import {
  formatInstallmentDescription,
  parseInstallmentInfo,
} from './expenses-spreadsheet.service';
import {
  CreateExpenseDto,
  UpdateExpenseDto,
  RecordScope,
  TransactionType,
  PaymentMethod,
  ExpenseCategory,
  BillingMonthSchema,
  CardNameSchema,
  NotificationType,
  SettlementStatus,
  CreateSettlementDto,
  SettlementPreviewDto,
  SettlementDto,
  ExpenseAnalyticsDto,
  MemberSettlementBreakdownDto,
  CommitExpensesImportDto,
  CommitExpensesImportDtoSchema,
  CommitExpensesImportResponseDto,
  calculateInstallmentDate,
  formatYearMonth,
  resolveBillingDate,
} from '../../../../packages/shared/src';

export { calculateInstallmentDate, formatYearMonth, resolveBillingDate };

function sanitizeAndValidateCardInputs(
  billingMonth?: string | null,
  cardName?: string | null,
): { billingMonth?: string; cardName?: string | null } {
  if (billingMonth !== undefined && billingMonth !== null && billingMonth !== '') {
    const parsedMonth = BillingMonthSchema.safeParse(billingMonth);
    if (!parsedMonth.success) {
      throw new BadRequestException(parsedMonth.error.issues[0]?.message || 'Mês da fatura inválido.');
    }
  }
  let cleanCardName: string | null | undefined = cardName;
  if (cardName !== undefined && cardName !== null) {
    const trimmed = cardName.trim();
    if (trimmed === '') {
      cleanCardName = null;
    } else {
      const parsedCard = CardNameSchema.safeParse(trimmed);
      if (!parsedCard.success) {
        throw new BadRequestException(parsedCard.error.issues[0]?.message || 'Nome do cartão inválido.');
      }
      cleanCardName = parsedCard.data;
    }
  }
  return {
    billingMonth: billingMonth || undefined,
    cardName: cleanCardName,
  };
}

@Injectable()
export class ExpensesService {
  private readonly logger = new Logger(ExpensesService.name);

  constructor(
    private prisma: PrismaService,
    private notificationsService: NotificationsService,
    private realtimeService: RealtimeService,
  ) {}

  async create(userId: string, dto: CreateExpenseDto) {
    const { cardName: cleanCardName } = sanitizeAndValidateCardInputs(
      dto.billingMonth,
      dto.cardName,
    );

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, householdId: true },
    });

    const isShared = dto.scope === RecordScope.SHARED;
    if (isShared && !user?.householdId) {
      dto.scope = RecordScope.PRIVATE;
    }

    const effectivePaidByUserId =
      dto.scope === RecordScope.SHARED && dto.paidByUserId
        ? dto.paidByUserId
        : userId;

    const effectiveType = dto.type || TransactionType.EXPENSE;
    const isCreditCard =
      dto.paymentMethod === PaymentMethod.CREDIT_CARD &&
      effectiveType !== TransactionType.INCOME;

    const rawPurchaseDate = dto.purchaseDate
      ? new Date(dto.purchaseDate)
      : dto.date
        ? new Date(dto.date)
        : new Date();
    const normalizedPurchaseDate = new Date(
      Date.UTC(
        rawPurchaseDate.getUTCFullYear(),
        rawPurchaseDate.getUTCMonth(),
        rawPurchaseDate.getUTCDate(),
        12,
        0,
        0,
        0,
      ),
    );

    const billingInfo = isCreditCard
      ? resolveBillingDate(normalizedPurchaseDate, dto.billingMonth)
      : null;

    const isInstallment = dto.totalInstallments && dto.totalInstallments > 1;

    if (isInstallment) {
      const N = dto.totalInstallments!;
      const totalAmount = Number(dto.amount);
      const baseInstallmentAmount = Math.floor((totalAmount / N) * 100) / 100;
      const remainder = Math.round((totalAmount - (baseInstallmentAmount * N)) * 100) / 100;
      const installmentGroupId = randomUUID();
      const baseDate = isCreditCard
        ? billingInfo!.date
        : dto.date
          ? new Date(dto.date)
          : new Date();

      const createdExpenses = [];

      for (let i = 1; i <= N; i++) {
        const instDate = calculateInstallmentDate(baseDate, i - 1);

        const currentAmount = i === 1 ? (baseInstallmentAmount + remainder) : baseInstallmentAmount;
        const currentDesc = dto.description.includes('(')
          ? dto.description
          : `${dto.description} (${i}/${N})`;

        const exp = await this.prisma.expense.create({
          data: {
            description: currentDesc,
            amount: currentAmount,
            type: effectiveType as any,
            category: (dto.category as any) || ExpenseCategory.OTHER,
            scope: (dto.scope as any) || RecordScope.PRIVATE,
            date: instDate,
            paymentMethod: isCreditCard ? PaymentMethod.CREDIT_CARD : PaymentMethod.STANDARD,
            purchaseDate: isCreditCard ? normalizedPurchaseDate : null,
            billingMonth: isCreditCard ? formatYearMonth(instDate) : null,
            cardName: isCreditCard ? (cleanCardName ?? null) : null,
            rawSource: dto.rawSource || 'manual_app',
            userId,
            paidByUserId: effectivePaidByUserId,
            householdId: dto.scope === RecordScope.SHARED ? user?.householdId : null,
            installmentGroupId,
            installmentNumber: i,
            totalInstallments: N,
          },
          include: {
            user: { select: { id: true, name: true } },
            paidBy: { select: { id: true, name: true } },
          },
        });

        createdExpenses.push(exp);

        this.realtimeService.emit({
          type: 'EXPENSE_CREATED',
          userId,
          householdId: exp.householdId,
          data: this.mapExpense(exp),
        });
      }

      if (dto.scope === RecordScope.SHARED && user?.householdId) {
        const formattedTotal = totalAmount.toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL',
        });
        const formattedParcel = baseInstallmentAmount.toLocaleString('pt-BR', {
          style: 'currency',
          currency: 'BRL',
        });
        const payerName = createdExpenses[0].paidBy?.name || user?.name || 'Seu par';

        await this.notificationsService.notifyHouseholdPartners({
          actorUserId: userId,
          householdId: user.householdId,
          type: NotificationType.SHARED_EXPENSE_CREATED,
          title: '💳 Nova Compra Parcelada Lançada',
          body: `${user?.name || 'Seu par'} lançou "${dto.description}" parcelado em ${N}x de ~${formattedParcel} (Total: ${formattedTotal}) — Pago por: ${payerName}.`,
          deepLink: '/(tabs)/expenses',
          metadata: {
            installmentGroupId,
            totalInstallments: N,
            amount: totalAmount,
            paidByUserId: effectivePaidByUserId,
          },
        });
      }

      return this.mapExpense(createdExpenses[0]);
    }

    const expense = await this.prisma.expense.create({
      data: {
        description: dto.description,
        amount: dto.amount,
        type: effectiveType as any,
        category: (dto.category as any) || ExpenseCategory.OTHER,
        scope: (dto.scope as any) || RecordScope.PRIVATE,
        date: isCreditCard
          ? billingInfo!.date
          : dto.date
            ? new Date(dto.date)
            : new Date(),
        paymentMethod: isCreditCard ? PaymentMethod.CREDIT_CARD : PaymentMethod.STANDARD,
        purchaseDate: isCreditCard ? normalizedPurchaseDate : null,
        billingMonth: isCreditCard ? billingInfo!.billingMonth : null,
        cardName: isCreditCard ? (cleanCardName ?? null) : null,
        rawSource: dto.rawSource || 'manual_app',
        userId,
        paidByUserId: effectivePaidByUserId,
        householdId: dto.scope === RecordScope.SHARED ? user?.householdId : null,
      },
      include: {
        user: { select: { id: true, name: true } },
        paidBy: { select: { id: true, name: true } },
      },
    });

    this.realtimeService.emit({
      type: 'EXPENSE_CREATED',
      userId,
      householdId: expense.householdId,
      data: this.mapExpense(expense),
    });

    if (expense.scope === RecordScope.SHARED && expense.householdId) {
      const formattedVal = Number(expense.amount).toLocaleString('pt-BR', {
        style: 'currency',
        currency: 'BRL',
      });
      const payerName = expense.paidBy?.name || user?.name || 'Seu par';

      await this.notificationsService.notifyHouseholdPartners({
        actorUserId: userId,
        householdId: expense.householdId,
        type: NotificationType.SHARED_EXPENSE_CREATED,
        title: '💸 Nova Conta Compartilhada Lançada',
        body: `${user?.name || 'Seu par'} lançou "${expense.description}" (${formattedVal}) — Pago por: ${payerName}.`,
        deepLink: '/(tabs)/expenses',
        metadata: {
          expenseId: expense.id,
          amount: Number(expense.amount),
          paidByUserId: expense.paidByUserId,
        },
      });
    }

    return this.mapExpense(expense);
  }

  private buildDateFilter(filters?: {
    month?: string;
    startDate?: string;
    endDate?: string;
  }) {
    if (filters?.startDate || filters?.endDate) {
      let gte: Date | undefined;
      let lte: Date | undefined;

      if (filters.startDate) {
        gte = new Date(
          filters.startDate.includes('T')
            ? filters.startDate
            : filters.startDate + 'T00:00:00.000Z',
        );
      }
      if (filters.endDate) {
        lte = new Date(
          filters.endDate.includes('T')
            ? filters.endDate
            : filters.endDate + 'T23:59:59.999Z',
        );
      }
      return { ...(gte && { gte }), ...(lte && { lte }) };
    } else if (filters?.month) {
      const [yearStr, monthStr] = filters.month.split('-');
      const year = parseInt(yearStr, 10);
      const month = parseInt(monthStr, 10);
      const startDate = new Date(Date.UTC(year, month - 1, 1, 0, 0, 0));
      const endDate = new Date(Date.UTC(year, month, 0, 23, 59, 59, 999));
      return { gte: startDate, lte: endDate };
    }
    return undefined;
  }

  async findAll(
    userId: string,
    filters?: {
      month?: string;
      startDate?: string;
      endDate?: string;
      scope?: string;
      type?: string;
      category?: string;
    },
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { householdId: true, sharePrivateExpenses: true },
    });

    const householdId = user?.householdId;

    let allowedPartnerIds: string[] = [];
    if (householdId) {
      const partnersSharing = await this.prisma.user.findMany({
        where: {
          householdId,
          id: { not: userId },
          sharePrivateExpenses: true,
        },
        select: { id: true },
      });
      allowedPartnerIds = partnersSharing.map((p) => p.id);
    }

    const dateFilter = this.buildDateFilter(filters);

    let scopeWhere: any = {};
    if (filters?.scope === 'PRIVATE') {
      if (allowedPartnerIds.length > 0) {
        scopeWhere = {
          OR: [
            { userId, scope: RecordScope.PRIVATE },
            { userId: { in: allowedPartnerIds }, scope: RecordScope.PRIVATE },
          ],
        };
      } else {
        scopeWhere = { userId, scope: RecordScope.PRIVATE };
      }
    } else if (filters?.scope === 'SHARED') {
      if (!householdId) {
        return {
          summary: {
            myIncome: 0,
            myPrivateExpenses: 0,
            myShareOfSharedExpenses: 0,
            myTotalExpenses: 0,
            myBalance: 0,
            jointIncome: 0,
            jointExpenses: 0,
            jointBalance: 0,
            totalIncome: 0,
            totalExpense: 0,
            balance: 0,
            totalPrivate: 0,
            totalShared: 0,
            userShareOfShared: 0,
            partnerPrivate: 0,
            month: filters?.month || '',
          },
          items: [],
        };
      }
      scopeWhere = { householdId, scope: RecordScope.SHARED };
    } else {
      if (householdId) {
        scopeWhere = {
          OR: [
            { userId, scope: RecordScope.PRIVATE },
            { householdId, scope: RecordScope.SHARED },
            ...(allowedPartnerIds.length > 0
              ? [{ userId: { in: allowedPartnerIds }, scope: RecordScope.PRIVATE }]
              : []),
          ],
        };
      } else {
        scopeWhere = { userId };
      }
    }

    const where: any = {
      ...scopeWhere,
      ...(dateFilter && { date: dateFilter }),
      ...(filters?.category && { category: filters.category }),
    };

    const expenses = await this.prisma.expense.findMany({
      where,
      orderBy: { date: 'desc' },
      include: {
        user: { select: { id: true, name: true } },
        paidBy: { select: { id: true, name: true } },
      },
    });

    let myIncome = 0;
    let partnerIncome = 0;
    let sharedIncome = 0;

    let myPrivateExpenses = 0;
    let partnerPrivate = 0;
    let totalShared = 0;

    for (const exp of expenses) {
      const val = Number(exp.amount);
      const isIncome = exp.type === TransactionType.INCOME;

      if (isIncome) {
        if (exp.scope === RecordScope.PRIVATE) {
          if (exp.userId === userId) {
            myIncome += val;
          } else {
            partnerIncome += val;
          }
        } else if (exp.scope === RecordScope.SHARED) {
          sharedIncome += val;
          myIncome += val / 2;
        }
      } else {
        if (exp.scope === RecordScope.PRIVATE) {
          if (exp.userId === userId) {
            myPrivateExpenses += val;
          } else {
            partnerPrivate += val;
          }
        } else if (exp.scope === RecordScope.SHARED) {
          totalShared += val;
        }
      }
    }

    const userShareOfShared = totalShared / 2;
    const myTotalExpenses = myPrivateExpenses + userShareOfShared;
    const myBalance = myIncome - myTotalExpenses;

    const jointIncome = sharedIncome > 0 ? sharedIncome : myIncome + partnerIncome;
    const jointExpenses = totalShared;
    const jointBalance = jointIncome - jointExpenses;

    const totalIncome = myIncome + partnerIncome + (sharedIncome > 0 ? sharedIncome / 2 : 0);
    const totalExpense = myPrivateExpenses + partnerPrivate + totalShared;
    const balance = myBalance;

    let filteredItems = expenses;
    if (filters?.type && filters.type !== 'ALL') {
      filteredItems = expenses.filter((e) => e.type === filters.type);
    }

    return {
      summary: {
        myIncome: Number(myIncome.toFixed(2)),
        myPrivateExpenses: Number(myPrivateExpenses.toFixed(2)),
        myShareOfSharedExpenses: Number(userShareOfShared.toFixed(2)),
        myTotalExpenses: Number(myTotalExpenses.toFixed(2)),
        myBalance: Number(myBalance.toFixed(2)),
        jointIncome: Number(jointIncome.toFixed(2)),
        jointExpenses: Number(jointExpenses.toFixed(2)),
        jointBalance: Number(jointBalance.toFixed(2)),
        totalIncome: Number(totalIncome.toFixed(2)),
        totalExpense: Number(totalExpense.toFixed(2)),
        balance: Number(balance.toFixed(2)),
        totalPrivate: Number(myPrivateExpenses.toFixed(2)),
        totalShared: Number(totalShared.toFixed(2)),
        userShareOfShared: Number(userShareOfShared.toFixed(2)),
        partnerPrivate: Number(partnerPrivate.toFixed(2)),
        month: filters?.month || new Date().toISOString().slice(0, 7),
      },
      items: filteredItems.map((e) => this.mapExpense(e)),
    };
  }

  /**
   * Task 4 & Task 5: Pré-visualização determinística do Fechamento de Contas (50/50)
   * Calcula quem pagou quanto e quem deve transferir exatamente quanto para quem.
   */
  async getSettlementPreview(
    userId: string,
    query: { month?: string; startDate?: string; endDate?: string },
  ): Promise<SettlementPreviewDto> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        household: {
          include: {
            members: {
              select: { id: true, name: true, email: true },
              orderBy: { createdAt: 'asc' },
            },
          },
        },
      },
    });

    if (!user?.householdId || !user.household) {
      return {
        householdId: '',
        periodStart: new Date().toISOString(),
        periodEnd: new Date().toISOString(),
        totalShared: 0,
        quotaPerPartner: 0,
        pendingExpensesCount: 0,
        expenses: [],
        membersBreakdown: [],
        transferInstruction: {
          fromUserId: null,
          fromUserName: null,
          toUserId: null,
          toUserName: null,
          amount: 0,
          isEven: true,
        },
      };
    }

    let periodStart: Date;
    let periodEnd: Date;

    if (query.startDate && query.endDate) {
      periodStart = new Date(
        query.startDate.includes('T') ? query.startDate : `${query.startDate}T00:00:00.000Z`,
      );
      periodEnd = new Date(
        query.endDate.includes('T') ? query.endDate : `${query.endDate}T23:59:59.999Z`,
      );
    } else {
      const mStr = query.month || new Date().toISOString().slice(0, 7);
      const [y, m] = mStr.split('-').map(Number);
      periodStart = new Date(Date.UTC(y, m - 1, 1, 0, 0, 0));
      periodEnd = new Date(Date.UTC(y, m, 0, 23, 59, 59, 999));
    }

    // Buscar despesas compartilhadas de saída AINDA NÃO FECHADAS (settlementId: null) no período
    const pendingExpenses = await this.prisma.expense.findMany({
      where: {
        householdId: user.householdId,
        scope: RecordScope.SHARED,
        type: TransactionType.EXPENSE,
        settlementId: null,
        date: {
          gte: periodStart,
          lte: periodEnd,
        },
      },
      include: {
        user: { select: { id: true, name: true } },
        paidBy: { select: { id: true, name: true } },
      },
      orderBy: { date: 'desc' },
    });

    const members = user.household.members;
    const paidCentsByMember = new Map<string, number>();
    for (const member of members) {
      paidCentsByMember.set(member.id, 0);
    }

    let totalSharedCents = 0;
    for (const exp of pendingExpenses) {
      const cents = Math.round(Number(exp.amount) * 100);
      totalSharedCents += cents;
      const payerId = exp.paidByUserId || exp.userId;
      paidCentsByMember.set(payerId, (paidCentsByMember.get(payerId) || 0) + cents);
    }

    // Divisão 50/50 determinística em centavos
    const memberCount = Math.max(1, members.length);
    const baseQuotaCents = Math.floor(totalSharedCents / memberCount);
    const remainderCents = totalSharedCents - baseQuotaCents * memberCount;

    const membersBreakdown: MemberSettlementBreakdownDto[] = members.map((m, idx) => {
      const paidCents = paidCentsByMember.get(m.id) || 0;
      const quotaCents = baseQuotaCents + (idx === 0 ? remainderCents : 0);
      const netCents = paidCents - quotaCents; // > 0 = pagou a mais (credor); < 0 = pagou a menos (devedor)
      return {
        userId: m.id,
        name: m.name,
        paidAmount: Number((paidCents / 100).toFixed(2)),
        quotaAmount: Number((quotaCents / 100).toFixed(2)),
        netBalance: Number((netCents / 100).toFixed(2)),
      };
    });

    // Identificar Devedor (menor netBalance < 0) e Credor (maior netBalance > 0)
    const sorted = [...membersBreakdown].sort((a, b) => a.netBalance - b.netBalance);
    const debtor = sorted[0];
    const creditor = sorted[sorted.length - 1];

    const transferAmount =
      debtor && creditor && debtor.userId !== creditor.userId && debtor.netBalance < -0.004
        ? Number(Math.abs(debtor.netBalance).toFixed(2))
        : 0;

    return {
      householdId: user.householdId,
      periodStart: periodStart.toISOString(),
      periodEnd: periodEnd.toISOString(),
      totalShared: Number((totalSharedCents / 100).toFixed(2)),
      quotaPerPartner: Number((totalSharedCents / memberCount / 100).toFixed(2)),
      pendingExpensesCount: pendingExpenses.length,
      expenses: pendingExpenses.map((e) => this.mapExpense(e)),
      membersBreakdown,
      transferInstruction: {
        fromUserId: transferAmount > 0 ? debtor.userId : null,
        fromUserName: transferAmount > 0 ? debtor.name : null,
        toUserId: transferAmount > 0 ? creditor.userId : null,
        toUserName: transferAmount > 0 ? creditor.name : null,
        amount: transferAmount,
        isEven: transferAmount === 0,
      },
    };
  }

  /**
   * Task 4: Executar Fechamento de Contas (vinculando despesas com settlementId)
   */
  async createSettlement(userId: string, dto: CreateSettlementDto): Promise<SettlementDto> {
    const preview = await this.getSettlementPreview(userId, {
      startDate: dto.periodStart,
      endDate: dto.periodEnd,
    });

    if (!preview.householdId) {
      throw new BadRequestException('Você precisa estar em um espaço compartilhado para fechar contas.');
    }

    if (preview.pendingExpensesCount === 0) {
      throw new BadRequestException('Não há despesas compartilhadas pendentes neste período para fechar.');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true },
    });

    const expenseIds = preview.expenses.map((e) => e.id);

    const settlement = await this.prisma.$transaction(async (tx) => {
      const created = await tx.settlement.create({
        data: {
          householdId: preview.householdId,
          periodStart: new Date(preview.periodStart),
          periodEnd: new Date(preview.periodEnd),
          totalShared: preview.totalShared,
          breakdown: preview.membersBreakdown as any,
          fromUserId: preview.transferInstruction.fromUserId,
          toUserId: preview.transferInstruction.toUserId,
          transferAmount: preview.transferInstruction.amount,
          status:
            preview.transferInstruction.amount === 0
              ? SettlementStatus.SETTLED
              : SettlementStatus.PENDING,
          settledAt: preview.transferInstruction.amount === 0 ? new Date() : null,
          closedByUserId: userId,
          notes: dto.notes || null,
        },
        include: {
          fromUser: { select: { id: true, name: true } },
          toUser: { select: { id: true, name: true } },
          closedBy: { select: { id: true, name: true } },
        },
      });

      await tx.expense.updateMany({
        where: { id: { in: expenseIds } },
        data: { settlementId: created.id },
      });

      return created;
    });

    this.realtimeService.emit({
      type: 'SETTLEMENT_UPDATED',
      userId,
      householdId: preview.householdId,
      data: { settlementId: settlement.id },
    });

    const formattedTransfer = Number(settlement.transferAmount).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    });

    const transferSummary =
      Number(settlement.transferAmount) > 0
        ? `${preview.transferInstruction.fromUserName} deve transferir ${formattedTransfer} para ${preview.transferInstruction.toUserName}.`
        : 'As contas ficaram 100% empatadas!';

    await this.notificationsService.notifyHouseholdPartners({
      actorUserId: userId,
      householdId: preview.householdId,
      type: NotificationType.ACCOUNT_CLOSING_CREATED,
      title: '⚖️ Fechamento de Contas Realizado!',
      body: `${user?.name || 'Seu par'} fechou o ciclo financeiro (${preview.pendingExpensesCount} contas). ${transferSummary}`,
      deepLink: '/(tabs)/expenses?tab=closing',
      metadata: { settlementId: settlement.id },
    });

    return this.mapSettlement(settlement, expenseIds.length);
  }

  async listSettlements(userId: string): Promise<SettlementDto[]> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { householdId: true },
    });

    if (!user?.householdId) return [];

    const settlements = await this.prisma.settlement.findMany({
      where: { householdId: user.householdId },
      include: {
        fromUser: { select: { id: true, name: true } },
        toUser: { select: { id: true, name: true } },
        closedBy: { select: { id: true, name: true } },
        _count: { select: { expenses: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 25,
    });

    return settlements.map((s) => this.mapSettlement(s, s._count?.expenses || 0));
  }

  /**
   * Task 5: Marcar o fechamento como pago/liquidado
   */
  async markSettlementAsPaid(userId: string, settlementId: string): Promise<SettlementDto> {
    const existing = await this.prisma.settlement.findUnique({
      where: { id: settlementId },
      include: {
        _count: { select: { expenses: true } },
      },
    });

    if (!existing) {
      throw new NotFoundException('Fechamento não encontrado');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, householdId: true },
    });

    if (!user?.householdId || user.householdId !== existing.householdId) {
      throw new ForbiddenException('Sem permissão para liquidar este fechamento');
    }

    const updated = await this.prisma.settlement.update({
      where: { id: settlementId },
      data: {
        status: SettlementStatus.SETTLED,
        settledAt: new Date(),
      },
      include: {
        fromUser: { select: { id: true, name: true } },
        toUser: { select: { id: true, name: true } },
        closedBy: { select: { id: true, name: true } },
      },
    });

    this.realtimeService.emit({
      type: 'SETTLEMENT_UPDATED',
      userId,
      householdId: existing.householdId,
      data: { settlementId: updated.id, status: 'SETTLED' },
    });

    const formattedVal = Number(updated.transferAmount).toLocaleString('pt-BR', {
      style: 'currency',
      currency: 'BRL',
    });

    await this.notificationsService.notifyHouseholdPartners({
      actorUserId: userId,
      householdId: existing.householdId,
      type: NotificationType.ACCOUNT_CLOSING_SETTLED,
      title: '✅ Encontro de Contas Liquidado!',
      body: `${user.name} confirmou o pagamento de ${formattedVal} referente ao fechamento de contas.`,
      deepLink: '/(tabs)/expenses?tab=closing',
      metadata: { settlementId: updated.id },
    });

    return this.mapSettlement(updated, existing._count?.expenses || 0);
  }

  /**
   * Permite reabrir um fechamento caso o casal queira incluir/editar despesas daquele período
   */
  async reopenSettlement(userId: string, settlementId: string) {
    const existing = await this.prisma.settlement.findUnique({
      where: { id: settlementId },
    });
    if (!existing) throw new NotFoundException('Fechamento não encontrado');

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { householdId: true },
    });
    if (!user?.householdId || user.householdId !== existing.householdId) {
      throw new ForbiddenException('Sem permissão');
    }

    await this.prisma.$transaction([
      this.prisma.expense.updateMany({
        where: { settlementId },
        data: { settlementId: null },
      }),
      this.prisma.settlement.delete({
        where: { id: settlementId },
      }),
    ]);

    this.realtimeService.emit({
      type: 'SETTLEMENT_UPDATED',
      userId,
      householdId: existing.householdId,
    });

    return { success: true };
  }

  /**
   * Task 6: Análise dos principais gastos (por categoria, comparativo entre períodos, evolução temporal e ofensores)
   */
  async getAnalytics(
    userId: string,
    query: { month?: string; startDate?: string; endDate?: string; scope?: string },
  ): Promise<ExpenseAnalyticsDto> {
    const currentData = await this.findAll(userId, {
      ...query,
      type: TransactionType.EXPENSE,
    });

    const expenseItems = currentData.items.filter((e) => e.type === TransactionType.EXPENSE);
    const totalExpenses = expenseItems.reduce((sum, e) => sum + Number(e.amount), 0);

    // Calcular período anterior equivalente para comparativo
    let prevStart: Date;
    let prevEnd: Date;
    let periodLabel = query.month || new Date().toISOString().slice(0, 7);

    if (query.startDate && query.endDate) {
      const s = new Date(query.startDate);
      const e = new Date(query.endDate);
      const diffMs = Math.max(86400000, e.getTime() - s.getTime());
      prevEnd = new Date(s.getTime() - 1000);
      prevStart = new Date(prevEnd.getTime() - diffMs);
      periodLabel = `${query.startDate} a ${query.endDate}`;
    } else {
      const mStr = query.month || new Date().toISOString().slice(0, 7);
      const [y, m] = mStr.split('-').map(Number);
      prevStart = new Date(Date.UTC(y, m - 2, 1, 0, 0, 0));
      prevEnd = new Date(Date.UTC(y, m - 1, 0, 23, 59, 59, 999));
    }

    const prevData = await this.findAll(userId, {
      startDate: prevStart.toISOString(),
      endDate: prevEnd.toISOString(),
      scope: query.scope,
      type: TransactionType.EXPENSE,
    });

    const previousPeriodTotal = prevData.items
      .filter((e) => e.type === TransactionType.EXPENSE)
      .reduce((sum, e) => sum + Number(e.amount), 0);

    const variationPercent =
      previousPeriodTotal > 0
        ? Number((((totalExpenses - previousPeriodTotal) / previousPeriodTotal) * 100).toFixed(1))
        : 0;

    // Agrupamento por categoria
    const catMap = new Map<ExpenseCategory, { total: number; count: number }>();
    for (const item of expenseItems) {
      const cur = catMap.get(item.category) || { total: 0, count: 0 };
      cur.total += Number(item.amount);
      cur.count += 1;
      catMap.set(item.category, cur);
    }

    const byCategory = Array.from(catMap.entries())
      .map(([category, stats]) => ({
        category,
        total: Number(stats.total.toFixed(2)),
        count: stats.count,
        percentage:
          totalExpenses > 0 ? Number(((stats.total / totalExpenses) * 100).toFixed(1)) : 0,
      }))
      .sort((a, b) => b.total - a.total);

    // Evolução dos últimos 6 meses
    const now = new Date();
    const sixMonthsAgo = new Date(Date.UTC(now.getFullYear(), now.getMonth() - 5, 1, 0, 0, 0));
    const allRecent = await this.findAll(userId, {
      startDate: sixMonthsAgo.toISOString(),
      endDate: now.toISOString(),
      scope: query.scope,
      type: TransactionType.EXPENSE,
    });

    const monthBuckets = new Map<string, { total: number; sharedTotal: number; privateTotal: number }>();
    for (let i = 5; i >= 0; i--) {
      const d = new Date(Date.UTC(now.getFullYear(), now.getMonth() - i, 1));
      const key = d.toISOString().slice(0, 7);
      monthBuckets.set(key, { total: 0, sharedTotal: 0, privateTotal: 0 });
    }

    for (const item of allRecent.items) {
      if (item.type !== TransactionType.EXPENSE) continue;
      const mKey = item.date.slice(0, 7);
      const bucket = monthBuckets.get(mKey);
      if (bucket) {
        const val = Number(item.amount);
        bucket.total += val;
        if (item.scope === RecordScope.SHARED) {
          bucket.sharedTotal += val;
        } else {
          bucket.privateTotal += val;
        }
      }
    }

    const monthlyEvolution = Array.from(monthBuckets.entries()).map(([month, b]) => ({
      month,
      total: Number(b.total.toFixed(2)),
      sharedTotal: Number(b.sharedTotal.toFixed(2)),
      privateTotal: Number(b.privateTotal.toFixed(2)),
    }));

    // Top 5 Maiores Ofensores do Orçamento
    const topOffenders = [...expenseItems]
      .sort((a, b) => Number(b.amount) - Number(a.amount))
      .slice(0, 5);

    return {
      periodLabel,
      totalExpenses: Number(totalExpenses.toFixed(2)),
      previousPeriodTotal: Number(previousPeriodTotal.toFixed(2)),
      variationPercent,
      byCategory,
      monthlyEvolution,
      topOffenders,
    };
  }

  async findOne(id: string, userId: string) {
    const expense = await this.prisma.expense.findUnique({
      where: { id },
      include: {
        user: { select: { id: true, name: true, householdId: true, sharePrivateExpenses: true } },
        paidBy: { select: { id: true, name: true } },
      },
    });

    if (!expense) {
      throw new NotFoundException('Gasto não encontrado');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { householdId: true },
    });

    const isOwner = expense.userId === userId;
    const isHouseholdShared =
      expense.scope === RecordScope.SHARED &&
      expense.householdId &&
      expense.householdId === user?.householdId;
    const isHouseholdPartnerPrivateAllowed =
      expense.scope === RecordScope.PRIVATE &&
      user?.householdId &&
      expense.user.householdId === user.householdId &&
      expense.user.sharePrivateExpenses === true;

    if (!isOwner && !isHouseholdShared && !isHouseholdPartnerPrivateAllowed) {
      throw new ForbiddenException('Acesso não permitido a este registro');
    }

    return this.mapExpense(expense);
  }

  async update(id: string, userId: string, dto: UpdateExpenseDto) {
    const existing = await this.findOne(id, userId);

    if (existing.scope === RecordScope.PRIVATE && existing.userId !== userId) {
      throw new ForbiddenException('Apenas o autor pode editar este gasto pessoal');
    }

    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { householdId: true },
    });

    let householdId: string | null | undefined = undefined;
    if (dto.scope !== undefined) {
      if (dto.scope === RecordScope.SHARED) {
        householdId = user?.householdId || null;
      } else {
        householdId = null;
      }
    } else {
      householdId = existing.householdId;
    }

    const { cardName: cleanCardName } = sanitizeAndValidateCardInputs(
      dto.billingMonth,
      dto.cardName,
    );
    const effectiveType = dto.type !== undefined ? dto.type : existing.type;
    const effectivePaymentMethod =
      effectiveType === TransactionType.INCOME
        ? PaymentMethod.STANDARD
        : dto.paymentMethod !== undefined
          ? dto.paymentMethod
          : (existing as any).paymentMethod || PaymentMethod.STANDARD;
    const isCreditCard = effectivePaymentMethod === PaymentMethod.CREDIT_CARD;

    let creditCardData: Record<string, any> = {};
    if (isCreditCard) {
      const purchaseDateSrc = dto.purchaseDate
        ? new Date(dto.purchaseDate)
        : (existing as any).purchaseDate
          ? new Date((existing as any).purchaseDate)
          : dto.date && (existing as any).paymentMethod !== PaymentMethod.CREDIT_CARD
            ? new Date(dto.date)
            : new Date(existing.date);

      const resolvedBilling = resolveBillingDate(
        purchaseDateSrc,
        dto.billingMonth ??
          ((existing as any).paymentMethod === PaymentMethod.CREDIT_CARD
            ? (existing as any).billingMonth
            : undefined),
      );

      creditCardData = {
        paymentMethod: PaymentMethod.CREDIT_CARD,
        purchaseDate: purchaseDateSrc,
        billingMonth: resolvedBilling.billingMonth,
        date: resolvedBilling.date,
        ...(dto.cardName !== undefined && { cardName: cleanCardName ?? null }),
      };
    } else if (dto.paymentMethod === PaymentMethod.STANDARD || effectiveType === TransactionType.INCOME) {
      creditCardData = {
        paymentMethod: PaymentMethod.STANDARD,
        purchaseDate: null,
        billingMonth: null,
        cardName: null,
      };
    }

    // Se o usuário está convertendo ou alterando o parcelamento
    if (dto.totalInstallments && dto.totalInstallments > 1) {
      const N = dto.totalInstallments;
      const totalAmount = dto.amount !== undefined ? Number(dto.amount) : Number(existing.amount);
      const baseInstallmentAmount = Math.floor((totalAmount / N) * 100) / 100;
      const remainder = Math.round((totalAmount - (baseInstallmentAmount * N)) * 100) / 100;

      const rawDesc = dto.description !== undefined ? dto.description.trim() : existing.description;
      const baseDesc = rawDesc.replace(/\s*\(\d+\/\d+\)$/, '').trim();

      let baseDate: Date;
      if (isCreditCard && creditCardData.date) {
        baseDate = creditCardData.date;
      } else if (dto.date) {
        baseDate = new Date(dto.date);
      } else if (existing.installmentGroupId && existing.installmentNumber && existing.installmentNumber > 1) {
        const firstSibling = await this.prisma.expense.findFirst({
          where: {
            installmentGroupId: existing.installmentGroupId,
            installmentNumber: 1,
          },
        });
        baseDate = firstSibling ? new Date(firstSibling.date) : new Date(existing.date);
      } else {
        baseDate = new Date(existing.date);
      }

      const effectivePaidByUserId = dto.paidByUserId !== undefined ? dto.paidByUserId : existing.paidByUserId;
      const effectiveScope = dto.scope !== undefined ? dto.scope : existing.scope;
      const effectiveCategory = dto.category !== undefined ? dto.category : existing.category;

      if (existing.installmentGroupId) {
        await this.prisma.expense.deleteMany({
          where: {
            installmentGroupId: existing.installmentGroupId,
            id: { not: existing.id },
          },
        });
      }

      const installmentGroupId = existing.installmentGroupId || randomUUID();
      const firstInstallmentAmount = baseInstallmentAmount + remainder;
      const firstInstDate = calculateInstallmentDate(baseDate, 0);

      const updated = await this.prisma.expense.update({
        where: { id },
        data: {
          description: `${baseDesc} (1/${N})`,
          amount: firstInstallmentAmount,
          type: (effectiveType as any) || TransactionType.EXPENSE,
          category: (effectiveCategory as any) || ExpenseCategory.OTHER,
          scope: (effectiveScope as any) || RecordScope.PRIVATE,
          paidByUserId: effectivePaidByUserId,
          householdId,
          date: firstInstDate,
          paymentMethod: isCreditCard ? PaymentMethod.CREDIT_CARD : PaymentMethod.STANDARD,
          purchaseDate: isCreditCard ? creditCardData.purchaseDate : null,
          billingMonth: isCreditCard ? formatYearMonth(firstInstDate) : null,
          ...(dto.cardName !== undefined
            ? { cardName: isCreditCard ? (cleanCardName ?? null) : null }
            : {}),
          installmentGroupId,
          installmentNumber: 1,
          totalInstallments: N,
        },
        include: {
          user: { select: { id: true, name: true } },
          paidBy: { select: { id: true, name: true } },
        },
      });

      for (let i = 2; i <= N; i++) {
        const instDate = calculateInstallmentDate(baseDate, i - 1);

        const nextExp = await this.prisma.expense.create({
          data: {
            description: `${baseDesc} (${i}/${N})`,
            amount: baseInstallmentAmount,
            type: (effectiveType as any) || TransactionType.EXPENSE,
            category: (effectiveCategory as any) || ExpenseCategory.OTHER,
            scope: (effectiveScope as any) || RecordScope.PRIVATE,
            date: instDate,
            paymentMethod: isCreditCard ? PaymentMethod.CREDIT_CARD : PaymentMethod.STANDARD,
            purchaseDate: isCreditCard ? creditCardData.purchaseDate : null,
            billingMonth: isCreditCard ? formatYearMonth(instDate) : null,
            cardName: isCreditCard ? (cleanCardName ?? (existing as any).cardName ?? null) : null,
            rawSource: 'manual_app',
            userId,
            paidByUserId: effectivePaidByUserId,
            householdId,
            installmentGroupId,
            installmentNumber: i,
            totalInstallments: N,
          },
          include: {
            user: { select: { id: true, name: true } },
            paidBy: { select: { id: true, name: true } },
          },
        });

        this.realtimeService.emit({
          type: 'EXPENSE_CREATED',
          userId,
          householdId: nextExp.householdId,
          data: this.mapExpense(nextExp),
        });
      }

      this.realtimeService.emit({
        type: 'EXPENSE_UPDATED',
        userId,
        householdId: updated.householdId,
        data: this.mapExpense(updated),
      });

      return this.mapExpense(updated);
    }

    // Se o usuário está desmarcando o parcelamento (dto.totalInstallments === 1)
    if (dto.totalInstallments === 1 && existing.installmentGroupId) {
      await this.prisma.expense.deleteMany({
        where: {
          installmentGroupId: existing.installmentGroupId,
          id: { not: existing.id },
        },
      });

      const rawDesc = dto.description !== undefined ? dto.description.trim() : existing.description;
      const cleanDesc = rawDesc.replace(/\s*\(\d+\/\d+\)$/, '').trim();

      const updated = await this.prisma.expense.update({
        where: { id },
        data: {
          description: cleanDesc,
          ...(dto.amount !== undefined && { amount: dto.amount }),
          ...(dto.type !== undefined && { type: dto.type as any }),
          ...(dto.category !== undefined && { category: dto.category as any }),
          ...(dto.scope !== undefined && { scope: dto.scope as any }),
          ...(dto.paidByUserId !== undefined && { paidByUserId: dto.paidByUserId }),
          ...(householdId !== undefined && { householdId }),
          ...(dto.date !== undefined && !isCreditCard && { date: new Date(dto.date) }),
          ...creditCardData,
          installmentGroupId: null,
          installmentNumber: null,
          totalInstallments: null,
        },
        include: {
          user: { select: { id: true, name: true } },
          paidBy: { select: { id: true, name: true } },
        },
      });

      this.realtimeService.emit({
        type: 'EXPENSE_UPDATED',
        userId,
        householdId: updated.householdId,
        data: this.mapExpense(updated),
      });

      return this.mapExpense(updated);
    }

    const updated = await this.prisma.expense.update({
      where: { id },
      data: {
        ...(dto.description !== undefined && { description: dto.description }),
        ...(dto.amount !== undefined && { amount: dto.amount }),
        ...(dto.type !== undefined && { type: dto.type as any }),
        ...(dto.category !== undefined && { category: dto.category as any }),
        ...(dto.scope !== undefined && { scope: dto.scope as any }),
        ...(dto.paidByUserId !== undefined && { paidByUserId: dto.paidByUserId }),
        ...(householdId !== undefined && { householdId }),
        ...(dto.date !== undefined && !isCreditCard && { date: new Date(dto.date) }),
        ...creditCardData,
      },
      include: {
        user: { select: { id: true, name: true } },
        paidBy: { select: { id: true, name: true } },
      },
    });

    this.realtimeService.emit({
      type: 'EXPENSE_UPDATED',
      userId,
      householdId: updated.householdId,
      data: this.mapExpense(updated),
    });

    return this.mapExpense(updated);
  }

  async delete(id: string, userId: string, deleteAllInstallments?: boolean) {
    const existing = await this.findOne(id, userId);

    if (existing.scope === RecordScope.PRIVATE && existing.userId !== userId) {
      throw new ForbiddenException('Apenas o autor pode excluir este gasto pessoal');
    }

    if (deleteAllInstallments && (existing as any).installmentGroupId) {
      await this.prisma.expense.deleteMany({
        where: { installmentGroupId: (existing as any).installmentGroupId },
      });
      return { success: true };
    }

    await this.prisma.expense.delete({ where: { id } });
    return { success: true };
  }

  async findExportableExpenses(
    userId: string,
    filters?: {
      month?: string;
      startDate?: string;
      endDate?: string;
      scope?: string;
      type?: string;
      category?: string;
    },
  ) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { householdId: true },
    });

    const householdId = user?.householdId || null;
    const dateFilter = this.buildDateFilter(filters);

    // Regra estrita de privacidade (ADR-004): NUNCA incluir PRIVATE de outro usuário,
    // mesmo quando sharePrivateExpenses=true estiver ativo no parceiro.
    let scopeWhere: any;
    if (filters?.scope === 'PRIVATE') {
      scopeWhere = { userId, scope: RecordScope.PRIVATE };
    } else if (filters?.scope === 'SHARED') {
      if (!householdId) {
        return {
          items: [],
          meta: {
            periodLabel: this.buildPeriodLabel(filters),
            scopeLabel: 'Compartilhado',
            typeLabel: this.buildTypeLabel(filters?.type),
            totalIncome: 0,
            totalExpense: 0,
            balance: 0,
            totalPrivate: 0,
            totalShared: 0,
          },
        };
      }
      scopeWhere = { householdId, scope: RecordScope.SHARED };
    } else {
      scopeWhere = householdId
        ? {
            OR: [
              { userId, scope: RecordScope.PRIVATE },
              { householdId, scope: RecordScope.SHARED },
            ],
          }
        : { userId, scope: RecordScope.PRIVATE };
    }

    const typeFilter =
      filters?.type === 'EXPENSE' || filters?.type === 'INCOME' ? filters.type : undefined;

    const where: any = {
      ...scopeWhere,
      ...(dateFilter && { date: dateFilter }),
      ...(typeFilter && { type: typeFilter }),
      ...(filters?.category && { category: filters.category }),
    };

    const expenses = await this.prisma.expense.findMany({
      where,
      orderBy: { date: 'desc' },
      include: {
        user: { select: { id: true, name: true } },
        paidBy: { select: { id: true, name: true } },
      },
    });

    let totalIncome = 0;
    let totalExpense = 0;
    let totalPrivate = 0;
    let totalShared = 0;

    const items = expenses.map((exp) => {
      const amount = Number(exp.amount);
      if (exp.type === TransactionType.INCOME) {
        totalIncome += amount;
      } else {
        totalExpense += amount;
        if (exp.scope === RecordScope.PRIVATE) totalPrivate += amount;
        else totalShared += amount;
      }

      return {
        id: exp.id,
        description: exp.description,
        amount,
        type: exp.type,
        category: exp.category,
        date: exp.date,
        paymentMethod: (exp as any).paymentMethod || PaymentMethod.STANDARD,
        purchaseDate: (exp as any).purchaseDate || null,
        billingMonth: (exp as any).billingMonth || null,
        cardName: (exp as any).cardName || null,
        scope: exp.scope,
        paidByName: exp.paidBy?.name || exp.user?.name || null,
        authorName: exp.user?.name || null,
        installmentNumber: exp.installmentNumber,
        totalInstallments: exp.totalInstallments,
      };
    });

    return {
      items,
      meta: {
        periodLabel: this.buildPeriodLabel(filters),
        scopeLabel:
          filters?.scope === 'PRIVATE'
            ? 'Privado (seu)'
            : filters?.scope === 'SHARED'
              ? 'Compartilhado (casa)'
              : 'Todos (seus privados + compartilhados)',
        typeLabel: this.buildTypeLabel(filters?.type),
        totalIncome,
        totalExpense,
        balance: totalIncome - totalExpense,
        totalPrivate,
        totalShared,
      },
    };
  }

  private buildPeriodLabel(filters?: { month?: string; startDate?: string; endDate?: string }): string {
    if (filters?.startDate || filters?.endDate) {
      return `${filters.startDate || '...'} até ${filters.endDate || '...'}`;
    }
    if (filters?.month) {
      return filters.month;
    }
    return 'Todos os períodos';
  }

  private buildTypeLabel(type?: string): string {
    if (type === 'EXPENSE') return 'Apenas Gastos';
    if (type === 'INCOME') return 'Apenas Ganhos';
    return 'Gastos e Ganhos';
  }

  async getHouseholdImportContext(userId: string): Promise<{
    hasHousehold: boolean;
    householdId: string | null;
    members: Array<{ id: string; name: string; email: string }>;
  }> {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, email: true, householdId: true },
    });

    if (!user) {
      throw new NotFoundException('Usuário não encontrado');
    }

    if (!user.householdId) {
      return {
        hasHousehold: false,
        householdId: null,
        members: [{ id: user.id, name: user.name, email: user.email }],
      };
    }

    const members = await this.prisma.user.findMany({
      where: { householdId: user.householdId },
      select: { id: true, name: true, email: true },
    });

    return {
      hasHousehold: true,
      householdId: user.householdId,
      members,
    };
  }

  async findDuplicateIndex(
    userId: string,
    householdId: string | null,
    minDate: Date,
    maxDate: Date,
    buildSignature: (isoDate: string, amount: number, description: string) => string,
  ): Promise<Map<string, string>> {
    const scopeWhere = householdId
      ? {
          OR: [
            { userId, scope: RecordScope.PRIVATE },
            { householdId, scope: RecordScope.SHARED },
          ],
        }
      : { userId, scope: RecordScope.PRIVATE };

    const existing = await this.prisma.expense.findMany({
      where: {
        ...scopeWhere,
        date: { gte: minDate, lte: maxDate },
      },
      select: {
        id: true,
        date: true,
        amount: true,
        description: true,
      },
    });

    const map = new Map<string, string>();
    for (const row of existing) {
      const sig = buildSignature(row.date.toISOString(), Number(row.amount), row.description);
      if (!map.has(sig)) {
        map.set(sig, row.id);
      }
    }
    return map;
  }

  async commitImportedExpenses(
    userId: string,
    rawDto: CommitExpensesImportDto,
  ): Promise<CommitExpensesImportResponseDto> {
    const parsed = CommitExpensesImportDtoSchema.safeParse(rawDto);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message || 'Dados de importação inválidos.');
    }

    const dto = parsed.data;
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { id: true, name: true, householdId: true },
    });

    if (!user) {
      throw new NotFoundException('Usuário não encontrado');
    }

    const householdMembers = user.householdId
      ? await this.prisma.user.findMany({
          where: { householdId: user.householdId },
          select: { id: true },
        })
      : [{ id: userId }];

    const allowedMemberIds = new Set(householdMembers.map((m) => m.id));
    allowedMemberIds.add(userId);

    const isCreditCardBill = Boolean(dto.isCreditCardBill);
    const { billingMonth: billMonthParam, cardName: billCardName } = sanitizeAndValidateCardInputs(
      dto.billingMonth ?? undefined,
      dto.cardName ?? undefined,
    );

    const shouldPropagateFuture =
      dto.propagateFutureInstallments !== undefined
        ? dto.propagateFutureInstallments
        : dto.propagateInstallments !== false;
    const shouldPropagatePast =
      dto.propagatePastInstallments !== undefined
        ? dto.propagatePastInstallments
        : dto.propagateInstallments !== false;

    const groupIdsByPurchase = new Map<string, string>();
    const normalizeGroupKey = (desc: string) =>
      desc
        .normalize('NFD')
        .replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/[^\p{L}\p{N}]+/gu, ' ')
        .trim();

    const buildInstallmentSig = (isoDate: string, amount: number, desc: string) => {
      const monthKey = isoDate.slice(0, 7); // competência YYYY-MM
      const val = Number(amount).toFixed(2);
      const parsedInst = parseInstallmentInfo(desc);
      if (parsedInst) {
        return `${monthKey}|${val}|${normalizeGroupKey(parsedInst.baseDescription)}|${parsedInst.installmentNumber}/${parsedInst.totalInstallments}`;
      }
      return `${isoDate.slice(0, 10)}|${val}|${normalizeGroupKey(desc)}`;
    };

    const batchPurchaseInstallments = new Set<string>();
    const batchSigs = new Set<string>();

    const preparedItems = dto.items.map((item) => {
      const rawPurchaseDate = new Date(item.date);
      if (isNaN(rawPurchaseDate.getTime())) {
        throw new BadRequestException(`Data inválida no lançamento "${item.description}".`);
      }

      const normalizedPurchaseDate = new Date(
        Date.UTC(
          rawPurchaseDate.getUTCFullYear(),
          rawPurchaseDate.getUTCMonth(),
          rawPurchaseDate.getUTCDate(),
          12,
          0,
          0,
          0,
        ),
      );

      const effectiveScope =
        item.scope === RecordScope.SHARED && user.householdId
          ? RecordScope.SHARED
          : RecordScope.PRIVATE;

      let effectivePaidBy = userId;
      if (effectiveScope === RecordScope.SHARED && item.paidByUserId) {
        if (!allowedMemberIds.has(item.paidByUserId)) {
          throw new ForbiddenException('Pagador informado não pertence ao seu espaço compartilhado.');
        }
        effectivePaidBy = item.paidByUserId;
      }

      const cleanDesc = item.description.trim();
      const amount = Number(item.amount.toFixed(2));
      const isCreditCardItem = isCreditCardBill && item.type === TransactionType.EXPENSE;
      const billingInfo = isCreditCardItem
        ? resolveBillingDate(normalizedPurchaseDate, billMonthParam)
        : null;
      const effectiveCompetenceDate = isCreditCardItem ? billingInfo!.date : normalizedPurchaseDate;

      const parsedInst =
        item.type === TransactionType.EXPENSE ? parseInstallmentInfo(cleanDesc) : null;
      const installmentNumber =
        item.type === TransactionType.EXPENSE
          ? (item.installmentNumber ?? parsedInst?.installmentNumber ?? null)
          : null;
      const totalInstallments =
        item.type === TransactionType.EXPENSE
          ? (item.totalInstallments ?? parsedInst?.totalInstallments ?? null)
          : null;

      let installmentGroupId: string | null = null;
      let purchaseKey: string | null = null;
      const baseDesc = parsedInst?.baseDescription || cleanDesc;
      const padWidth = parsedInst?.padWidth ?? 2;

      if (installmentNumber && totalInstallments && totalInstallments >= 2) {
        purchaseKey = `${effectiveScope}|${effectivePaidBy}|${normalizeGroupKey(baseDesc)}|${totalInstallments}`;
        installmentGroupId = groupIdsByPurchase.get(purchaseKey) || randomUUID();
        groupIdsByPurchase.set(purchaseKey, installmentGroupId);
        batchPurchaseInstallments.add(`${purchaseKey}|${installmentNumber}`);
      }

      batchSigs.add(buildInstallmentSig(effectiveCompetenceDate.toISOString(), amount, cleanDesc));

      return {
        description: cleanDesc,
        amount,
        type: item.type,
        category: item.category,
        scope: effectiveScope,
        date: effectiveCompetenceDate,
        paymentMethod: isCreditCardItem ? PaymentMethod.CREDIT_CARD : PaymentMethod.STANDARD,
        purchaseDate: isCreditCardItem ? normalizedPurchaseDate : null,
        billingMonth: isCreditCardItem ? billingInfo!.billingMonth : null,
        cardName: isCreditCardItem ? (billCardName ?? null) : null,
        rawSource: dto.source,
        userId,
        paidByUserId: effectivePaidBy,
        householdId: effectiveScope === RecordScope.SHARED ? user.householdId : null,
        installmentGroupId,
        installmentNumber,
        totalInstallments,
        padWidth,
        purchaseKey,
      };
    });

    interface CommitExpenseInsertRow {
      description: string;
      amount: number;
      type: TransactionType;
      category: ExpenseCategory;
      scope: RecordScope;
      date: Date;
      paymentMethod: PaymentMethod;
      purchaseDate: Date | null;
      billingMonth: string | null;
      cardName: string | null;
      rawSource: string;
      userId: string;
      paidByUserId: string;
      householdId: string | null;
      installmentGroupId: string | null;
      installmentNumber: number | null;
      totalInstallments: number | null;
      direction?: 'PAST' | 'FUTURE';
    }

    const originalRecords: CommitExpenseInsertRow[] = preparedItems.map((p) => ({
      description: p.description,
      amount: p.amount,
      type: p.type,
      category: p.category,
      scope: p.scope,
      date: p.date,
      paymentMethod: p.paymentMethod,
      purchaseDate: p.purchaseDate,
      billingMonth: p.billingMonth,
      cardName: p.cardName,
      rawSource: p.rawSource,
      userId: p.userId,
      paidByUserId: p.paidByUserId,
      householdId: p.householdId,
      installmentGroupId: p.installmentGroupId,
      installmentNumber: p.installmentNumber,
      totalInstallments: p.totalInstallments,
    }));

    const projectedCandidates: CommitExpenseInsertRow[] = [];
    const seenProjectedKeys = new Set<string>();

    for (const p of preparedItems) {
      if (
        p.type !== TransactionType.EXPENSE ||
        !p.installmentNumber ||
        !p.totalInstallments ||
        !p.purchaseKey
      ) {
        continue;
      }

      const addCandidate = (targetNum: number, direction: 'PAST' | 'FUTURE') => {
        const batchKey = `${p.purchaseKey}|${targetNum}`;
        if (batchPurchaseInstallments.has(batchKey) || seenProjectedKeys.has(batchKey)) {
          return;
        }
        const offset = targetNum - p.installmentNumber!;
        const targetDate = calculateInstallmentDate(p.date, offset);
        const targetDesc = formatInstallmentDescription(
          p.description,
          targetNum,
          p.totalInstallments!,
          p.padWidth,
        );
        const targetSig = buildInstallmentSig(targetDate.toISOString(), p.amount, targetDesc);
        if (batchSigs.has(targetSig)) {
          return;
        }
        seenProjectedKeys.add(batchKey);
        projectedCandidates.push({
          description: targetDesc,
          amount: p.amount,
          type: p.type,
          category: p.category,
          scope: p.scope,
          date: targetDate,
          paymentMethod: p.paymentMethod,
          purchaseDate: p.purchaseDate,
          billingMonth: p.paymentMethod === PaymentMethod.CREDIT_CARD ? formatYearMonth(targetDate) : null,
          cardName: p.cardName,
          rawSource: p.rawSource,
          userId: p.userId,
          paidByUserId: p.paidByUserId,
          householdId: p.householdId,
          installmentGroupId: p.installmentGroupId,
          installmentNumber: targetNum,
          totalInstallments: p.totalInstallments,
          direction,
        });
      };

      if (shouldPropagatePast && p.installmentNumber > 1) {
        for (let prevNum = 1; prevNum < p.installmentNumber; prevNum++) {
          addCandidate(prevNum, 'PAST');
        }
      }

      if (shouldPropagateFuture && p.installmentNumber < p.totalInstallments) {
        for (let nextNum = p.installmentNumber + 1; nextNum <= p.totalInstallments; nextNum++) {
          addCandidate(nextNum, 'FUTURE');
        }
      }
    }

    let finalOriginals = originalRecords;
    let finalProjected = projectedCandidates;
    let skippedCount = 0;

    const hasOriginalInstallments = originalRecords.some((r) => r.installmentNumber != null);
    if (
      (projectedCandidates.length > 0 || hasOriginalInstallments) &&
      typeof this.prisma.expense?.findMany === 'function'
    ) {
      const allDates = [...originalRecords, ...projectedCandidates].map((c) => c.date.getTime());
      if (allDates.length > 0) {
        const minDate = new Date(Math.min(...allDates) - 86400000);
        const maxDate = new Date(Math.max(...allDates) + 86400000);
        const existingScopeWhere = user.householdId
          ? {
              OR: [
                { userId, scope: RecordScope.PRIVATE },
                { householdId: user.householdId, scope: RecordScope.SHARED },
              ],
            }
          : { userId, scope: RecordScope.PRIVATE };

        const existingRows = await this.prisma.expense.findMany({
          where: {
            ...existingScopeWhere,
            date: { gte: minDate, lte: maxDate },
          },
          select: { date: true, amount: true, description: true },
        });

        const existingSigSet = new Set(
          existingRows.map((row) =>
            buildInstallmentSig(row.date.toISOString(), Number(row.amount), row.description),
          ),
        );

        finalOriginals = originalRecords.filter((orig) => {
          if (orig.installmentNumber == null) return true;
          return !existingSigSet.has(
            buildInstallmentSig(orig.date.toISOString(), orig.amount, orig.description),
          );
        });
        finalProjected = projectedCandidates.filter(
          (cand) => !existingSigSet.has(buildInstallmentSig(cand.date.toISOString(), cand.amount, cand.description)),
        );
        skippedCount =
          originalRecords.length -
          finalOriginals.length +
          (projectedCandidates.length - finalProjected.length);
      }
    }

    const projectedPastCount = finalProjected.filter((c) => c.direction === 'PAST').length;
    const projectedFutureCount = finalProjected.filter((c) => c.direction === 'FUTURE').length;
    const recordsToInsert = [...finalOriginals, ...finalProjected];

    if (recordsToInsert.length > 0) {
      try {
        await this.prisma.$transaction(
          async (tx) => {
            await tx.expense.createMany({
              data: recordsToInsert.map((data) => ({
                description: data.description,
                amount: data.amount,
                type: data.type as any,
                category: data.category as any,
                scope: data.scope as any,
                date: data.date,
                paymentMethod: data.paymentMethod as any,
                purchaseDate: data.purchaseDate,
                billingMonth: data.billingMonth,
                cardName: data.cardName,
                rawSource: data.rawSource,
                userId: data.userId,
                paidByUserId: data.paidByUserId,
                householdId: data.householdId,
                installmentGroupId: data.installmentGroupId,
                installmentNumber: data.installmentNumber,
                totalInstallments: data.totalInstallments,
              })),
            });
          },
          { maxWait: 10000, timeout: 30000 },
        );
      } catch (err: any) {
        if (
          err instanceof BadRequestException ||
          err instanceof ForbiddenException ||
          err instanceof NotFoundException
        ) {
          throw err;
        }
        this.logger.error(`Erro ao persistir importação em lote para usuário ${userId}: ${err?.message}`);
        throw new InternalServerErrorException(
          'Não foi possível salvar os lançamentos importados. Tente novamente.',
        );
      }
    }

    let sharedCount = 0;
    let privateCount = 0;
    let sharedTotalAmount = 0;

    for (const item of recordsToInsert) {
      if (item.scope === RecordScope.SHARED) {
        sharedCount++;
        sharedTotalAmount += Number(item.amount);
      } else {
        privateCount++;
      }
    }

    if (recordsToInsert.length > 0) {
      this.realtimeService.emit({
        type: 'EXPENSE_CREATED',
        userId,
        householdId: sharedCount > 0 ? user.householdId : null,
        data: {
          origin: dto.source,
          createdCount: recordsToInsert.length,
        },
      });
    }

    if (sharedCount > 0 && user.householdId) {
      const formattedTotal = sharedTotalAmount.toLocaleString('pt-BR', {
        style: 'currency',
        currency: 'BRL',
      });
      await this.notificationsService.notifyHouseholdPartners({
        actorUserId: userId,
        householdId: user.householdId,
        type: NotificationType.SHARED_EXPENSE_CREATED,
        title: '📊 Planilha de Gastos Importada',
        body: `${user.name || 'Seu par'} importou ${sharedCount} lançamento${sharedCount > 1 ? 's' : ''} compartilhado${sharedCount > 1 ? 's' : ''} (${formattedTotal}).`,
        deepLink: '/(tabs)/expenses',
        metadata: {
          source: dto.source,
          sharedCount,
          sharedTotalAmount,
          projectedPastCount,
          projectedFutureCount,
        },
      });
    }

    return {
      createdCount: recordsToInsert.length,
      sharedCount,
      privateCount,
      skippedCount,
      projectedInstallmentsCount: projectedFutureCount,
      projectedPastCount,
      projectedFutureCount,
    };
  }

  private mapExpense(exp: any) {
    const paidByObj = exp.paidBy
      ? { id: exp.paidBy.id, name: exp.paidBy.name }
      : exp.user
        ? { id: exp.user.id, name: exp.user.name }
        : null;

    return {
      id: exp.id,
      description: exp.description,
      amount: Number(exp.amount),
      type: exp.type || TransactionType.EXPENSE,
      category: exp.category,
      date: exp.date.toISOString(),
      paymentMethod: exp.paymentMethod || PaymentMethod.STANDARD,
      purchaseDate: exp.purchaseDate ? exp.purchaseDate.toISOString() : null,
      billingMonth: exp.billingMonth || null,
      cardName: exp.cardName || null,
      scope: exp.scope,
      rawSource: exp.rawSource,
      userId: exp.userId,
      paidByUserId: exp.paidByUserId || exp.userId,
      paidBy: paidByObj,
      settlementId: exp.settlementId || null,
      householdId: exp.householdId,
      installmentGroupId: exp.installmentGroupId || null,
      installmentNumber: exp.installmentNumber || null,
      totalInstallments: exp.totalInstallments || null,
      author: {
        id: exp.user ? exp.user.id : exp.userId,
        name: exp.user ? exp.user.name : 'Usuário',
      },
      createdAt: exp.createdAt.toISOString(),
      updatedAt: exp.updatedAt.toISOString(),
    };
  }

  private mapSettlement(s: any, expensesCount: number): SettlementDto {
    return {
      id: s.id,
      householdId: s.householdId,
      periodStart: s.periodStart.toISOString(),
      periodEnd: s.periodEnd.toISOString(),
      totalShared: Number(s.totalShared),
      breakdown: Array.isArray(s.breakdown) ? s.breakdown : [],
      fromUserId: s.fromUserId,
      fromUser: s.fromUser ? { id: s.fromUser.id, name: s.fromUser.name } : null,
      toUserId: s.toUserId,
      toUser: s.toUser ? { id: s.toUser.id, name: s.toUser.name } : null,
      transferAmount: Number(s.transferAmount),
      status: s.status,
      closedByUserId: s.closedByUserId,
      closedBy: s.closedBy ? { id: s.closedBy.id, name: s.closedBy.name } : null,
      settledAt: s.settledAt ? s.settledAt.toISOString() : null,
      notes: s.notes || null,
      expensesCount,
      createdAt: s.createdAt.toISOString(),
    };
  }
}
