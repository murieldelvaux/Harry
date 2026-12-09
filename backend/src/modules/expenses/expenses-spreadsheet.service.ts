import { BadRequestException, Injectable } from '@nestjs/common';
import * as ExcelJSNs from 'exceljs';

const ExcelJS = ((ExcelJSNs as any).default || ExcelJSNs) as typeof ExcelJSNs;
import {
  ColumnMappingDto,
  ExpenseCategory,
  ImportExpensesPreviewResponseDto,
  ImportPreviewRowDto,
  ImportSource,
  PaymentMethod,
  RecordScope,
  TransactionType,
} from '../../../../packages/shared/src';

export const MAX_IMPORT_FILE_BYTES = 5 * 1024 * 1024; // 5 MB
export const MAX_IMPORT_ROWS = 1000;

export interface ExportableExpenseItem {
  id: string;
  description: string;
  amount: number;
  type: TransactionType | string;
  category: ExpenseCategory | string;
  date: string | Date;
  paymentMethod?: PaymentMethod | string;
  purchaseDate?: string | Date | null;
  billingMonth?: string | null;
  cardName?: string | null;
  scope: RecordScope | string;
  paidByName?: string | null;
  authorName?: string | null;
  installmentNumber?: number | null;
  totalInstallments?: number | null;
}

export interface ExportWorkbookMeta {
  periodLabel: string;
  scopeLabel?: string;
  typeLabel?: string;
  totalIncome: number;
  totalExpense: number;
  balance: number;
  totalPrivate: number;
  totalShared: number;
}

export interface HouseholdMemberBasic {
  id: string;
  name: string;
  email?: string | null;
}

const CATEGORY_LABELS_PT: Record<ExpenseCategory, string> = {
  [ExpenseCategory.HOUSING]: 'Moradia',
  [ExpenseCategory.FOOD_MARKET]: 'Mercado',
  [ExpenseCategory.RESTAURANT]: 'Restaurante',
  [ExpenseCategory.TRANSPORTATION]: 'Transporte',
  [ExpenseCategory.HEALTH]: 'Saúde',
  [ExpenseCategory.LEISURE]: 'Lazer',
  [ExpenseCategory.UTILITIES]: 'Contas',
  [ExpenseCategory.SUBSCRIPTIONS]: 'Assinaturas',
  [ExpenseCategory.SALARY]: 'Salário',
  [ExpenseCategory.INVESTMENT]: 'Investimentos',
  [ExpenseCategory.FREELANCE]: 'Freelance',
  [ExpenseCategory.SALE]: 'Venda',
  [ExpenseCategory.OTHER]: 'Outros',
};

const CATEGORY_ALIASES: Record<string, ExpenseCategory> = {
  housing: ExpenseCategory.HOUSING,
  moradia: ExpenseCategory.HOUSING,
  aluguel: ExpenseCategory.HOUSING,
  casa: ExpenseCategory.HOUSING,
  condominio: ExpenseCategory.HOUSING,
  food_market: ExpenseCategory.FOOD_MARKET,
  food: ExpenseCategory.FOOD_MARKET,
  mercado: ExpenseCategory.FOOD_MARKET,
  supermercado: ExpenseCategory.FOOD_MARKET,
  alimentacao: ExpenseCategory.FOOD_MARKET,
  compras: ExpenseCategory.FOOD_MARKET,
  restaurant: ExpenseCategory.RESTAURANT,
  restaurante: ExpenseCategory.RESTAURANT,
  delivery: ExpenseCategory.RESTAURANT,
  ifood: ExpenseCategory.RESTAURANT,
  jantar: ExpenseCategory.RESTAURANT,
  almoco: ExpenseCategory.RESTAURANT,
  transportation: ExpenseCategory.TRANSPORTATION,
  transporte: ExpenseCategory.TRANSPORTATION,
  uber: ExpenseCategory.TRANSPORTATION,
  combustivel: ExpenseCategory.TRANSPORTATION,
  gasolina: ExpenseCategory.TRANSPORTATION,
  estacionamento: ExpenseCategory.TRANSPORTATION,
  health: ExpenseCategory.HEALTH,
  saude: ExpenseCategory.HEALTH,
  farmacia: ExpenseCategory.HEALTH,
  medico: ExpenseCategory.HEALTH,
  academia: ExpenseCategory.HEALTH,
  leisure: ExpenseCategory.LEISURE,
  lazer: ExpenseCategory.LEISURE,
  viagem: ExpenseCategory.LEISURE,
  cinema: ExpenseCategory.LEISURE,
  entretenimento: ExpenseCategory.LEISURE,
  utilities: ExpenseCategory.UTILITIES,
  contas: ExpenseCategory.UTILITIES,
  luz: ExpenseCategory.UTILITIES,
  agua: ExpenseCategory.UTILITIES,
  energia: ExpenseCategory.UTILITIES,
  internet: ExpenseCategory.UTILITIES,
  subscriptions: ExpenseCategory.SUBSCRIPTIONS,
  assinaturas: ExpenseCategory.SUBSCRIPTIONS,
  streaming: ExpenseCategory.SUBSCRIPTIONS,
  salary: ExpenseCategory.SALARY,
  salario: ExpenseCategory.SALARY,
  renda: ExpenseCategory.SALARY,
  pagamento: ExpenseCategory.SALARY,
  investment: ExpenseCategory.INVESTMENT,
  investimentos: ExpenseCategory.INVESTMENT,
  investimento: ExpenseCategory.INVESTMENT,
  rendimento: ExpenseCategory.INVESTMENT,
  freelance: ExpenseCategory.FREELANCE,
  extra: ExpenseCategory.FREELANCE,
  freela: ExpenseCategory.FREELANCE,
  sale: ExpenseCategory.SALE,
  venda: ExpenseCategory.SALE,
  vendas: ExpenseCategory.SALE,
  other: ExpenseCategory.OTHER,
  outros: ExpenseCategory.OTHER,
  geral: ExpenseCategory.OTHER,
};

