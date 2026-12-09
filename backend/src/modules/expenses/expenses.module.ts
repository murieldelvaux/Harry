import { Module } from '@nestjs/common';
import { ThrottlerModule } from '@nestjs/throttler';
import { ExpensesService } from './expenses.service';
import { ExpensesController } from './expenses.controller';
import { ExpensesSpreadsheetService } from './expenses-spreadsheet.service';
import { GoogleSheetsExpensesService } from './google-sheets-expenses.service';
import { AuthModule } from '../auth/auth.module';

@Module({
  imports: [
    AuthModule,
    ThrottlerModule.forRoot([{ ttl: 60000, limit: 30 }]),
  ],
  controllers: [ExpensesController],
  providers: [ExpensesService, ExpensesSpreadsheetService, GoogleSheetsExpensesService],
  exports: [ExpensesService, ExpensesSpreadsheetService, GoogleSheetsExpensesService],
})
export class ExpensesModule {}
