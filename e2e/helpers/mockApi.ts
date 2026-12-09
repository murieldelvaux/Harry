import { Page } from '@playwright/test';
import { RecordScope, TransactionType, GoalStatus } from '../../packages/shared/src';

function calculateInstallmentDate(baseDate: Date, installmentIndex: number): Date {
  const baseYear = baseDate.getUTCFullYear();
  const baseMonth = baseDate.getUTCMonth();
  const baseDay = baseDate.getUTCDate();
  const totalMonths = baseMonth + installmentIndex;
  const targetYear = baseYear + Math.floor(totalMonths / 12);
  const targetMonth = ((totalMonths % 12) + 12) % 12;
  const daysInTargetMonth = new Date(Date.UTC(targetYear, targetMonth + 1, 0)).getUTCDate();
  const targetDay = Math.min(baseDay, daysInTargetMonth);
  return new Date(Date.UTC(targetYear, targetMonth, targetDay, 12, 0, 0, 0));
}

function formatYearMonth(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function resolveMockBillingDate(
  purchaseDate: Date,
  billingMonth?: string | null,
): { date: Date; billingMonth: string } {
  const baseDay = purchaseDate.getUTCDate();
  let targetYear: number;
  let targetMonthIndex: number;

  if (billingMonth && /^\d{4}-(0[1-9]|1[0-2])$/.test(billingMonth)) {
    const [yStr, mStr] = billingMonth.split('-');
    targetYear = parseInt(yStr, 10);
    targetMonthIndex = parseInt(mStr, 10) - 1;
  } else {
    const nextDate = calculateInstallmentDate(purchaseDate, 1);
    targetYear = nextDate.getUTCFullYear();
    targetMonthIndex = nextDate.getUTCMonth();
  }

  const daysInMonth = new Date(Date.UTC(targetYear, targetMonthIndex + 1, 0)).getUTCDate();
  const targetDay = Math.min(baseDay, daysInMonth);
  const date = new Date(Date.UTC(targetYear, targetMonthIndex, targetDay, 12, 0, 0, 0));
  return { date, billingMonth: formatYearMonth(date) };
}

export interface MockUser {
  id: string;
  name: string;
  email: string;
  phoneNumber?: string;
  householdId?: string;
  household?: {
    id: string;
    name: string;
    inviteCode: string;
  };
}

export interface SetupMockApiOptions {
  user?: MockUser | null;
  expenses?: any[];
  goals?: any[];
  tasks?: any[];
  shoppingItems?: any[];
  calendarEvents?: any[];
  googleSheetsReauthRequired?: boolean;
}

export const defaultMockUser: MockUser = {
  id: 'user-muriel-123',
  name: 'Muriel',
  email: 'muriel@harry.app',
  phoneNumber: '+5511988881111',
  householdId: 'household-nexo-1',
  household: {
    id: 'household-nexo-1',
    name: 'Nossa Casa',
    inviteCode: 'NEXO-2026',
  },
};

export const defaultMockPartner: MockUser = {
  id: 'user-lucas-456',
  name: 'Lucas',
  email: 'parceiro@harry.app',
  phoneNumber: '+5511977772222',
  householdId: 'household-nexo-1',
};

export async function setupMockApi(page: Page, options: SetupMockApiOptions = {}) {
  let currentUser = options.user === undefined ? defaultMockUser : options.user;

  let expenses = options.expenses
    ? [...options.expenses]
    : [
        {
          id: 'exp-1',
          description: 'Supermercado Mensal',
          amount: 450.0,
          category: 'FOOD_MARKET',
          scope: RecordScope.SHARED,
          type: TransactionType.EXPENSE,
          date: new Date().toISOString(),
          userId: defaultMockUser.id,
          householdId: 'household-nexo-1',
        },
        {
          id: 'exp-2',
          description: 'Internet Fibra',
          amount: 150.0,
          category: 'UTILITIES',
          scope: RecordScope.SHARED,
          type: TransactionType.EXPENSE,
          date: new Date().toISOString(),
          userId: defaultMockPartner.id,
          householdId: 'household-nexo-1',
        },
        {
          id: 'exp-3',
          description: 'Curso Online',
          amount: 89.9,
          category: 'OTHER',
          scope: RecordScope.PRIVATE,
          type: TransactionType.EXPENSE,
          date: new Date().toISOString(),
          userId: defaultMockUser.id,
        },
        {
          id: 'exp-4',
          description: 'Salário Mensal',
          amount: 5000.0,
          category: 'SALARY',
          scope: RecordScope.PRIVATE,
          type: TransactionType.INCOME,
          date: new Date().toISOString(),
          userId: defaultMockUser.id,
        },
      ];

  let goals = options.goals
    ? [...options.goals]
    : [
        {
          id: 'goal-1',
          title: 'Viagem de Férias',
          targetAmount: 12000.0,
          currentAmount: 4800.0,
          status: GoalStatus.IN_PROGRESS,
          scope: RecordScope.SHARED,
          userId: defaultMockUser.id,
          householdId: 'household-nexo-1',
          targetDate: '2026-12-20',
        },
        {
          id: 'goal-2',
          title: 'Reserva de Emergência',
          targetAmount: 15000.0,
          currentAmount: 9000.0,
          status: GoalStatus.IN_PROGRESS,
          scope: RecordScope.PRIVATE,
          userId: defaultMockUser.id,
        },
      ];

  let tasks = options.tasks
    ? [...options.tasks]
    : [
        {
          id: 'task-1',
          title: 'Pagar conta de energia',
          dueDate: new Date(Date.now() + 86400000 * 2).toISOString(),
          isCompleted: false,
          scope: RecordScope.SHARED,
          userId: defaultMockUser.id,
          householdId: 'household-nexo-1',
        },
        {
          id: 'task-2',
          title: 'Comprar ração do gato',
          dueDate: new Date().toISOString(),
          isCompleted: true,
          scope: RecordScope.SHARED,
          userId: defaultMockUser.id,
          householdId: 'household-nexo-1',
        },
      ];

  let shoppingItems = options.shoppingItems
    ? [...options.shoppingItems]
    : [
        {
          id: 'shop-1',
          name: 'Café em grãos',
          quantity: 1,
          isCompleted: false,
          scope: RecordScope.SHARED,
          userId: defaultMockUser.id,
          householdId: 'household-nexo-1',
        },
        {
          id: 'shop-2',
          name: 'Azeite de oliva extra virgem',
          quantity: 2,
          isCompleted: true,
          scope: RecordScope.SHARED,
          userId: defaultMockUser.id,
          householdId: 'household-nexo-1',
        },
      ];

  let calendarEvents = options.calendarEvents
    ? [...options.calendarEvents]
    : [
        {
          id: 'evt-1',
          title: 'Jantar em Família',
          description: 'Restaurante italiano',
          startDate: new Date().toISOString(),
          endDate: new Date(Date.now() + 7200000).toISOString(),
          isAllDay: false,
          userId: defaultMockUser.id,
          householdId: 'household-nexo-1',
        },
      ];

  let settlements: any[] = [];
  let workouts: any[] = [
    {
      id: 'wk-garmin-planned-1',
      userId: defaultMockUser.id,
      userName: defaultMockUser.name,
      householdId: 'household-nexo-1',
      provider: 'GARMIN',
      modality: 'RUNNING',
      status: 'PLANNED',
      workoutType: 'Intervalado / Tiros',
      targetPace: '4:30 - 4:40 /km',
      targetHrZone: 'Zona 4-5',
      title: 'Tiros de Velocidade 5x 800m VO2Max (Garmin Coach)',
      durationMinutes: 45,
      distanceKm: 7.5,
      calories: 510,
      runningSteps: [
        {
          phase: 'WARMUP',
          phaseLabel: 'Aquecimento',
          durationOrDistance: '15 min (2.5 km)',
          targetPace: '5:50 /km',
          targetHeartRateZone: 'Zona 2',
        },
        {
          phase: 'INTERVAL',
          phaseLabel: 'Bloco Principal — 5x 800m Forte',
          durationOrDistance: '5x 800m',
          targetPace: '4:30 - 4:40 /km',
          targetHeartRateZone: 'Zona 5',
        },
      ],
      notes: 'Planejado na planilha da semana',
      startedAt: new Date(Date.now() + 86400000).toISOString(),
    },
    {
      id: 'wk-1',
      userId: defaultMockUser.id,
      userName: defaultMockUser.name,
      householdId: 'household-nexo-1',
      provider: 'STRAVA',
      modality: 'STRENGTH',
      status: 'COMPLETED',
      title: 'Treino de Força — Superiores & Core',
      durationMinutes: 52,
      setsCount: 14,
      totalVolumeKg: 3840,
      calories: 360,
      exercises: [
        { name: 'Supino Inclinado', sets: 4, reps: '10', weightKg: 24 },
        { name: 'Puxada Frontal', sets: 4, reps: '12', weightKg: 45 },
      ],
      notes: 'Sincronizado via Strava (WeightTraining) • Garmin Connect',
      startedAt: new Date().toISOString(),
    },
    {
      id: 'wk-2',
      userId: defaultMockPartner.id,
      userName: defaultMockPartner.name,
      householdId: 'household-nexo-1',
      provider: 'GARMIN',
      modality: 'RUNNING',
      status: 'COMPLETED',
      workoutType: 'Base Aeróbica (Z2)',
      title: 'Corrida Base Aeróbica Z2 (Garmin Forerunner)',
      durationMinutes: 33,
      distanceKm: 6.2,
      paceSecondsPerKm: 319,
      averageHeartRate: 148,
      calories: 415,
      notes: 'Sincronizado via Garmin Connect',
      startedAt: new Date().toISOString(),
    },
  ];
  let fitnessIntegrations: any[] = [
    {
      id: 'int-garmin',
      userId: defaultMockUser.id,
      provider: 'GARMIN',
      athleteId: 'Muriel Delvaux (Garmin Connect)',
      isActive: true,
      lastSyncedAt: new Date().toISOString(),
    },
    {
      id: 'int-strava',
      userId: defaultMockUser.id,
      provider: 'STRAVA',
      athleteId: null,
      isActive: false,
      lastSyncedAt: null,
    },
  ];

  // Injetar token no localStorage para o web client
  if (currentUser) {
    await page.addInitScript(() => {
      localStorage.setItem('harry_auth_token', 'mock-jwt-token-muriel');
      localStorage.setItem('nexo_auth_token', 'mock-jwt-token-muriel');
      localStorage.setItem('harry_refresh_token', 'mock-refresh-token-muriel');
    });
  } else {
    await page.addInitScript(() => {
      localStorage.removeItem('harry_auth_token');
      localStorage.removeItem('nexo_auth_token');
      localStorage.removeItem('harry_refresh_token');
    });
  }

  // Interceptar todas as rotas de API da aplicação
  await page.route('**/api/v1/**', async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const pathname = url.pathname.replace(/^.*\/api\/v1/, '');

    // 1. Auth routes
    if (pathname === '/auth/me') {
      const authHeader = route.request().headers()['authorization'];
      if (!currentUser || !authHeader) {
        return route.fulfill({ status: 401, json: { message: 'Unauthorized' } });
      }
      return route.fulfill({ status: 200, json: currentUser });
    }

    if (pathname === '/auth/login' && method === 'POST') {
      const body = route.request().postDataJSON();
      currentUser = {
        ...defaultMockUser,
        email: body.email,
      };
      return route.fulfill({
        status: 200,
        json: {
          accessToken: 'mock-jwt-token-muriel',
          user: currentUser,
        },
      });
    }

    if (pathname === '/auth/register' && method === 'POST') {
      const body = route.request().postDataJSON();
      currentUser = {
        id: 'new-user-' + Date.now(),
        name: body.name || 'Novo Usuário',
        email: body.email,
        phoneNumber: body.phoneNumber,
      };
      return route.fulfill({
        status: 201,
        json: {
          accessToken: 'mock-jwt-token-new',
          user: currentUser,
        },
      });
    }

    if (pathname === '/auth/forgot-password' && method === 'POST') {
      return route.fulfill({
        status: 200,
        json: { success: true, message: 'Código de recuperação enviado para o email!', devCode: '123456' },
      });
    }

    if (pathname === '/auth/profile' && method === 'PUT') {
      const body = route.request().postDataJSON();
      if (currentUser) {
        currentUser = { ...currentUser, ...body };
      }
      return route.fulfill({ status: 200, json: currentUser });
    }

    if (pathname === '/auth/phone' && method === 'PUT') {
      const body = route.request().postDataJSON();
      if (currentUser) {
        currentUser = { ...currentUser, phoneNumber: body.phoneNumber };
      }
      return route.fulfill({ status: 200, json: currentUser });
    }

    // 2. Expenses routes
    if (pathname === '/expenses' && method === 'GET') {
      const type = url.searchParams.get('type');
      const scope = url.searchParams.get('scope');
      const month = url.searchParams.get('month');

      const monthScoped = month
        ? expenses.filter((e) => !e.date || e.date.slice(0, 7) === month)
        : [...expenses];

      let filtered = [...monthScoped];
      if (type) {
        filtered = filtered.filter((e) => (e.type || 'EXPENSE') === type);
      }
      if (scope && scope !== 'ALL') {
        filtered = filtered.filter((e) => e.scope === scope);
      }

      const totalExpense = monthScoped
        .filter((e) => (e.type || 'EXPENSE') === 'EXPENSE')
        .reduce((sum, e) => sum + Number(e.amount || 0), 0);

      const totalIncome = monthScoped
        .filter((e) => e.type === 'INCOME')
        .reduce((sum, e) => sum + Number(e.amount || 0), 0);

      const myIncome = totalIncome;
      const myPrivateExpenses = monthScoped
        .filter((e) => (e.type || 'EXPENSE') === 'EXPENSE' && e.scope === RecordScope.PRIVATE)
        .reduce((sum, e) => sum + Number(e.amount || 0), 0);

      const totalShared = monthScoped
        .filter((e) => (e.type || 'EXPENSE') === 'EXPENSE' && e.scope === RecordScope.SHARED)
        .reduce((sum, e) => sum + Number(e.amount || 0), 0);

      const myShareOfSharedExpenses = totalShared / 2;
      const myTotalExpenses = myPrivateExpenses + myShareOfSharedExpenses;
      const myBalance = myIncome - myTotalExpenses;

      return route.fulfill({
        status: 200,
        json: {
          items: filtered,
          summary: {
            myIncome,
            myPrivateExpenses,
            myShareOfSharedExpenses,
            myTotalExpenses,
            myBalance,
            jointIncome: totalIncome,
            jointExpenses: totalExpense,
            jointBalance: totalIncome - totalExpense,
            totalIncome,
            totalExpense,
            balance: totalIncome - totalExpense,
            totalPrivate: myPrivateExpenses,
            totalShared,
            userShareOfShared: myShareOfSharedExpenses,
            partnerPrivate: 0,
            month: month || new Date().toISOString().slice(0, 7),
          },
        },
      });
    }

    if (pathname === '/expenses' && method === 'POST') {
      const body = route.request().postDataJSON();
      const isCreditCard =
        body.paymentMethod === 'CREDIT_CARD' && body.type !== TransactionType.INCOME;
      const rawPurchaseDate = body.purchaseDate
        ? new Date(body.purchaseDate)
        : body.date
          ? new Date(body.date)
          : new Date();
      const billingInfo = isCreditCard
        ? resolveMockBillingDate(rawPurchaseDate, body.billingMonth)
        : null;

      if (body.totalInstallments && body.totalInstallments > 1) {
        const N = body.totalInstallments;
        const totalAmount = Number(body.amount);
        const baseInstallmentAmount = Math.floor((totalAmount / N) * 100) / 100;
        const remainder = Math.round((totalAmount - (baseInstallmentAmount * N)) * 100) / 100;
        const installmentGroupId = 'inst-grp-' + Date.now();
        const baseDate = isCreditCard
          ? billingInfo!.date
          : body.date
            ? new Date(body.date)
            : new Date();

        const createdList = [];
        for (let i = 1; i <= N; i++) {
          const instDate = calculateInstallmentDate(baseDate, i - 1);
          const currentAmount = i === 1 ? baseInstallmentAmount + remainder : baseInstallmentAmount;
          const currentDesc = body.description.includes('(') ? body.description : `${body.description} (${i}/${N})`;

          const item = {
            id: `exp-inst-${Date.now()}-${i}`,
            ...body,
            description: currentDesc,
            amount: currentAmount,
            date: instDate.toISOString(),
            paymentMethod: isCreditCard ? 'CREDIT_CARD' : 'STANDARD',
            purchaseDate: isCreditCard ? rawPurchaseDate.toISOString() : null,
            billingMonth: isCreditCard ? formatYearMonth(instDate) : null,
            cardName: isCreditCard ? (body.cardName || null) : null,
            userId: currentUser?.id,
            householdId: currentUser?.householdId,
            installmentGroupId,
            installmentNumber: i,
            totalInstallments: N,
          };
          expenses.unshift(item);
          createdList.push(item);
        }
        return route.fulfill({ status: 201, json: createdList[0] });
      }

      const newExpense = {
        id: 'exp-' + Date.now(),
        ...body,
        userId: currentUser?.id,
        householdId: currentUser?.householdId,
        date: isCreditCard ? billingInfo!.date.toISOString() : (body.date || new Date().toISOString()),
        paymentMethod: isCreditCard ? 'CREDIT_CARD' : 'STANDARD',
        purchaseDate: isCreditCard ? rawPurchaseDate.toISOString() : null,
        billingMonth: isCreditCard ? billingInfo!.billingMonth : null,
        cardName: isCreditCard ? (body.cardName || null) : null,
      };
      expenses.unshift(newExpense);
      return route.fulfill({ status: 201, json: newExpense });
    }

    if (pathname === '/expenses/export' && method === 'GET') {
      const format = url.searchParams.get('format') || 'xlsx';
      if (format === 'csv') {
        return route.fulfill({
          status: 200,
          headers: {
            'Content-Type': 'text/csv; charset=utf-8',
            'Content-Disposition': 'attachment; filename="nexo-gastos-mock.csv"',
          },
          body: '\uFEFFData;Descrição;Valor;Tipo;Categoria;Escopo\r\n09/12/2026;Supermercado Mensal;450,00;Gasto;Mercado;Compartilhado',
        });
      }
      return route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="nexo-gastos-mock.xlsx"',
        },
        body: Buffer.from('PK\x03\x04mock-xlsx-export'),
      });
    }

    if (pathname === '/expenses/import/template' && method === 'GET') {
      return route.fulfill({
        status: 200,
        headers: {
          'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'Content-Disposition': 'attachment; filename="nexo-modelo-gastos.xlsx"',
        },
        body: Buffer.from('PK\x03\x04mock-xlsx-template'),
      });
    }

    if (pathname === '/expenses/export/google-sheets' && method === 'POST') {
      if (options.googleSheetsReauthRequired) {
        return route.fulfill({
          status: 403,
          json: {
            code: 'GOOGLE_SHEETS_REAUTH_REQUIRED',
            message: 'Autorize o acesso ao Google Planilhas na sua conta Google para continuar.',
          },
        });
      }
      const body = route.request().postDataJSON() || {};
      return route.fulfill({
        status: 201,
        json: {
          spreadsheetId: 'mock-gsheet-1234567890',
          spreadsheetUrl: 'https://docs.google.com/spreadsheets/d/mock-gsheet-1234567890/edit',
          title: body.title || 'Nexo Finanças — Dezembro 2026',
          exportedCount: expenses.length,
        },
      });
    }

    if (pathname === '/expenses/import/preview' && method === 'POST') {
      const todayIso = new Date().toISOString().slice(0, 10) + 'T12:00:00.000Z';
      return route.fulfill({
        status: 200,
        json: {
          source: 'csv_import',
          fileName: 'gastos-teste.csv',
          selectedSheet: 'CSV',
          availableSheets: ['CSV'],
          availableColumns: ['Data', 'Descrição', 'Valor', 'Tipo', 'Categoria', 'Escopo'],
          detectedMapping: {
            date: 'Data',
            description: 'Descrição',
            amount: 'Valor',
            type: 'Tipo',
            category: 'Categoria',
            scope: 'Escopo',
          },
          rows: [
            {
              rowNumber: 2,
              date: todayIso,
              description: 'Padaria Importada',
              amount: 34.5,
              type: TransactionType.EXPENSE,
              category: 'FOOD_MARKET',
              scope: RecordScope.SHARED,
              paidByUserId: currentUser?.id,
              paidByName: currentUser?.name,
              installmentNumber: null,
              totalInstallments: null,
              projectedFutureInstallments: 0,
              status: 'VALID',
              errors: [],
              warnings: [],
              isDuplicate: false,
              duplicateOfExpenseId: null,
            },
            {
              rowNumber: 3,
              date: todayIso,
              description: 'Lojas Edmil (09/10)',
              amount: 120.0,
              type: TransactionType.EXPENSE,
              category: 'OTHER',
              scope: RecordScope.PRIVATE,
              paidByUserId: currentUser?.id,
              paidByName: currentUser?.name,
              installmentNumber: 9,
              totalInstallments: 10,
              projectedPastInstallments: 8,
              projectedFutureInstallments: 1,
              status: 'VALID',
              errors: [],
              warnings: [],
              isDuplicate: false,
              duplicateOfExpenseId: null,
            },
            {
              rowNumber: 4,
              date: todayIso,
              description: 'Supermercado Mensal',
              amount: 450.0,
              type: TransactionType.EXPENSE,
              category: 'FOOD_MARKET',
              scope: RecordScope.SHARED,
              paidByUserId: currentUser?.id,
              paidByName: currentUser?.name,
              status: 'WARNING',
              errors: [],
              warnings: ['Possível duplicata de lançamento já existente'],
              isDuplicate: true,
              duplicateOfExpenseId: 'exp-1',
            },
            {
              rowNumber: 5,
              date: null,
              description: 'Linha Inválida',
              amount: 0,
              type: TransactionType.EXPENSE,
              category: 'OTHER',
              scope: RecordScope.PRIVATE,
              status: 'ERROR',
              errors: ['Data inválida ou ausente', 'Valor inválido ou zerado'],
              warnings: [],
              isDuplicate: false,
              duplicateOfExpenseId: null,
            },
          ],
          summary: {
            totalRows: 4,
            validCount: 2,
            warningCount: 1,
            errorCount: 1,
            duplicateCount: 1,
            totalExpenseAmount: 604.5,
            totalIncomeAmount: 0,
            projectedInstallmentsCount: 1,
            projectedPastCount: 8,
            projectedFutureCount: 1,
          },
        },
      });
    }

    if (pathname === '/expenses/import/google-sheets/preview' && method === 'POST') {
      const todayIso = new Date().toISOString().slice(0, 10) + 'T12:00:00.000Z';
      return route.fulfill({
        status: 200,
        json: {
          source: 'google_sheets_import',
          spreadsheetId: '1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms',
          spreadsheetTitle: 'Planilha Gastos Casa',
          selectedSheet: 'Lançamentos',
          availableSheets: ['Lançamentos', 'Resumo'],
          availableColumns: ['Data', 'Descrição', 'Valor', 'Tipo', 'Categoria', 'Escopo'],
          detectedMapping: {
            date: 'Data',
            description: 'Descrição',
            amount: 'Valor',
            type: 'Tipo',
            category: 'Categoria',
            scope: 'Escopo',
          },
          rows: [
            {
              rowNumber: 2,
              date: todayIso,
              description: 'Farmácia Google Sheets',
              amount: 92.8,
              type: TransactionType.EXPENSE,
              category: 'HEALTH',
              scope: RecordScope.PRIVATE,
              paidByUserId: currentUser?.id,
              paidByName: currentUser?.name,
              status: 'VALID',
              errors: [],
              warnings: [],
              isDuplicate: false,
              duplicateOfExpenseId: null,
            },
          ],
          summary: {
            totalRows: 1,
            validCount: 1,
            warningCount: 0,
            errorCount: 0,
            duplicateCount: 0,
            totalExpenseAmount: 92.8,
            totalIncomeAmount: 0,
          },
        },
      });
    }

    if (pathname === '/expenses/import/commit' && method === 'POST') {
      const body = route.request().postDataJSON();
      const items = Array.isArray(body?.items) ? body.items : [];
      const isCreditCardBill = Boolean(body?.isCreditCardBill);
      const billMonth = body?.billingMonth || null;
      const billCardName = body?.cardName ? String(body.cardName).trim() : null;
      const propagatePast =
        body?.propagatePastInstallments !== undefined
          ? Boolean(body.propagatePastInstallments)
          : body?.propagateInstallments !== false;
      const propagateFuture =
        body?.propagateFutureInstallments !== undefined
          ? Boolean(body.propagateFutureInstallments)
          : body?.propagateInstallments !== false;

      let sharedCount = 0;
      let privateCount = 0;
      let projectedPastCount = 0;
      let projectedFutureCount = 0;

      for (const item of items) {
        const pushRow = (rowItem: any) => {
          if (rowItem.scope === RecordScope.SHARED) sharedCount++;
          else privateCount++;
          expenses.unshift({
            id: `exp-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            ...rowItem,
            rawSource: body.source,
            userId: currentUser?.id,
            householdId: rowItem.scope === RecordScope.SHARED ? currentUser?.householdId : null,
          });
        };

        const groupId =
          item.totalInstallments && item.totalInstallments >= 2
            ? `grp-imp-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`
            : null;

        const origPurchaseDate = new Date(item.date);
        const isCardRow = isCreditCardBill && item.type !== TransactionType.INCOME;
        const competenceDate = isCardRow
          ? resolveMockBillingDate(origPurchaseDate, billMonth).date
          : origPurchaseDate;

        pushRow({
          ...item,
          date: competenceDate.toISOString(),
          paymentMethod: isCardRow ? 'CREDIT_CARD' : 'STANDARD',
          purchaseDate: isCardRow ? origPurchaseDate.toISOString() : null,
          billingMonth: isCardRow ? formatYearMonth(competenceDate) : null,
          cardName: isCardRow ? billCardName : null,
          ...(groupId ? { installmentGroupId: groupId } : {}),
        });

        if (
          item.type !== TransactionType.INCOME &&
          item.installmentNumber &&
          item.totalInstallments
        ) {
          const pad = Math.max(
            String(item.installmentNumber).length,
            String(item.totalInstallments).length,
            2,
          );

          if (propagatePast && item.installmentNumber > 1) {
            for (let prevNum = 1; prevNum < item.installmentNumber; prevNum++) {
              const prevDate = calculateInstallmentDate(
                competenceDate,
                prevNum - item.installmentNumber,
              );
              const prevMarker = `(${String(prevNum).padStart(pad, '0')}/${String(item.totalInstallments).padStart(pad, '0')})`;
              const prevDesc = item.description.replace(/\(\s*\d{1,2}\s*\/\s*\d{1,2}\s*\)/, prevMarker);
              pushRow({
                ...item,
                description: prevDesc,
                date: prevDate.toISOString(),
                paymentMethod: isCardRow ? 'CREDIT_CARD' : 'STANDARD',
                purchaseDate: isCardRow ? origPurchaseDate.toISOString() : null,
                billingMonth: isCardRow ? formatYearMonth(prevDate) : null,
                cardName: isCardRow ? billCardName : null,
                installmentGroupId: groupId,
                installmentNumber: prevNum,
                totalInstallments: item.totalInstallments,
              });
              projectedPastCount++;
            }
          }

          if (propagateFuture && item.installmentNumber < item.totalInstallments) {
            for (let nextNum = item.installmentNumber + 1; nextNum <= item.totalInstallments; nextNum++) {
              const nextDate = calculateInstallmentDate(
                competenceDate,
                nextNum - item.installmentNumber,
              );
              const nextMarker = `(${String(nextNum).padStart(pad, '0')}/${String(item.totalInstallments).padStart(pad, '0')})`;
              const nextDesc = item.description.replace(/\(\s*\d{1,2}\s*\/\s*\d{1,2}\s*\)/, nextMarker);
              pushRow({
                ...item,
                description: nextDesc,
                date: nextDate.toISOString(),
                paymentMethod: isCardRow ? 'CREDIT_CARD' : 'STANDARD',
                purchaseDate: isCardRow ? origPurchaseDate.toISOString() : null,
                billingMonth: isCardRow ? formatYearMonth(nextDate) : null,
                cardName: isCardRow ? billCardName : null,
                installmentGroupId: groupId,
                installmentNumber: nextNum,
                totalInstallments: item.totalInstallments,
              });
              projectedFutureCount++;
            }
          }
        }
      }

      return route.fulfill({
        status: 201,
        json: {
          createdCount: sharedCount + privateCount,
          sharedCount,
          privateCount,
          skippedCount: 0,
          projectedInstallmentsCount: projectedFutureCount,
          projectedPastCount,
          projectedFutureCount,
        },
      });
    }

    if (pathname.match(/^\/expenses\/[a-zA-Z0-9_-]+$/) && method === 'PATCH') {
      const id = pathname.split('/').pop();
      const body = route.request().postDataJSON();
      const existing = expenses.find((e) => e.id === id);

      if (!existing) {
        return route.fulfill({ status: 404, json: { message: 'Expense not found' } });
      }

      if (body.totalInstallments && body.totalInstallments > 1) {
        const N = body.totalInstallments;
        const totalAmount = body.amount !== undefined ? Number(body.amount) : Number(existing.amount);
        const baseInstallmentAmount = Math.floor((totalAmount / N) * 100) / 100;
        const remainder = Math.round((totalAmount - (baseInstallmentAmount * N)) * 100) / 100;

        const rawDesc = body.description !== undefined ? body.description.trim() : existing.description;
        const baseDesc = rawDesc.replace(/\s*\(\d+\/\d+\)$/, '').trim();
        const baseDate = body.date ? new Date(body.date) : new Date(existing.date);

        if (existing.installmentGroupId) {
          expenses = expenses.filter((e) => e.installmentGroupId !== existing.installmentGroupId || e.id === id);
        }

        const installmentGroupId = existing.installmentGroupId || 'inst-grp-' + Date.now();
        const firstInstallmentAmount = baseInstallmentAmount + remainder;

        Object.assign(existing, {
          ...body,
          description: `${baseDesc} (1/${N})`,
          amount: firstInstallmentAmount,
          date: calculateInstallmentDate(baseDate, 0).toISOString(),
          installmentGroupId,
          installmentNumber: 1,
          totalInstallments: N,
        });

        for (let i = 2; i <= N; i++) {
          const instDate = calculateInstallmentDate(baseDate, i - 1);
          const item = {
            ...existing,
            id: `exp-inst-${Date.now()}-${i}`,
            description: `${baseDesc} (${i}/${N})`,
            amount: baseInstallmentAmount,
            date: instDate.toISOString(),
            installmentGroupId,
            installmentNumber: i,
            totalInstallments: N,
          };
          expenses.unshift(item);
        }

        return route.fulfill({ status: 200, json: existing });
      }

      if (body.totalInstallments === 1 && existing.installmentGroupId) {
        expenses = expenses.filter((e) => e.installmentGroupId !== existing.installmentGroupId || e.id === id);
        const rawDesc = body.description !== undefined ? body.description.trim() : existing.description;
        const cleanDesc = rawDesc.replace(/\s*\(\d+\/\d+\)$/, '').trim();
        Object.assign(existing, {
          ...body,
          description: cleanDesc,
          installmentGroupId: null,
          installmentNumber: null,
          totalInstallments: null,
        });
        return route.fulfill({ status: 200, json: existing });
      }

      const isCreditCard =
        (body.paymentMethod || existing.paymentMethod) === 'CREDIT_CARD' &&
        (body.type || existing.type) !== TransactionType.INCOME;
      const effectiveDate = body.date ? new Date(body.date) : new Date(existing.date);
      if (body.paymentMethod === 'STANDARD') {
        Object.assign(existing, body, {
          paymentMethod: 'STANDARD',
          purchaseDate: null,
          billingMonth: null,
          cardName: null,
        });
      } else if (isCreditCard) {
        const rawPurchase = body.purchaseDate
          ? new Date(body.purchaseDate)
          : existing.purchaseDate
            ? new Date(existing.purchaseDate)
            : effectiveDate;
        const resolved = resolveMockBillingDate(
          rawPurchase,
          body.billingMonth !== undefined ? body.billingMonth : existing.billingMonth,
        );
        Object.assign(existing, body, {
          paymentMethod: 'CREDIT_CARD',
          date: resolved.date.toISOString(),
          purchaseDate: rawPurchase.toISOString(),
          billingMonth: resolved.billingMonth,
          cardName: body.cardName !== undefined ? body.cardName : existing.cardName,
        });
      } else {
        Object.assign(existing, body);
      }
      return route.fulfill({ status: 200, json: existing });
    }

    if (pathname.match(/^\/expenses\/[a-zA-Z0-9_-]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      const deleteAll = url.searchParams.get('deleteAll') === 'true';
      const existing = expenses.find((e) => e.id === id);

      if (deleteAll && existing?.installmentGroupId) {
        expenses = expenses.filter((e) => e.installmentGroupId !== existing.installmentGroupId);
      } else {
        expenses = expenses.filter((e) => e.id !== id);
      }
      return route.fulfill({ status: 200, json: { success: true } });
    }

    // 3. Goals routes
    if (pathname === '/goals' && method === 'GET') {
      return route.fulfill({ status: 200, json: goals });
    }

    if (pathname === '/goals' && method === 'POST') {
      const body = route.request().postDataJSON();
      const newGoal = {
        id: 'goal-' + Date.now(),
        ...body,
        status: GoalStatus.IN_PROGRESS,
        userId: currentUser?.id,
        householdId: currentUser?.householdId,
      };
      goals.unshift(newGoal);
      return route.fulfill({ status: 201, json: newGoal });
    }

    if (pathname.match(/^\/goals\/[a-zA-Z0-9_-]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      goals = goals.filter((g) => g.id !== id);
      return route.fulfill({ status: 200, json: { success: true } });
    }

    // 4. Tasks routes
    if (pathname === '/tasks' && method === 'GET') {
      return route.fulfill({ status: 200, json: tasks });
    }

    if (pathname === '/tasks' && method === 'POST') {
      const body = route.request().postDataJSON();
      const newTask = {
        id: 'task-' + Date.now(),
        ...body,
        isCompleted: false,
        userId: currentUser?.id,
        householdId: currentUser?.householdId,
      };
      tasks.unshift(newTask);
      return route.fulfill({ status: 201, json: newTask });
    }

    if (pathname.match(/^\/tasks\/[a-zA-Z0-9_-]+\/toggle$/) && method === 'PUT') {
      const id = pathname.split('/')[2];
      tasks = tasks.map((t) => (t.id === id ? { ...t, isCompleted: !t.isCompleted } : t));
      const updated = tasks.find((t) => t.id === id);
      return route.fulfill({ status: 200, json: updated });
    }

    if (pathname.match(/^\/tasks\/[a-zA-Z0-9_-]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      tasks = tasks.filter((t) => t.id !== id);
      return route.fulfill({ status: 200, json: { success: true } });
    }

    // 5. Shopping List routes
    if (pathname === '/shopping-list' && method === 'GET') {
      const scopeParam = url.searchParams.get('scope');
      const filtered = shoppingItems.filter((s) => {
        if (scopeParam === 'SHARED') {
          return s.scope === 'SHARED' && s.householdId === currentUser?.householdId;
        }
        if (scopeParam === 'PRIVATE') {
          return s.scope === 'PRIVATE' && s.userId === currentUser?.id;
        }
        return (
          (s.scope === 'PRIVATE' && s.userId === currentUser?.id) ||
          (s.scope === 'SHARED' && s.householdId === currentUser?.householdId)
        );
      });
      return route.fulfill({ status: 200, json: filtered });
    }

    if (pathname === '/shopping-list' && method === 'POST') {
      const body = route.request().postDataJSON();
      const isShared = body.scope !== 'PRIVATE' && !!currentUser?.householdId;
      const newItem = {
        id: 'shop-' + Date.now(),
        ...body,
        scope: isShared ? 'SHARED' : 'PRIVATE',
        isCompleted: false,
        userId: currentUser?.id,
        householdId: isShared ? currentUser?.householdId : null,
      };
      shoppingItems.unshift(newItem);
      return route.fulfill({ status: 201, json: newItem });
    }

    if (pathname.match(/^\/shopping-list\/[a-zA-Z0-9_-]+$/) && method === 'PUT') {
      const id = pathname.split('/').pop();
      const body = route.request().postDataJSON() || {};
      shoppingItems = shoppingItems.map((s) => {
        if (s.id !== id) return s;
        const nextScope = body.scope || s.scope;
        const nextHouseholdId =
          nextScope === 'SHARED' ? currentUser?.householdId || null : null;
        return {
          ...s,
          ...body,
          scope: nextScope,
          householdId: nextHouseholdId,
        };
      });
      const updated = shoppingItems.find((s) => s.id === id);
      return route.fulfill({ status: 200, json: updated });
    }

    if (pathname.match(/^\/shopping-list\/[a-zA-Z0-9_-]+\/toggle$/) && (method === 'PUT' || method === 'PATCH')) {
      const id = pathname.split('/')[2];
      shoppingItems = shoppingItems.map((s) => (s.id === id ? { ...s, isCompleted: !s.isCompleted } : s));
      const updated = shoppingItems.find((s) => s.id === id);
      return route.fulfill({ status: 200, json: updated });
    }

    if (pathname === '/shopping-list/completed' && method === 'DELETE') {
      shoppingItems = shoppingItems.filter((s) => !s.isCompleted);
      return route.fulfill({ status: 200, json: { success: true } });
    }

    if (pathname.match(/^\/shopping-list\/[a-zA-Z0-9_-]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      shoppingItems = shoppingItems.filter((s) => s.id !== id);
      return route.fulfill({ status: 200, json: { success: true } });
    }

    // 6. Calendar routes
    if (pathname === '/calendar' && method === 'GET') {
      return route.fulfill({ status: 200, json: calendarEvents });
    }

    if (pathname === '/calendar' && method === 'POST') {
      const body = route.request().postDataJSON();
      const newEvent = {
        id: 'evt-' + Date.now(),
        ...body,
        userId: currentUser?.id,
        householdId: currentUser?.householdId,
      };
      calendarEvents.unshift(newEvent);
      return route.fulfill({ status: 201, json: newEvent });
    }

    if (pathname.match(/^\/calendar\/[a-zA-Z0-9_-]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      calendarEvents = calendarEvents.filter((c) => c.id !== id);
      return route.fulfill({ status: 200, json: { success: true } });
    }

    // 7. Household routes
    if (pathname === '/household/current' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          id: 'household-nexo-1',
          name: 'Nossa Casa',
          inviteCode: 'NEXO-2026',
          members: [defaultMockUser, defaultMockPartner],
          ...(currentUser?.household || {}),
        },
      });
    }

    // 8. Refresh Token & Logout routes (Task 1)
    if (pathname === '/auth/refresh' && method === 'POST') {
      return route.fulfill({
        status: 200,
        json: {
          accessToken: 'mock-jwt-token-refreshed',
          refreshToken: 'mock-refresh-token-rotated',
          user: currentUser || defaultMockUser,
        },
      });
    }

    if (pathname === '/auth/logout' && method === 'POST') {
      return route.fulfill({ status: 200, json: { success: true } });
    }

    // 9. Notifications routes (Task 2)
    if (pathname === '/notifications' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          unreadCount: 2,
          items: [
            {
              id: 'notif-1',
              userId: currentUser?.id || defaultMockUser.id,
              type: 'EXPENSE_SHARED_CREATED',
              category: 'FINANCES',
              title: '💸 Nova despesa compartilhada: Supermercado Mensal',
              body: 'Lucas registrou R$ 450,00.',
              deepLink: '/(tabs)/expenses',
              channelsSent: ['IN_APP', 'PUSH'],
              readAt: null,
              createdAt: new Date().toISOString(),
            },
          ],
        },
      });
    }

    if (pathname === '/notifications/preferences' && (method === 'GET' || method === 'PUT')) {
      return route.fulfill({
        status: 200,
        json: [
          { category: 'FINANCES', enableInApp: true, enablePush: true, enableWhatsApp: true },
          { category: 'CALENDAR', enableInApp: true, enablePush: true, enableWhatsApp: true },
          { category: 'SHOPPING', enableInApp: true, enablePush: true, enableWhatsApp: false },
          { category: 'WORKOUTS', enableInApp: true, enablePush: true, enableWhatsApp: false },
        ],
      });
    }

    if (pathname === '/notifications/read-all' && method === 'PATCH') {
      return route.fulfill({ status: 200, json: { success: true } });
    }

    // 10. Settlements & Analytics routes (Tasks 4, 5, 6)
    if (pathname === '/expenses/settlements/preview' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          periodStart: new Date().toISOString(),
          periodEnd: new Date().toISOString(),
          totalShared: 600,
          quotaPerMember: 300,
          expensesCount: 2,
          expenses: expenses.filter((e) => e.scope === RecordScope.SHARED),
          membersBreakdown: [
            { userId: defaultMockUser.id, name: defaultMockUser.name, paidTotal: 450, quotaShare: 300, netBalance: 150 },
            { userId: defaultMockPartner.id, name: defaultMockPartner.name, paidTotal: 150, quotaShare: 300, netBalance: -150 },
          ],
          transferInstruction: {
            fromUserId: defaultMockPartner.id,
            fromUserName: defaultMockPartner.name,
            toUserId: defaultMockUser.id,
            toUserName: defaultMockUser.name,
            amount: 150,
            isEven: false,
          },
        },
      });
    }

    if (pathname === '/expenses/settlements' && method === 'GET') {
      return route.fulfill({ status: 200, json: settlements });
    }

    if (pathname === '/expenses/settlements' && method === 'POST') {
      const newSettlement = {
        id: 'settle-' + Date.now(),
        householdId: 'household-nexo-1',
        periodStart: new Date().toISOString(),
        periodEnd: new Date().toISOString(),
        totalShared: 600,
        breakdown: [
          { userId: defaultMockUser.id, name: defaultMockUser.name, paidTotal: 450, quotaShare: 300, netBalance: 150 },
          { userId: defaultMockPartner.id, name: defaultMockPartner.name, paidTotal: 150, quotaShare: 300, netBalance: -150 },
        ],
        fromUserId: defaultMockPartner.id,
        fromUser: { id: defaultMockPartner.id, name: defaultMockPartner.name },
        toUserId: defaultMockUser.id,
        toUser: { id: defaultMockUser.id, name: defaultMockUser.name },
        transferAmount: 150,
        status: 'PENDING',
        closedByUserId: defaultMockUser.id,
        settledAt: null,
        expensesCount: 2,
        createdAt: new Date().toISOString(),
      };
      settlements.unshift(newSettlement);
      return route.fulfill({ status: 201, json: newSettlement });
    }

    if (pathname.match(/^\/expenses\/settlements\/[a-zA-Z0-9_-]+\/settle$/) && method === 'PATCH') {
      const id = pathname.split('/')[3];
      settlements = settlements.map((s) =>
        s.id === id ? { ...s, status: 'SETTLED', settledAt: new Date().toISOString() } : s,
      );
      const updated = settlements.find((s) => s.id === id);
      return route.fulfill({ status: 200, json: updated });
    }

    if (pathname.match(/^\/expenses\/settlements\/[a-zA-Z0-9_-]+$/) && method === 'DELETE') {
      const id = pathname.split('/').pop();
      settlements = settlements.filter((s) => s.id !== id);
      return route.fulfill({ status: 200, json: { success: true } });
    }

    if (pathname === '/expenses/analytics' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          periodLabel: '2026-11',
          totalExpenses: 689.9,
          previousPeriodTotal: 520,
          variationPercent: 32.6,
          byCategory: [
            { category: 'FOOD_MARKET', total: 450, count: 1, percentage: 65.2 },
            { category: 'UTILITIES', total: 150, count: 1, percentage: 21.7 },
          ],
          monthlyEvolution: [
            { month: '2026-10', total: 520, sharedTotal: 400, privateTotal: 120 },
            { month: '2026-11', total: 689.9, sharedTotal: 600, privateTotal: 89.9 },
          ],
          topOffenders: expenses.slice(0, 3),
        },
      });
    }

    // 11. Shopping List Analytics & Re-add (Task 10)
    if (pathname === '/shopping-list/analytics/top-items' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: [
          {
            normalizedName: 'cafe em grao',
            displayName: 'Café em grãos',
            category: 'Mercearia',
            purchaseCount: 4,
            completedCount: 3,
            lastAddedAt: new Date().toISOString(),
            frequencyLabel: 'Semanal',
            currentlyPending: false,
          },
        ],
      });
    }

    if (pathname === '/shopping-list/readd' && method === 'POST') {
      const body = route.request().postDataJSON();
      const newItem = {
        id: 'shop-' + Date.now(),
        name: body.name,
        quantity: '1',
        isCompleted: false,
        scope: RecordScope.SHARED,
        userId: currentUser?.id,
      };
      shoppingItems.unshift(newItem);
      return route.fulfill({ status: 201, json: newItem });
    }

    // 12. Workouts routes (Task 11)
    if (pathname === '/workouts' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          workouts,
          weeklyStats: [
            {
              userId: defaultMockUser.id,
              userName: defaultMockUser.name,
              workoutCount: workouts.filter((w) => w.userId === defaultMockUser.id).length,
              weeklyGoalTarget: 4,
              runningWorkouts: workouts.filter((w) => w.userId === defaultMockUser.id && w.modality === 'RUNNING').length,
              totalRunningKm: 6,
              strengthWorkouts: 1,
              totalStrengthSets: 14,
              totalStrengthVolumeKg: 3840,
              totalDurationMinutes: 52,
              activeDaysCount: 2,
            },
            {
              userId: defaultMockPartner.id,
              userName: defaultMockPartner.name,
              workoutCount: 1,
              weeklyGoalTarget: 4,
              runningWorkouts: 1,
              totalRunningKm: 5.5,
              strengthWorkouts: 0,
              totalStrengthSets: 0,
              totalStrengthVolumeKg: 0,
              totalDurationMinutes: 29,
              activeDaysCount: 1,
            },
          ],
          coupleTotalWorkoutsWeek: workouts.length,
          coupleTotalRunningKmWeek: 5.5,
          coupleTotalStrengthVolumeWeek: 3840,
          integrations: fitnessIntegrations,
        },
      });
    }

    if (pathname === '/workouts/integrations/strava/auth-url' && method === 'GET') {
      return route.fulfill({
        status: 200,
        json: {
          authUrl: 'https://www.strava.com/oauth/authorize?client_id=STRAVA_CLIENT_ID',
          clientId: 'STRAVA_CLIENT_ID',
          redirectUri: 'http://localhost:3000/api/v1/workouts/integrations/strava/callback',
          isConfigured: true,
        },
      });
    }

    if (pathname === '/workouts/integrations/connect' && method === 'POST') {
      const body = route.request().postDataJSON();
      const updatedIntegration = {
        id: 'int-' + body.provider,
        userId: currentUser?.id || defaultMockUser.id,
        provider: body.provider,
        athleteId: body.athleteId || body.mfitEmail || `${body.provider}_connected`,
        isActive: true,
        lastSyncedAt: new Date().toISOString(),
      };
      fitnessIntegrations = [
        ...fitnessIntegrations.filter((i) => i.provider !== body.provider),
        updatedIntegration,
      ];
      return route.fulfill({ status: 201, json: updatedIntegration });
    }

    if (pathname === '/workouts' && method === 'POST') {
      const body = route.request().postDataJSON();
      const newWorkout = {
        id: 'wk-' + Date.now(),
        userId: currentUser?.id || defaultMockUser.id,
        user: { id: currentUser?.id || defaultMockUser.id, name: currentUser?.name || defaultMockUser.name },
        provider: body.provider || 'MANUAL',
        ...body,
        startedAt: body.startedAt || new Date().toISOString(),
      };
      workouts.unshift(newWorkout);
      return route.fulfill({ status: 201, json: newWorkout });
    }

    if (pathname === '/workouts/integrations/sync' && method === 'POST') {
      const body = route.request().postDataJSON();
      const synced = {
        id: 'wk-sync-' + Date.now(),
        userId: currentUser?.id || defaultMockUser.id,
        user: { id: currentUser?.id || defaultMockUser.id, name: currentUser?.name || defaultMockUser.name },
        provider: body.provider,
        modality: body.provider === 'STRAVA' ? 'RUNNING' : 'STRENGTH',
        title:
          body.provider === 'STRAVA'
            ? 'Corrida Matinal no Parque (Strava)'
            : 'Treino B — Inferiores Completo (MFIT)',
        durationMinutes: 35,
        distanceKm: body.provider === 'STRAVA' ? 6.0 : null,
        setsCount: body.provider === 'MFIT' ? 16 : null,
        totalVolumeKg: body.provider === 'MFIT' ? 4200 : null,
        startedAt: new Date().toISOString(),
      };
      workouts.unshift(synced);
      fitnessIntegrations = [
        ...fitnessIntegrations.filter((i) => i.provider !== body.provider),
        {
          id: 'int-' + body.provider,
          userId: currentUser?.id || defaultMockUser.id,
          provider: body.provider,
          isActive: true,
          lastSyncedAt: new Date().toISOString(),
        },
      ];
      return route.fulfill({
        status: 201,
        json: {
          syncedCount: 1,
          provider: body.provider,
          workouts: [synced],
          lastSyncedAt: new Date().toISOString(),
        },
      });
    }

    if (pathname.match(/^\/workouts\/[a-zA-Z0-9_-]+\/cheer$/) && method === 'POST') {
      return route.fulfill({ status: 201, json: { success: true, message: 'Incentivo enviado!' } });
    }

    // Default fallback
    return route.fulfill({ status: 200, json: { message: 'OK' } });
  });
}