const COLUMN_SYNONYMS: Record<keyof ColumnMappingDto, string[]> = {
  date: ['data', 'date', 'dia', 'dt', 'vencimento', 'competencia', 'created', 'quando'],
  description: ['descricao', 'description', 'titulo', 'title', 'item', 'estabelecimento', 'historico', 'nome', 'memo'],
  amount: ['valor', 'amount', 'quantia', 'preco', 'total', 'value', 'montante', 'rs'],
  type: ['tipo', 'type', 'natureza', 'movimento', 'entradasaida', 'lancamento'],
  category: ['categoria', 'category', 'grupo', 'tag'],
  scope: ['escopo', 'scope', 'visibilidade', 'divisao', 'compartilhamento'],
  paidBy: ['pagopor', 'pagador', 'paidby', 'responsavel', 'quem', 'autor'],
  installment: ['parcela', 'parcelas', 'installment', 'installments'],
};

export interface ParsedInstallmentInfo {
  installmentNumber: number;
  totalInstallments: number;
  remainingInstallments: number;
  padWidth: number;
  baseDescription: string;
  matchedInDescription: boolean;
}

const DESC_INSTALLMENT_REGEX = /\(\s*(\d{1,2})\s*\/\s*(\d{1,2})\s*\)/;
const CELL_INSTALLMENT_REGEX = /^(\d{1,2})\s*\/\s*(\d{1,2})$/;

export function parseInstallmentInfo(
  description: string,
  rawInstallmentCell?: unknown,
): ParsedInstallmentInfo | null {
  const desc = (description || '').trim();
  const descMatch = desc.match(DESC_INSTALLMENT_REGEX);

  if (descMatch) {
    const current = parseInt(descMatch[1], 10);
    const total = parseInt(descMatch[2], 10);
    if (total >= 2 && total <= 120 && current >= 1 && current <= total) {
      const padWidth = Math.max(descMatch[1].length, descMatch[2].length);
      const baseDescription = desc
        .replace(DESC_INSTALLMENT_REGEX, ' ')
        .replace(/\s+/g, ' ')
        .trim();
      return {
        installmentNumber: current,
        totalInstallments: total,
        remainingInstallments: total - current,
        padWidth,
        baseDescription: baseDescription || desc,
        matchedInDescription: true,
      };
    }
  }

  const cellStr = String(rawInstallmentCell ?? '').trim();
  if (cellStr) {
    const cellMatch = cellStr.match(CELL_INSTALLMENT_REGEX);
    if (cellMatch) {
      const current = parseInt(cellMatch[1], 10);
      const total = parseInt(cellMatch[2], 10);
      if (total >= 2 && total <= 120 && current >= 1 && current <= total) {
        const padWidth = Math.max(cellMatch[1].length, cellMatch[2].length);
        return {
          installmentNumber: current,
          totalInstallments: total,
          remainingInstallments: total - current,
          padWidth,
          baseDescription: desc,
          matchedInDescription: false,
        };
      }
    }
  }

  return null;
}

export function formatInstallmentDescription(
  description: string,
  targetNumber: number,
  totalInstallments: number,
  padWidth = 2,
): string {
  const numStr = String(targetNumber).padStart(padWidth, '0');
  const totalStr = String(totalInstallments).padStart(padWidth, '0');
  const marker = `(${numStr}/${totalStr})`;

  if (DESC_INSTALLMENT_REGEX.test(description)) {
    return description.replace(DESC_INSTALLMENT_REGEX, marker).slice(0, 200);
  }
  return `${description.trim()} ${marker}`.slice(0, 200);
}

@Injectable()
export class ExpensesSpreadsheetService {
  /**
   * Neutraliza Formula Injection (Excel/CSV/Sheets) prefixando strings
   * iniciadas por =, +, -, @, \t ou \r com apóstrofo simples.
   */
  sanitizeFormulaCell(value: string | number | null | undefined): string {
    if (value === null || value === undefined) return '';
    const str = String(value);
    if (!str) return '';
    const trimmedLeading = str.replace(/^ +/, '');
    if (/^[=+\-@\t\r]/.test(trimmedLeading) || /^[=+\-@\t\r]/.test(str)) {
      return `'${str}`;
    }
    return str;
  }

