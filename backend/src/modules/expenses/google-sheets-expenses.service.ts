import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import axios from 'axios';
import { AuthService } from '../auth/auth.service';
import {
  ExportableExpenseItem,
  ExpensesSpreadsheetService,
  ExportWorkbookMeta,
} from './expenses-spreadsheet.service';
import { ExportGoogleSheetsResponseDto } from '../../../../packages/shared/src';

const GOOGLE_SHEETS_API_BASE = 'https://sheets.googleapis.com/v4/spreadsheets';
const GOOGLE_SHEETS_TIMEOUT_MS = 15000;
const SPREADSHEET_ID_REGEX = /^[a-zA-Z0-9_-]{15,120}$/;

@Injectable()
export class GoogleSheetsExpensesService {
  private readonly logger = new Logger(GoogleSheetsExpensesService.name);

  constructor(
    private readonly authService: AuthService,
    private readonly spreadsheetService: ExpensesSpreadsheetService,
  ) {}

  /**
   * Extrai e valida estritamente o ID da planilha do Google Sheets.
   * Protege contra SSRF aceitando apenas host oficial docs.google.com/spreadsheets/d/<ID>
   * ou IDs alfanuméricos válidos.
   */
  extractSpreadsheetId(input: string): string {
    const trimmed = (input || '').trim();
    if (!trimmed) {
      throw new BadRequestException('Informe a URL ou o ID da planilha do Google Planilhas.');
    }

    if (/^https?:\/\//i.test(trimmed)) {
      let parsed: URL;
      try {
        parsed = new URL(trimmed);
      } catch {
        throw new BadRequestException('URL do Google Planilhas inválida.');
      }

      if (parsed.protocol !== 'https:' || parsed.hostname !== 'docs.google.com') {
        throw new BadRequestException(
          'URL não permitida. Informe um link oficial de https://docs.google.com/spreadsheets/d/...',
        );
      }

      const match = parsed.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]{15,120})(?:\/|$)/);
      if (!match || !SPREADSHEET_ID_REGEX.test(match[1])) {
        throw new BadRequestException('Não foi possível localizar um ID de planilha válido na URL informada.');
      }

      return match[1];
    }

    if (trimmed.includes('..') || trimmed.includes('/') || trimmed.includes('\\') || trimmed.includes('?') || trimmed.includes('#')) {
      throw new BadRequestException('ID da planilha do Google inválido.');
    }

    if (!SPREADSHEET_ID_REGEX.test(trimmed)) {
      throw new BadRequestException(
        'ID da planilha inválido. Cole o link completo de docs.google.com/spreadsheets/d/... ou o ID válido.',
      );
    }

    return trimmed;
  }

  private async requireGoogleToken(userId: string): Promise<string> {
    const token = await this.authService.getValidGoogleAccessToken(userId);
    if (!token) {
      throw new BadRequestException({
        code: 'GOOGLE_NOT_CONNECTED',
        message: 'Conecte sua conta Google para exportar ou importar pelo Google Planilhas.',
      });
    }
    return token;
  }

  async exportToGoogleSheets(params: {
    userId: string;
    title?: string;
    expenses: ExportableExpenseItem[];
    meta: ExportWorkbookMeta;
  }): Promise<ExportGoogleSheetsResponseDto> {
    const token = await this.requireGoogleToken(params.userId);
    const title = (params.title || `Nexo Finanças — ${params.meta.periodLabel}`).trim().slice(0, 120);

    if (token.startsWith('dev_token_')) {
      const devId = `dev-sheet-${Date.now()}`;
      return {
        spreadsheetId: devId,
        spreadsheetUrl: `https://docs.google.com/spreadsheets/d/${devId}/edit`,
        title,
        exportedCount: params.expenses.length,
      };
    }

    try {
      const createRes = await axios.post(
        GOOGLE_SHEETS_API_BASE,
        {
          properties: { title },
          sheets: [
            { properties: { title: 'Lançamentos', gridProperties: { frozenRowCount: 1 } } },
            { properties: { title: 'Resumo', gridProperties: { frozenRowCount: 1 } } },
          ],
        },
        {
          headers: { Authorization: `Bearer ${token}` },
          timeout: GOOGLE_SHEETS_TIMEOUT_MS,
        },
      );

      const spreadsheetId = String(createRes.data?.spreadsheetId || '');
      const spreadsheetUrl =
        String(createRes.data?.spreadsheetUrl || '') ||
        `https://docs.google.com/spreadsheets/d/${spreadsheetId}/edit`;

      if (!spreadsheetId) {
        throw new BadRequestException('Google Planilhas não retornou o identificador da planilha criada.');
      }

      const lancamentosValues = this.spreadsheetService.buildExportMatrix(params.expenses);
      const resumoValues = this.spreadsheetService.buildSummaryMatrix(params.meta, params.expenses.length);

      await axios.post(
        `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values:batchUpdate`,
        {
          valueInputOption: 'RAW',
          data: [
            {
              range: "'Lançamentos'!A1",
              majorDimension: 'ROWS',
              values: lancamentosValues,
            },
            {
              range: "'Resumo'!A1",
              majorDimension: 'ROWS',
              values: resumoValues,
            },
          ],
        },
        {
          headers: { Authorization: `Bearer ${token}` },
          timeout: GOOGLE_SHEETS_TIMEOUT_MS,
        },
      );

      return {
        spreadsheetId,
        spreadsheetUrl,
        title,
        exportedCount: params.expenses.length,
      };
    } catch (err: any) {
      this.handleGoogleApiError(err, 'exportar para o Google Planilhas');
    }
  }

  async fetchSpreadsheetForPreview(params: {
    userId: string;
    spreadsheetUrlOrId: string;
    sheetName?: string;
  }): Promise<{
    spreadsheetId: string;
    spreadsheetTitle: string;
    selectedSheet: string;
    availableSheets: string[];
    values: unknown[][];
  }> {
    const spreadsheetId = this.extractSpreadsheetId(params.spreadsheetUrlOrId);
    const token = await this.requireGoogleToken(params.userId);

    if (token.startsWith('dev_token_')) {
      return {
        spreadsheetId,
        spreadsheetTitle: 'Planilha Google (Modo Dev)',
        selectedSheet: params.sheetName || 'Lançamentos',
        availableSheets: ['Lançamentos'],
        values: [
          ['Data', 'Descrição', 'Valor', 'Tipo', 'Categoria', 'Escopo'],
          [this.spreadsheetService.formatDateBr(new Date()), 'Mercado Exemplo (Google)', '185,40', 'Gasto', 'Mercado', 'Compartilhado'],
        ],
      };
    }

    try {
      const metaRes = await axios.get(
        `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}`,
        {
          params: {
            fields: 'properties.title,sheets.properties.title',
          },
          headers: { Authorization: `Bearer ${token}` },
          timeout: GOOGLE_SHEETS_TIMEOUT_MS,
        },
      );

      const spreadsheetTitle = String(metaRes.data?.properties?.title || 'Google Planilha');
      const availableSheets: string[] = Array.isArray(metaRes.data?.sheets)
        ? metaRes.data.sheets
            .map((s: any) => s?.properties?.title)
            .filter((name: unknown): name is string => typeof name === 'string' && name.length > 0)
        : [];

      if (availableSheets.length === 0) {
        throw new BadRequestException('A planilha do Google não possui abas visíveis.');
      }

      const selectedSheet =
        params.sheetName && availableSheets.includes(params.sheetName)
          ? params.sheetName
          : availableSheets[0];

      const escapedSheet = `'${selectedSheet.replace(/'/g, "''")}'!A1:Z1005`;
      const valuesRes = await axios.get(
        `${GOOGLE_SHEETS_API_BASE}/${encodeURIComponent(spreadsheetId)}/values/${encodeURIComponent(escapedSheet)}`,
        {
          params: {
            valueRenderOption: 'UNFORMATTED_VALUE',
            dateTimeRenderOption: 'FORMATTED_STRING',
          },
          headers: { Authorization: `Bearer ${token}` },
          timeout: GOOGLE_SHEETS_TIMEOUT_MS,
        },
      );

      const values: unknown[][] = Array.isArray(valuesRes.data?.values) ? valuesRes.data.values : [];
      return {
        spreadsheetId,
        spreadsheetTitle,
        selectedSheet,
        availableSheets,
        values,
      };
    } catch (err: any) {
      this.handleGoogleApiError(err, 'ler a planilha do Google Planilhas');
    }
  }

  private handleGoogleApiError(err: any, actionLabel: string): never {
    if (
      err instanceof BadRequestException ||
      err instanceof ForbiddenException ||
      err instanceof NotFoundException ||
      err instanceof UnauthorizedException
    ) {
      throw err;
    }

    const status = err?.response?.status;
    const reason = String(err?.response?.data?.error?.status || err?.response?.data?.error?.message || '');

    if (status === 403) {
      this.logger.warn(`Permissão insuficiente no Google Sheets ao ${actionLabel} (status=403)`);
      throw new ForbiddenException({
        code: 'GOOGLE_SHEETS_REAUTH_REQUIRED',
        message: 'Autorize o acesso ao Google Planilhas na sua conta Google para continuar.',
      });
    }

    if (status === 401) {
      this.logger.warn(`Token Google expirado/inválido ao ${actionLabel} (status=401)`);
      throw new UnauthorizedException({
        code: 'GOOGLE_SHEETS_REAUTH_REQUIRED',
        message: 'Sua autorização do Google expirou. Reconecte o acesso ao Google Planilhas.',
      });
    }

    if (status === 404) {
      throw new NotFoundException('Planilha não encontrada ou sem permissão de acesso na sua conta Google.');
    }

    if (status === 400 && reason) {
      throw new BadRequestException('Parâmetros inválidos ao acessar o Google Planilhas.');
    }

    this.logger.error(`Erro ao ${actionLabel}: ${err?.message || 'unknown_error'}`);
    throw new BadRequestException(`Não foi possível ${actionLabel} no momento. Tente novamente.`);
  }
}
