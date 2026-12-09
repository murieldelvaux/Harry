import {
  Controller,
  Get,
  Post,
  Patch,
  Delete,
  Body,
  Param,
  Query,
  Res,
  StreamableFile,
  UploadedFile,
  UseInterceptors,
  UseGuards,
  BadRequestException,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import { Throttle, ThrottlerGuard } from '@nestjs/throttler';
import { Response } from 'express';
import { ExpensesService } from './expenses.service';
import {
  ExpensesSpreadsheetService,
  MAX_IMPORT_FILE_BYTES,
} from './expenses-spreadsheet.service';
import { GoogleSheetsExpensesService } from './google-sheets-expenses.service';
import { CurrentUser } from '../../common/decorators/current-user.decorator';
import {
  CreateExpenseDto,
  UpdateExpenseDto,
  CreateSettlementDto,
  ExportExpensesQueryDtoSchema,
  ExportGoogleSheetsDtoSchema,
  ImportGoogleSheetsPreviewDtoSchema,
  ColumnMappingDtoSchema,
  CommitExpensesImportDto,
  RecordScope,
} from '../../../../packages/shared/src';

@Controller('expenses')
export class ExpensesController {
  constructor(
    private readonly expensesService: ExpensesService,
    private readonly spreadsheetService: ExpensesSpreadsheetService,
    private readonly googleSheetsService: GoogleSheetsExpensesService,
  ) {}

  @Post()
  async create(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateExpenseDto,
  ) {
    return this.expensesService.create(userId, dto);
  }

  @Get()
  async findAll(
    @CurrentUser('userId') userId: string,
    @Query('month') month?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('scope') scope?: string,
    @Query('type') type?: string,
    @Query('category') category?: string,
  ) {
    return this.expensesService.findAll(userId, { month, startDate, endDate, scope, type, category });
  }

  @Get('analytics')
  async getAnalytics(
    @CurrentUser('userId') userId: string,
    @Query('month') month?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
    @Query('scope') scope?: string,
  ) {
    return this.expensesService.getAnalytics(userId, { month, startDate, endDate, scope });
  }

  @Get('export')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async exportExpenses(
    @CurrentUser('userId') userId: string,
    @Query() rawQuery: Record<string, any>,
    @Res({ passthrough: true }) res: Response,
  ): Promise<StreamableFile> {
    const parsed = ExportExpensesQueryDtoSchema.safeParse({
      format: rawQuery.format || 'xlsx',
      ...(rawQuery.month ? { month: rawQuery.month } : {}),
      ...(rawQuery.startDate ? { startDate: rawQuery.startDate } : {}),
      ...(rawQuery.endDate ? { endDate: rawQuery.endDate } : {}),
      ...(rawQuery.scope ? { scope: rawQuery.scope } : {}),
      ...(rawQuery.type ? { type: rawQuery.type } : {}),
      ...(rawQuery.category ? { category: rawQuery.category } : {}),
    });

    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message || 'Parâmetros de exportação inválidos.');
    }

    const query = parsed.data;
    const { items, meta } = await this.expensesService.findExportableExpenses(userId, query);
    const suffix = query.month || (query.startDate ? `${query.startDate}_${query.endDate || 'atual'}` : 'completo');
    const safeSuffix = suffix.replace(/[^a-zA-Z0-9_-]/g, '-');

    if (query.format === 'csv') {
      const csvBuffer = this.spreadsheetService.generateExportCsvBuffer(items);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="nexo-gastos-${safeSuffix}.csv"`);
      return new StreamableFile(csvBuffer);
    }

    const xlsxBuffer = await this.spreadsheetService.generateExportXlsxBuffer(items, meta);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', `attachment; filename="nexo-gastos-${safeSuffix}.xlsx"`);
    return new StreamableFile(xlsxBuffer);
  }

  @Get('import/template')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async downloadImportTemplate(@Res({ passthrough: true }) res: Response): Promise<StreamableFile> {
    const buffer = await this.spreadsheetService.generateTemplateXlsxBuffer();
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    res.setHeader('Content-Disposition', 'attachment; filename="nexo-modelo-gastos.xlsx"');
    return new StreamableFile(buffer);
  }

  @Post('export/google-sheets')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  async exportToGoogleSheets(
    @CurrentUser('userId') userId: string,
    @Body() rawBody: Record<string, any>,
  ) {
    const parsed = ExportGoogleSheetsDtoSchema.safeParse(rawBody || {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message || 'Parâmetros inválidos para Google Planilhas.');
    }

    const dto = parsed.data;
    const { items, meta } = await this.expensesService.findExportableExpenses(userId, dto);
    return this.googleSheetsService.exportToGoogleSheets({
      userId,
      title: dto.title,
      expenses: items,
      meta,
    });
  }

  @Post('import/preview')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  @UseInterceptors(
    FileInterceptor('file', {
      limits: { fileSize: MAX_IMPORT_FILE_BYTES, files: 1 },
    }),
  )
  async previewFileImport(
    @CurrentUser('userId') userId: string,
    @UploadedFile() file: Express.Multer.File,
    @Body('sheetName') sheetName?: string,
    @Body('defaultScope') defaultScope?: string,
    @Body('columnMapping') columnMappingRaw?: string,
  ) {
    if (!file || !file.buffer) {
      throw new BadRequestException('Selecione um arquivo .xlsx ou .csv para pré-visualizar.');
    }

    let parsedMapping: any = undefined;
    if (columnMappingRaw) {
      try {
        const obj = typeof columnMappingRaw === 'string' ? JSON.parse(columnMappingRaw) : columnMappingRaw;
        const validated = ColumnMappingDtoSchema.safeParse(obj);
        if (!validated.success) {
          throw new BadRequestException('Mapeamento de colunas inválido.');
        }
        parsedMapping = validated.data;
      } catch (err) {
        if (err instanceof BadRequestException) throw err;
        throw new BadRequestException('Formato inválido para mapeamento de colunas.');
      }
    }

    const ctx = await this.expensesService.getHouseholdImportContext(userId);
    const parsedScope =
      defaultScope === RecordScope.PRIVATE || defaultScope === RecordScope.SHARED
        ? (defaultScope as RecordScope)
        : undefined;

    // 1a passagem para descobrir faixa de datas antes de buscar duplicatas
    const initialPreview = await this.spreadsheetService.parseFileToPreview({
      buffer: file.buffer,
      fileName: file.originalname || 'planilha.xlsx',
      mimeType: file.mimetype,
      sheetName: sheetName?.trim() || undefined,
      defaultScope: parsedScope,
      columnMapping: parsedMapping,
      householdMembers: ctx.members,
      currentUserId: userId,
      hasHousehold: ctx.hasHousehold,
    });

    const validDates = initialPreview.rows
      .map((r) => (r.date ? new Date(r.date).getTime() : NaN))
      .filter((ts) => !isNaN(ts));

    if (validDates.length === 0) {
      return initialPreview;
    }

    const minDate = new Date(Math.min(...validDates) - 86400000);
    const maxDate = new Date(Math.max(...validDates) + 86400000);
    const duplicateIndex = await this.expensesService.findDuplicateIndex(
      userId,
      ctx.householdId,
      minDate,
      maxDate,
      (iso, amt, desc) => this.spreadsheetService.buildDuplicateSignature(iso, amt, desc),
    );

    if (duplicateIndex.size === 0) {
      return initialPreview;
    }

    return this.spreadsheetService.parseFileToPreview({
      buffer: file.buffer,
      fileName: file.originalname || 'planilha.xlsx',
      mimeType: file.mimetype,
      sheetName: sheetName?.trim() || undefined,
      defaultScope: parsedScope,
      columnMapping: parsedMapping,
      householdMembers: ctx.members,
      currentUserId: userId,
      hasHousehold: ctx.hasHousehold,
      duplicateIndex,
    });
  }

  @Post('import/google-sheets/preview')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 20, ttl: 60000 } })
  async previewGoogleSheetsImport(
    @CurrentUser('userId') userId: string,
    @Body() rawBody: Record<string, any>,
  ) {
    const parsed = ImportGoogleSheetsPreviewDtoSchema.safeParse(rawBody || {});
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues[0]?.message || 'Parâmetros inválidos para Google Planilhas.');
    }

    const dto = parsed.data;
    const sheetData = await this.googleSheetsService.fetchSpreadsheetForPreview({
      userId,
      spreadsheetUrlOrId: dto.spreadsheetUrlOrId,
      sheetName: dto.sheetName,
    });

    const ctx = await this.expensesService.getHouseholdImportContext(userId);
    const initialPreview = this.spreadsheetService.buildPreviewFromMatrix({
      matrix: sheetData.values,
      source: 'google_sheets_import',
      spreadsheetId: sheetData.spreadsheetId,
      spreadsheetTitle: sheetData.spreadsheetTitle,
      selectedSheet: sheetData.selectedSheet,
      availableSheets: sheetData.availableSheets,
      defaultScope: dto.defaultScope,
      columnMapping: dto.columnMapping,
      householdMembers: ctx.members,
      currentUserId: userId,
      hasHousehold: ctx.hasHousehold,
    });

    const validDates = initialPreview.rows
      .map((r) => (r.date ? new Date(r.date).getTime() : NaN))
      .filter((ts) => !isNaN(ts));

    if (validDates.length === 0) {
      return initialPreview;
    }

    const minDate = new Date(Math.min(...validDates) - 86400000);
    const maxDate = new Date(Math.max(...validDates) + 86400000);
    const duplicateIndex = await this.expensesService.findDuplicateIndex(
      userId,
      ctx.householdId,
      minDate,
      maxDate,
      (iso, amt, desc) => this.spreadsheetService.buildDuplicateSignature(iso, amt, desc),
    );

    if (duplicateIndex.size === 0) {
      return initialPreview;
    }

    return this.spreadsheetService.buildPreviewFromMatrix({
      matrix: sheetData.values,
      source: 'google_sheets_import',
      spreadsheetId: sheetData.spreadsheetId,
      spreadsheetTitle: sheetData.spreadsheetTitle,
      selectedSheet: sheetData.selectedSheet,
      availableSheets: sheetData.availableSheets,
      defaultScope: dto.defaultScope,
      columnMapping: dto.columnMapping,
      householdMembers: ctx.members,
      currentUserId: userId,
      hasHousehold: ctx.hasHousehold,
      duplicateIndex,
    });
  }

  @Post('import/commit')
  @UseGuards(ThrottlerGuard)
  @Throttle({ default: { limit: 15, ttl: 60000 } })
  async commitImport(
    @CurrentUser('userId') userId: string,
    @Body() dto: CommitExpensesImportDto,
  ) {
    return this.expensesService.commitImportedExpenses(userId, dto);
  }

  @Get('settlements/preview')
  async getSettlementPreview(
    @CurrentUser('userId') userId: string,
    @Query('month') month?: string,
    @Query('startDate') startDate?: string,
    @Query('endDate') endDate?: string,
  ) {
    return this.expensesService.getSettlementPreview(userId, { month, startDate, endDate });
  }

  @Get('settlements')
  async listSettlements(@CurrentUser('userId') userId: string) {
    return this.expensesService.listSettlements(userId);
  }

  @Post('settlements')
  async createSettlement(
    @CurrentUser('userId') userId: string,
    @Body() dto: CreateSettlementDto,
  ) {
    return this.expensesService.createSettlement(userId, dto);
  }

  @Patch('settlements/:id/settle')
  async settleAccountClosing(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
  ) {
    return this.expensesService.markSettlementAsPaid(userId, id);
  }

  @Delete('settlements/:id')
  async reopenSettlement(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
  ) {
    return this.expensesService.reopenSettlement(userId, id);
  }

  @Get(':id')
  async findOne(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
  ) {
    return this.expensesService.findOne(id, userId);
  }

  @Patch(':id')
  async update(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Body() dto: UpdateExpenseDto,
  ) {
    return this.expensesService.update(id, userId, dto);
  }

  @Delete(':id')
  async delete(
    @CurrentUser('userId') userId: string,
    @Param('id') id: string,
    @Query('deleteAll') deleteAll?: string,
  ) {
    return this.expensesService.delete(id, userId, deleteAll === 'true');
  }
}