  normalizeText(input: string): string {
    return input
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  private normalizeHeaderToken(input: string): string {
    return input
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .toLowerCase()
      .replace(/[^a-z0-9]/g, '');
  }

  getCategoryLabelPt(category: ExpenseCategory | string): string {
    return CATEGORY_LABELS_PT[category as ExpenseCategory] || 'Outros';
  }

  formatDateBr(dateInput: string | Date): string {
    const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
    if (isNaN(d.getTime())) return '';
    const day = String(d.getUTCDate()).padStart(2, '0');
    const month = String(d.getUTCMonth() + 1).padStart(2, '0');
    const year = d.getUTCFullYear();
    return `${day}/${month}/${year}`;
  }

  buildDuplicateSignature(isoDate: string, amount: number, description: string): string {
    const day = isoDate.slice(0, 10);
    const val = Number(amount).toFixed(2);
    const inst = parseInstallmentInfo(description);
    if (inst) {
      const baseNorm = this.normalizeText(inst.baseDescription);
      return `${day}|${val}|${baseNorm}|${inst.installmentNumber}/${inst.totalInstallments}`;
    }
    const normDesc = this.normalizeText(description.replace(/\s*\(\d+\/\d+\)$/, ''));
    return `${day}|${val}|${normDesc}`;
  }

  buildExportMatrix(expenses: ExportableExpenseItem[]): Array<Array<string | number>> {
    const header = [
      'Data',
      'Descrição',
      'Valor',
      'Tipo',
      'Categoria',
      'Escopo',
      'Pago por',
      'Parcela',
      'Pagamento',
      'Data Compra',
      'Cartão',
    ];
    const rows = expenses.map((exp) => {
      const typeLabel = exp.type === TransactionType.INCOME ? 'Ganho' : 'Gasto';
      const scopeLabel = exp.scope === RecordScope.SHARED ? 'Compartilhado' : 'Privado';
      const payer = exp.paidByName || exp.authorName || '';
      const installment =
        exp.totalInstallments && exp.totalInstallments > 1
          ? `${exp.installmentNumber || 1}/${exp.totalInstallments}`
          : '';
      const isCreditCard = exp.paymentMethod === PaymentMethod.CREDIT_CARD;
      const paymentLabel = isCreditCard ? 'Cartão de Crédito' : 'À vista';
      const purchaseDateStr = exp.purchaseDate ? this.formatDateBr(exp.purchaseDate) : '';

      return [
        this.formatDateBr(exp.date),
        this.sanitizeFormulaCell(exp.description),
        Number(Number(exp.amount).toFixed(2)),
        typeLabel,
        this.getCategoryLabelPt(exp.category),
        scopeLabel,
        this.sanitizeFormulaCell(payer),
        installment,
        paymentLabel,
        purchaseDateStr,
        this.sanitizeFormulaCell(exp.cardName || ''),
      ];
    });
    return [header, ...rows];
  }

  buildSummaryMatrix(meta: ExportWorkbookMeta, count: number): Array<Array<string | number>> {
    return [
      ['Resumo Financeiro — Nexo / Harry', ''],
      ['Período', this.sanitizeFormulaCell(meta.periodLabel)],
      ['Filtro de Escopo', this.sanitizeFormulaCell(meta.scopeLabel || 'Todos (sem privados do parceiro)')],
      ['Filtro de Tipo', this.sanitizeFormulaCell(meta.typeLabel || 'Todos')],
      ['Quantidade de Lançamentos', count],
      ['Total de Ganhos (R$)', Number(meta.totalIncome.toFixed(2))],
      ['Total de Gastos (R$)', Number(meta.totalExpense.toFixed(2))],
      ['Saldo do Recorte (R$)', Number(meta.balance.toFixed(2))],
      ['Total Privado (R$)', Number(meta.totalPrivate.toFixed(2))],
      ['Total Compartilhado (R$)', Number(meta.totalShared.toFixed(2))],
    ];
  }

  async generateExportXlsxBuffer(
    expenses: ExportableExpenseItem[],
    meta: ExportWorkbookMeta,
  ): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Nexo / Harry';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Lançamentos', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    sheet.columns = [
      { header: 'Data', key: 'date', width: 14 },
      { header: 'Descrição', key: 'description', width: 38 },
      { header: 'Valor', key: 'amount', width: 16 },
      { header: 'Tipo', key: 'type', width: 12 },
      { header: 'Categoria', key: 'category', width: 20 },
      { header: 'Escopo', key: 'scope', width: 16 },
      { header: 'Pago por', key: 'paidBy', width: 20 },
      { header: 'Parcela', key: 'installment', width: 12 },
      { header: 'Pagamento', key: 'paymentMethod', width: 18 },
      { header: 'Data Compra', key: 'purchaseDate', width: 14 },
      { header: 'Cartão', key: 'cardName', width: 18 },
    ];

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF4F46E5' },
    };
    headerRow.alignment = { vertical: 'middle', horizontal: 'left' };

    for (const exp of expenses) {
      const isCreditCard = exp.paymentMethod === PaymentMethod.CREDIT_CARD;
      const row = sheet.addRow({
        date: this.formatDateBr(exp.date),
        description: this.sanitizeFormulaCell(exp.description),
        amount: Number(Number(exp.amount).toFixed(2)),
        type: exp.type === TransactionType.INCOME ? 'Ganho' : 'Gasto',
        category: this.getCategoryLabelPt(exp.category),
        scope: exp.scope === RecordScope.SHARED ? 'Compartilhado' : 'Privado',
        paidBy: this.sanitizeFormulaCell(exp.paidByName || exp.authorName || ''),
        installment:
          exp.totalInstallments && exp.totalInstallments > 1
            ? `${exp.installmentNumber || 1}/${exp.totalInstallments}`
            : '',
        paymentMethod: isCreditCard ? 'Cartão de Crédito' : 'À vista',
        purchaseDate: exp.purchaseDate ? this.formatDateBr(exp.purchaseDate) : '',
        cardName: this.sanitizeFormulaCell(exp.cardName || ''),
      });
      row.getCell('amount').numFmt = '#,##0.00';
    }

    sheet.autoFilter = 'A1:K1';

    const summarySheet = workbook.addWorksheet('Resumo');
    summarySheet.columns = [
      { header: 'Indicador', key: 'label', width: 32 },
      { header: 'Valor', key: 'value', width: 32 },
    ];
    const summaryHeader = summarySheet.getRow(1);
    summaryHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    summaryHeader.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F172A' },
    };

    const summaryRows = this.buildSummaryMatrix(meta, expenses.length).slice(1);
    for (const [label, value] of summaryRows) {
      const row = summarySheet.addRow({ label, value });
      if (typeof value === 'number' && String(label).includes('R$')) {
        row.getCell('value').numFmt = '#,##0.00';
      }
    }

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  }

  generateExportCsvBuffer(expenses: ExportableExpenseItem[]): Buffer {
    const matrix = this.buildExportMatrix(expenses);
    const lines = matrix.map((row, rowIdx) =>
      row
        .map((cell, colIdx) => {
          if (rowIdx > 0 && colIdx === 2 && typeof cell === 'number') {
            return cell.toFixed(2).replace('.', ',');
          }
          const raw = String(cell ?? '');
          const escaped = raw.replace(/"/g, '""');
          return /[;"\n\r]/.test(escaped) ? `"${escaped}"` : escaped;
        })
        .join(';'),
    );

    const content = '\uFEFF' + lines.join('\r\n');
    return Buffer.from(content, 'utf8');
  }

  async generateTemplateXlsxBuffer(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    workbook.creator = 'Nexo / Harry';
    workbook.created = new Date();

    const sheet = workbook.addWorksheet('Lançamentos', {
      views: [{ state: 'frozen', ySplit: 1 }],
    });

    sheet.columns = [
      { header: 'Data', key: 'date', width: 14 },
      { header: 'Descrição', key: 'description', width: 34 },
      { header: 'Valor', key: 'amount', width: 14 },
      { header: 'Tipo', key: 'type', width: 12 },
      { header: 'Categoria', key: 'category', width: 18 },
      { header: 'Escopo', key: 'scope', width: 16 },
      { header: 'Pago por', key: 'paidBy', width: 20 },
    ];

    const headerRow = sheet.getRow(1);
    headerRow.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    headerRow.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF4F46E5' },
    };

    const todayStr = this.formatDateBr(new Date());
    const samples = [
      {
        date: todayStr,
        description: 'Supermercado Semanal',
        amount: 320.5,
        type: 'Gasto',
        category: 'Mercado',
        scope: 'Compartilhado',
        paidBy: '',
      },
      {
        date: todayStr,
        description: 'Academia / Plano Mensal',
        amount: 129.9,
        type: 'Gasto',
        category: 'Saúde',
        scope: 'Privado',
        paidBy: '',
      },
      {
        date: todayStr,
        description: 'Salário Mensal',
        amount: 5500.0,
        type: 'Ganho',
        category: 'Salário',
        scope: 'Privado',
        paidBy: '',
      },
    ];

    for (const s of samples) {
      const row = sheet.addRow(s);
      row.getCell('amount').numFmt = '#,##0.00';
    }

    const instructions = workbook.addWorksheet('Instruções');
    instructions.columns = [
      { header: 'Campo', key: 'field', width: 22 },
      { header: 'Obrigatório', key: 'required', width: 14 },
      { header: 'Valores Aceitos / Formato', key: 'details', width: 72 },
    ];
    const instHeader = instructions.getRow(1);
    instHeader.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    instHeader.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF0F172A' },
    };

    instructions.addRows([
      { field: 'Data', required: 'Sim', details: 'DD/MM/AAAA (ex: 09/12/2026) ou YYYY-MM-DD' },
      { field: 'Descrição', required: 'Sim', details: 'Texto curto até 200 caracteres (ex: Mercado, Uber, Salário)' },
      { field: 'Valor', required: 'Sim', details: 'Número positivo (ex: 150,50 ou 150.50). Se negativo sem coluna Tipo, vira Gasto.' },
      { field: 'Tipo', required: 'Opcional', details: 'Gasto (padrão) ou Ganho' },
      {
        field: 'Categoria',
        required: 'Opcional',
        details: 'Moradia, Mercado, Restaurante, Transporte, Saúde, Lazer, Contas, Assinaturas, Salário, Investimentos, Freelance, Venda, Outros',
      },
      { field: 'Escopo', required: 'Opcional', details: 'Compartilhado ou Privado (padrão conforme seleção no modal)' },
      { field: 'Pago por', required: 'Opcional', details: 'Nome ou email do membro da casa (deixe em branco para usar sua conta)' },
    ]);

    const arrayBuffer = await workbook.xlsx.writeBuffer();
    return Buffer.from(arrayBuffer);
  }

  async parseFileToPreview(params: {
    buffer: Buffer;
    fileName: string;
    mimeType?: string;
    sheetName?: string;
    defaultScope?: RecordScope;
    columnMapping?: ColumnMappingDto;
    householdMembers?: HouseholdMemberBasic[];
    currentUserId: string;
    hasHousehold: boolean;
    duplicateIndex?: Map<string, string>;
  }): Promise<ImportExpensesPreviewResponseDto> {
    if (!params.buffer || params.buffer.length === 0) {
      throw new BadRequestException('O arquivo enviado está vazio.');
    }
    if (params.buffer.length > MAX_IMPORT_FILE_BYTES) {
      throw new BadRequestException('O arquivo excede o limite máximo de 5 MB.');
    }

    const lowerName = (params.fileName || '').toLowerCase();
    const mime = (params.mimeType || '').toLowerCase();
    const isCsv =
      lowerName.endsWith('.csv') ||
      mime.includes('csv') ||
      mime === 'text/plain';
    const isXlsx =
      lowerName.endsWith('.xlsx') ||
      mime.includes('spreadsheetml') ||
      mime.includes('officedocument.spreadsheetml');

    if (!isCsv && !isXlsx) {
      throw new BadRequestException('Formato não suportado. Envie uma planilha .xlsx ou .csv.');
    }

    if (isCsv) {
      const matrix = this.parseCsvBuffer(params.buffer);
      return this.buildPreviewFromMatrix({
        matrix,
        source: 'csv_import',
        fileName: params.fileName,
        selectedSheet: 'CSV',
        availableSheets: ['CSV'],
        defaultScope: params.defaultScope,
        columnMapping: params.columnMapping,
        householdMembers: params.householdMembers,
        currentUserId: params.currentUserId,
        hasHousehold: params.hasHousehold,
        duplicateIndex: params.duplicateIndex,
      });
    }

    // Valida magic bytes ZIP/XLSX ("PK")
    if (params.buffer.length < 4 || params.buffer[0] !== 0x50 || params.buffer[1] !== 0x4b) {
      throw new BadRequestException('Arquivo .xlsx inválido ou corrompido.');
    }

    const workbook = new ExcelJS.Workbook();
    try {
      await workbook.xlsx.load(params.buffer as any);
    } catch {
      throw new BadRequestException('Não foi possível ler a planilha .xlsx. Verifique se o arquivo não está corrompido ou protegido por senha.');
    }

    const availableSheets = workbook.worksheets.map((ws) => ws.name).filter(Boolean);
    if (availableSheets.length === 0) {
      throw new BadRequestException('A planilha não possui nenhuma aba legível.');
    }

    const selectedSheet =
      params.sheetName && availableSheets.includes(params.sheetName)
        ? params.sheetName
        : availableSheets[0];

    const worksheet = workbook.getWorksheet(selectedSheet);
    if (!worksheet) {
      throw new BadRequestException(`Aba "${selectedSheet}" não encontrada.`);
    }

    const matrix: unknown[][] = [];
    worksheet.eachRow({ includeEmpty: false }, (row) => {
      if (matrix.length > MAX_IMPORT_ROWS + 5) return;
      const values = Array.isArray(row.values) ? row.values.slice(1) : [];
      const resolved = values.map((cell) => this.extractCellPrimitive(cell));
      if (resolved.some((v) => v !== null && v !== undefined && String(v).trim() !== '')) {
        matrix.push(resolved);
      }
    });

    return this.buildPreviewFromMatrix({
      matrix,
      source: 'excel_import',
      fileName: params.fileName,
      selectedSheet,
      availableSheets,
      defaultScope: params.defaultScope,
      columnMapping: params.columnMapping,
      householdMembers: params.householdMembers,
      currentUserId: params.currentUserId,
      hasHousehold: params.hasHousehold,
      duplicateIndex: params.duplicateIndex,
    });
  }

  private extractCellPrimitive(cell: unknown): unknown {
    if (cell === null || cell === undefined) return '';
    if (cell instanceof Date) return cell;
    if (typeof cell === 'object') {
      const obj = cell as Record<string, any>;
      if (obj.result !== undefined) return obj.result;
      if (typeof obj.text === 'string') return obj.text;
      if (Array.isArray(obj.richText)) {
        return obj.richText.map((part: any) => part?.text || '').join('');
      }
      if (obj.hyperlink && obj.text) return obj.text;
    }
    return cell;
  }

  parseCsvBuffer(buffer: Buffer): string[][] {
    let text = buffer.toString('utf8');
    if (text.charCodeAt(0) === 0xfeff) {
      text = text.slice(1);
    }

    const firstLine = text.split(/\r?\n/)[0] || '';
    const semiCount = (firstLine.match(/;/g) || []).length;
    const commaCount = (firstLine.match(/,/g) || []).length;
    const delimiter = semiCount >= commaCount ? ';' : ',';

    const rows: string[][] = [];
    let currentRow: string[] = [];
    let currentField = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      const next = text[i + 1];

      if (inQuotes) {
        if (ch === '"' && next === '"') {
          currentField += '"';
          i++;
        } else if (ch === '"') {
          inQuotes = false;
        } else {
          currentField += ch;
        }
        continue;
      }

      if (ch === '"') {
        inQuotes = true;
      } else if (ch === delimiter) {
        currentRow.push(currentField.trim());
        currentField = '';
      } else if (ch === '\r' && next === '\n') {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c !== '')) rows.push(currentRow);
        currentRow = [];
        currentField = '';
        i++;
      } else if (ch === '\n' || ch === '\r') {
        currentRow.push(currentField.trim());
        if (currentRow.some((c) => c !== '')) rows.push(currentRow);
        currentRow = [];
        currentField = '';
      } else {
        currentField += ch;
      }
    }

    if (currentField !== '' || currentRow.length > 0) {
      currentRow.push(currentField.trim());
      if (currentRow.some((c) => c !== '')) rows.push(currentRow);
    }

    return rows;
  }

  buildPreviewFromMatrix(params: {
    matrix: unknown[][];
    source: ImportSource;
    fileName?: string;
    spreadsheetId?: string;
    spreadsheetTitle?: string;
    selectedSheet: string;
    availableSheets: string[];
    defaultScope?: RecordScope;
    columnMapping?: ColumnMappingDto;
    householdMembers?: HouseholdMemberBasic[];
    currentUserId: string;
    hasHousehold: boolean;
    duplicateIndex?: Map<string, string>;
  }): ImportExpensesPreviewResponseDto {
    const cleanRows = (params.matrix || []).filter((r) =>
      Array.isArray(r) && r.some((cell) => cell !== null && cell !== undefined && String(cell).trim() !== ''),
    );

    if (cleanRows.length < 2) {
      throw new BadRequestException('A planilha deve conter uma linha de cabeçalho e ao menos uma linha de dados.');
    }

    const dataRowsCount = cleanRows.length - 1;
    if (dataRowsCount > MAX_IMPORT_ROWS) {
      throw new BadRequestException(
        `A planilha possui ${dataRowsCount} linhas. O limite máximo por importação é de ${MAX_IMPORT_ROWS} linhas.`,
      );
    }

    const rawHeaders = cleanRows[0].map((h, idx) => {
      const s = String(h ?? '').trim();
      return s || `Coluna ${idx + 1}`;
    });

    const autoMapping = this.detectColumnMapping(rawHeaders);
    const detectedMapping: ColumnMappingDto = {
      ...autoMapping,
      ...(params.columnMapping || {}),
    };

    const headerIndexMap = new Map<string, number>();
    rawHeaders.forEach((h, idx) => {
      if (!headerIndexMap.has(h)) headerIndexMap.set(h, idx);
    });

    const getCell = (row: unknown[], colName?: string): unknown => {
      if (!colName) return undefined;
      const idx = headerIndexMap.get(colName);
      if (idx === undefined) return undefined;
      return row[idx];
    };

    const effectiveDefaultScope =
      params.hasHousehold && params.defaultScope === RecordScope.SHARED
        ? RecordScope.SHARED
        : params.hasHousehold && !params.defaultScope
          ? RecordScope.SHARED
          : RecordScope.PRIVATE;

    const rows: ImportPreviewRowDto[] = [];
    let validCount = 0;
    let warningCount = 0;
    let errorCount = 0;
    let duplicateCount = 0;
    let totalExpenseAmount = 0;
    let totalIncomeAmount = 0;
    let projectedPastCount = 0;
    let projectedFutureCount = 0;

    for (let i = 1; i < cleanRows.length; i++) {
      const rawRow = cleanRows[i];
      const rowNumber = i + 1;
      const errors: string[] = [];
      const warnings: string[] = [];

      const rawDate = getCell(rawRow, detectedMapping.date);
      const rawDesc = getCell(rawRow, detectedMapping.description);
      const rawAmount = getCell(rawRow, detectedMapping.amount);
      const rawType = getCell(rawRow, detectedMapping.type);
      const rawCategory = getCell(rawRow, detectedMapping.category);
      const rawScope = getCell(rawRow, detectedMapping.scope);
      const rawPaidBy = getCell(rawRow, detectedMapping.paidBy);
      const rawInstallment = getCell(rawRow, detectedMapping.installment);

      const parsedDate = this.parseDateValue(rawDate);
      if (!parsedDate) {
        errors.push('Data inválida ou ausente');
      }

      const description = this.stripLeadingImportQuote(String(rawDesc ?? '').trim()).slice(0, 200);
      if (!description) {
        errors.push('Descrição ausente');
      }

      const parsedAmount = this.parseAmountValue(rawAmount);
      if (parsedAmount === null || parsedAmount === 0) {
        errors.push('Valor inválido ou zerado');
      }

      const absAmount = parsedAmount !== null ? Number(Math.abs(parsedAmount).toFixed(2)) : null;

      const parsedType = this.parseTransactionType(rawType, parsedAmount);
      const category = this.parseCategory(rawCategory, parsedType);
      const scope = this.parseScope(rawScope, effectiveDefaultScope, params.hasHousehold, warnings);

      const installmentInfo =
        parsedType === TransactionType.EXPENSE
          ? parseInstallmentInfo(description, rawInstallment)
          : null;

      const { paidByUserId, paidByName } = this.resolvePaidBy(
        rawPaidBy,
        params.householdMembers || [],
        params.currentUserId,
        scope,
        warnings,
      );

      let isDuplicate = false;
      let duplicateOfExpenseId: string | null = null;
      if (parsedDate && absAmount !== null && description && params.duplicateIndex) {
        const sig = this.buildDuplicateSignature(parsedDate, absAmount, description);
        const existingId = params.duplicateIndex.get(sig);
        if (existingId) {
          isDuplicate = true;
          duplicateOfExpenseId = existingId;
          warnings.push('Possível duplicata de lançamento já existente');
        }
      }

      let status: 'VALID' | 'WARNING' | 'ERROR' = 'VALID';
      if (errors.length > 0) {
        status = 'ERROR';
        errorCount++;
      } else if (warnings.length > 0 || isDuplicate) {
        status = 'WARNING';
        warningCount++;
      } else {
        validCount++;
      }

      if (isDuplicate) duplicateCount++;
      if (errors.length === 0 && absAmount !== null) {
        if (parsedType === TransactionType.INCOME) totalIncomeAmount += absAmount;
        else totalExpenseAmount += absAmount;
      }

      const projectedPastInstallments =
        errors.length === 0 && !isDuplicate && installmentInfo
          ? installmentInfo.installmentNumber - 1
          : 0;
      const projectedFutureInstallments =
        errors.length === 0 && !isDuplicate && installmentInfo
          ? installmentInfo.remainingInstallments
          : 0;
      projectedPastCount += projectedPastInstallments;
      projectedFutureCount += projectedFutureInstallments;

      rows.push({
        rowNumber,
        date: parsedDate,
        description,
        amount: absAmount,
        type: parsedType,
        category,
        scope,
        paidByUserId,
        paidByName,
        installmentNumber: installmentInfo?.installmentNumber ?? null,
        totalInstallments: installmentInfo?.totalInstallments ?? null,
        projectedPastInstallments,
        projectedFutureInstallments,
        status,
        errors,
        warnings,
        isDuplicate,
        duplicateOfExpenseId,
      });
    }

    return {
      source: params.source,
      fileName: params.fileName,
      spreadsheetId: params.spreadsheetId,
      spreadsheetTitle: params.spreadsheetTitle,
      selectedSheet: params.selectedSheet,
      availableSheets: params.availableSheets,
      availableColumns: rawHeaders,
      detectedMapping,
      rows,
      summary: {
        totalRows: rows.length,
        validCount,
        warningCount,
        errorCount,
        duplicateCount,
        totalExpenseAmount: Number(totalExpenseAmount.toFixed(2)),
        totalIncomeAmount: Number(totalIncomeAmount.toFixed(2)),
        projectedInstallmentsCount: projectedFutureCount,
        projectedPastCount,
        projectedFutureCount,
      },
    };
  }

  detectColumnMapping(headers: string[]): ColumnMappingDto {
    const mapping: ColumnMappingDto = {};
    const usedIndices = new Set<number>();

    const fields = Object.keys(COLUMN_SYNONYMS) as Array<keyof ColumnMappingDto>;
    for (const field of fields) {
      const synonyms = COLUMN_SYNONYMS[field];
      // 1a passada: match exato
      let matchedIdx = headers.findIndex(
        (h, idx) => !usedIndices.has(idx) && synonyms.includes(this.normalizeHeaderToken(h)),
      );
      // 2a passada: match por substring
      if (matchedIdx === -1) {
        matchedIdx = headers.findIndex((h, idx) => {
          if (usedIndices.has(idx)) return false;
          const token = this.normalizeHeaderToken(h);
          return synonyms.some((syn) => token.includes(syn));
        });
      }
      if (matchedIdx !== -1) {
        mapping[field] = headers[matchedIdx];
        usedIndices.add(matchedIdx);
      }
    }

    return mapping;
  }

  private stripLeadingImportQuote(val: string): string {
    if (val.startsWith("'") && val.length > 1 && /^[=+\-@\t\r]/.test(val.slice(1))) {
      return val.slice(1);
    }
    return val;
  }

  parseDateValue(raw: unknown): string | null {
    if (raw === null || raw === undefined || raw === '') return null;

    if (raw instanceof Date && !isNaN(raw.getTime())) {
      const y = raw.getUTCFullYear();
      const m = String(raw.getUTCMonth() + 1).padStart(2, '0');
      const d = String(raw.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}T12:00:00.000Z`;
    }

    if (typeof raw === 'number' && Number.isFinite(raw) && raw > 1000 && raw < 100000) {
      // Serial de data do Excel (época 1899-12-30)
      const utcMs = Math.round((raw - 25569) * 86400 * 1000);
      const dt = new Date(utcMs);
      if (!isNaN(dt.getTime())) {
        const y = dt.getUTCFullYear();
        const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
        const d = String(dt.getUTCDate()).padStart(2, '0');
        return `${y}-${m}-${d}T12:00:00.000Z`;
      }
    }

    const str = String(raw).trim();
    if (!str) return null;

    // DD/MM/YYYY ou DD-MM-YYYY
    const brMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
    if (brMatch) {
      const day = Number(brMatch[1]);
      const month = Number(brMatch[2]);
      const year = Number(brMatch[3]);
      if (this.isValidCalendarDate(year, month, day)) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T12:00:00.000Z`;
      }
      return null;
    }

    // YYYY-MM-DD ou ISO timestamp
    const isoMatch = str.match(/^(\d{4})-(\d{2})-(\d{2})(?:T.*)?$/);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      const day = Number(isoMatch[3]);
      if (this.isValidCalendarDate(year, month, day)) {
        return `${year}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}T12:00:00.000Z`;
      }
      return null;
    }

    return null;
  }

  private isValidCalendarDate(year: number, month: number, day: number): boolean {
    if (year < 1900 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) return false;
    const d = new Date(Date.UTC(year, month - 1, day));
    return d.getUTCFullYear() === year && d.getUTCMonth() === month - 1 && d.getUTCDate() === day;
  }

  parseAmountValue(raw: unknown): number | null {
    if (raw === null || raw === undefined || raw === '') return null;
    if (typeof raw === 'number') {
      return Number.isFinite(raw) ? raw : null;
    }

    let str = String(raw).trim();
    if (!str) return null;

    const isNegativeParen = /^\(.*\)$/.test(str);
    str = str.replace(/[R$\s()]/gi, '');
    if (isNegativeParen && !str.startsWith('-')) {
      str = '-' + str;
    }

    const hasComma = str.includes(',');
    const hasDot = str.includes('.');

    if (hasComma && hasDot) {
      if (str.lastIndexOf(',') > str.lastIndexOf('.')) {
        // Padrão BR: 1.234,56
        str = str.replace(/\./g, '').replace(',', '.');
      } else {
        // Padrão US: 1,234.56
        str = str.replace(/,/g, '');
      }
    } else if (hasComma) {
      // 123,45
      str = str.replace(',', '.');
    }

    const parsed = Number(str);
    return Number.isFinite(parsed) ? parsed : null;
  }

  parseTransactionType(raw: unknown, parsedAmount: number | null): TransactionType {
    const norm = this.normalizeText(String(raw ?? ''));
    if (
      norm === 'ganho' ||
      norm === 'ganhos' ||
      norm === 'receita' ||
      norm === 'entrada' ||
      norm === 'income' ||
      norm === 'credito'
    ) {
      return TransactionType.INCOME;
    }
    if (
      norm === 'gasto' ||
      norm === 'gastos' ||
      norm === 'despesa' ||
      norm === 'saida' ||
      norm === 'expense' ||
      norm === 'debito'
    ) {
      return TransactionType.EXPENSE;
    }
    if (parsedAmount !== null && parsedAmount < 0) {
      return TransactionType.EXPENSE;
    }
    return TransactionType.EXPENSE;
  }

  parseCategory(raw: unknown, type: TransactionType): ExpenseCategory {
    const str = String(raw ?? '').trim();
    if (!str) {
      return type === TransactionType.INCOME ? ExpenseCategory.SALARY : ExpenseCategory.OTHER;
    }

    const upper = str.toUpperCase();
    if (Object.values(ExpenseCategory).includes(upper as ExpenseCategory)) {
      return upper as ExpenseCategory;
    }

    const tokens = this.normalizeText(str).split(' ').filter(Boolean);
    for (const token of tokens) {
      if (CATEGORY_ALIASES[token]) {
        return CATEGORY_ALIASES[token];
      }
    }
    const fullToken = tokens.join('_');
    if (CATEGORY_ALIASES[fullToken]) {
      return CATEGORY_ALIASES[fullToken];
    }

    return ExpenseCategory.OTHER;
  }

  private parseScope(
    raw: unknown,
    defaultScope: RecordScope,
    hasHousehold: boolean,
    warnings: string[],
  ): RecordScope {
    const norm = this.normalizeText(String(raw ?? ''));
    if (!norm) return defaultScope;

    if (
      norm.includes('compartilhado') ||
      norm.includes('compartilhada') ||
      norm.includes('casal') ||
      norm.includes('casa') ||
      norm === 'shared'
    ) {
      if (!hasHousehold) {
        warnings.push('Sem espaço compartilhado ativo — ajustado para Privado');
        return RecordScope.PRIVATE;
      }
      return RecordScope.SHARED;
    }

    if (
      norm.includes('privado') ||
      norm.includes('privada') ||
      norm.includes('individual') ||
      norm.includes('pessoal') ||
      norm === 'private'
    ) {
      return RecordScope.PRIVATE;
    }

    return defaultScope;
  }

  private resolvePaidBy(
    raw: unknown,
    members: HouseholdMemberBasic[],
    currentUserId: string,
    scope: RecordScope,
    warnings: string[],
  ): { paidByUserId: string; paidByName: string | null } {
    const currentMember = members.find((m) => m.id === currentUserId);
    const defaultName = currentMember?.name || null;

    const str = String(raw ?? '').trim();
    if (!str || scope === RecordScope.PRIVATE) {
      return { paidByUserId: currentUserId, paidByName: defaultName };
    }

    const norm = this.normalizeText(str);
    const matched = members.find(
      (m) =>
        this.normalizeText(m.name) === norm ||
        (m.email && m.email.toLowerCase() === str.toLowerCase()) ||
        this.normalizeText(m.name).startsWith(norm),
    );

    if (matched) {
      return { paidByUserId: matched.id, paidByName: matched.name };
    }

    warnings.push(`Pagador "${str}" não encontrado no lar — atribuído a você`);
    return { paidByUserId: currentUserId, paidByName: defaultName };
  }
}
