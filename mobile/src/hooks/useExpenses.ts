import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Platform } from 'react-native';
import { apiClient } from '../services/api';
import { queryKeys } from '../services/queryKeys';
import {
  downloadBlobOrShare,
  extractFileNameFromHeaders,
} from '../utils/fileDownload';
import {
  ExpensesListResponseDto,
  CreateExpenseDto,
  UpdateExpenseDto,
  ExpenseDto,
  SettlementPreviewDto,
  SettlementDto,
  CreateSettlementDto,
  ExpenseAnalyticsDto,
  ExportExpensesQueryDto,
  ExportGoogleSheetsDto,
  ExportGoogleSheetsResponseDto,
  ImportExpensesPreviewResponseDto,
  ImportGoogleSheetsPreviewDto,
  CommitExpensesImportDto,
  CommitExpensesImportResponseDto,
  ColumnMappingDto,
  RecordScope,
} from '../../../packages/shared/src';

export function useExpenses(filters: {
  month?: string;
  startDate?: string;
  endDate?: string;
  scope?: string;
  type?: string;
  category?: string;
} = {}) {
  const queryClient = useQueryClient();
  const currentMonth = filters.month || new Date().toISOString().slice(0, 7);

  const expensesQuery = useQuery({
    queryKey: queryKeys.expenses.list({ ...filters, month: currentMonth }),
    queryFn: async () => {
      const { data } = await apiClient.get<ExpensesListResponseDto>('/expenses', {
        params: { ...filters, month: currentMonth },
      });
      return data;
    },
  });

  const createExpenseMutation = useMutation({
    mutationFn: async (dto: CreateExpenseDto) => {
      const { data } = await apiClient.post<ExpenseDto>('/expenses', dto);
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.expenses.all });
    },
  });

  const updateExpenseMutation = useMutation({
    mutationFn: async ({ id, dto }: { id: string; dto: UpdateExpenseDto }) => {
      const { data } = await apiClient.patch<ExpenseDto>(`/expenses/${id}`, dto);
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.expenses.all });
    },
  });

  const deleteExpenseMutation = useMutation({
    mutationFn: async (arg: string | { id: string; deleteAll?: boolean }) => {
      const id = typeof arg === 'string' ? arg : arg.id;
      const deleteAll = typeof arg === 'object' ? arg.deleteAll : false;
      await apiClient.delete(`/expenses/${id}`, {
        params: deleteAll ? { deleteAll: 'true' } : undefined,
      });
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.expenses.all });
    },
  });

  return {
    expenses: expensesQuery.data?.items || [],
    summary: expensesQuery.data?.summary || {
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
      month: currentMonth,
    },
    isLoading: expensesQuery.isLoading,
    isRefetching: expensesQuery.isRefetching,
    isError: expensesQuery.isError,
    error: expensesQuery.error,
    refetch: expensesQuery.refetch,
    createExpense: createExpenseMutation.mutateAsync,
    isCreating: createExpenseMutation.isPending,
    updateExpense: updateExpenseMutation.mutateAsync,
    isUpdating: updateExpenseMutation.isPending,
    deleteExpense: deleteExpenseMutation.mutateAsync,
    isDeleting: deleteExpenseMutation.isPending,
  };
}

export function useExpenseSettlements(params: {
  month?: string;
  startDate?: string;
  endDate?: string;
  enabled?: boolean;
}) {
  const queryClient = useQueryClient();
  const enabled = params.enabled !== false;

  const previewQuery = useQuery({
    queryKey: queryKeys.expenses.settlementPreview(
      params.startDate || params.month,
      params.endDate,
    ),
    queryFn: async () => {
      const { data } = await apiClient.get<SettlementPreviewDto>(
        '/expenses/settlements/preview',
        {
          params: {
            month: params.month,
            startDate: params.startDate,
            endDate: params.endDate,
          },
        },
      );
      return data;
    },
    enabled,
  });

  const settlementsQuery = useQuery({
    queryKey: queryKeys.expenses.settlements(),
    queryFn: async () => {
      const { data } = await apiClient.get<SettlementDto[]>('/expenses/settlements');
      return data;
    },
    enabled,
  });

  const createSettlementMutation = useMutation({
    mutationFn: async (dto: CreateSettlementDto) => {
      const { data } = await apiClient.post<SettlementDto>(
        '/expenses/settlements',
        dto,
      );
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.expenses.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all });
    },
  });

  const settleMutation = useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.patch<SettlementDto>(
        `/expenses/settlements/${id}/settle`,
      );
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.expenses.all });
      queryClient.invalidateQueries({ queryKey: queryKeys.notifications.all });
    },
  });

  const reopenMutation = useMutation({
    mutationFn: async (id: string) => {
      const { data } = await apiClient.delete<{ success: boolean }>(
        `/expenses/settlements/${id}`,
      );
      return data;
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.expenses.all });
    },
  });

  return {
    preview: previewQuery.data || null,
    isLoadingPreview: previewQuery.isLoading,
    settlements: settlementsQuery.data || [],
    isLoadingSettlements: settlementsQuery.isLoading,
    createSettlement: createSettlementMutation.mutateAsync,
    isCreatingSettlement: createSettlementMutation.isPending,
    settleAccountClosing: settleMutation.mutateAsync,
    isSettling: settleMutation.isPending,
    reopenSettlement: reopenMutation.mutateAsync,
    isReopening: reopenMutation.isPending,
  };
}

export function useExpenseAnalytics(params: {
  month?: string;
  startDate?: string;
  endDate?: string;
  scope?: string;
  enabled?: boolean;
}) {
  const enabled = params.enabled !== false;

  const analyticsQuery = useQuery({
    queryKey: queryKeys.expenses.analytics(
      params.startDate || params.month,
      params.endDate,
    ),
    queryFn: async () => {
      const { data } = await apiClient.get<ExpenseAnalyticsDto>(
        '/expenses/analytics',
        {
          params: {
            month: params.month,
            startDate: params.startDate,
            endDate: params.endDate,
            scope: params.scope,
          },
        },
      );
      return data;
    },
    enabled,
  });

  return {
    analytics: analyticsQuery.data || null,
    isLoadingAnalytics: analyticsQuery.isLoading,
    refetchAnalytics: analyticsQuery.refetch,
  };
}

export interface PickedSpreadsheetFile {
  uri?: string;
  name: string;
  mimeType?: string;
  file?: File;
}

export function useExpenseSpreadsheet() {
  const queryClient = useQueryClient();

  const exportFileMutation = useMutation({
    mutationFn: async (params: ExportExpensesQueryDto) => {
      const response = await apiClient.get('/expenses/export', {
        params,
        responseType: 'blob',
      });
      const ext = params.format === 'csv' ? 'csv' : 'xlsx';
      const fallback = `nexo-gastos-${params.month || 'periodo'}.${ext}`;
      const fileName = extractFileNameFromHeaders(response.headers, fallback);
      const mimeType =
        params.format === 'csv'
          ? 'text/csv;charset=utf-8'
          : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
      await downloadBlobOrShare({
        data: response.data,
        fileName,
        mimeType,
      });
      return { fileName };
    },
  });

  const downloadTemplateMutation = useMutation({
    mutationFn: async () => {
      const response = await apiClient.get('/expenses/import/template', {
        responseType: 'blob',
      });
      const fileName = extractFileNameFromHeaders(response.headers, 'nexo-modelo-gastos.xlsx');
      await downloadBlobOrShare({
        data: response.data,
        fileName,
        mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      return { fileName };
    },
  });

  const exportGoogleSheetsMutation = useMutation({
    mutationFn: async (dto: ExportGoogleSheetsDto) => {
      const { data } = await apiClient.post<ExportGoogleSheetsResponseDto>(
        '/expenses/export/google-sheets',
        dto,
      );
      return data;
    },
  });

  const previewFileMutation = useMutation({
    mutationFn: async (params: {
      file: PickedSpreadsheetFile;
      sheetName?: string;
      defaultScope?: RecordScope;
      columnMapping?: ColumnMappingDto;
    }) => {
      const formData = new FormData();
      if (Platform.OS === 'web' && params.file.file) {
        formData.append('file', params.file.file, params.file.name);
      } else if (params.file.uri) {
        formData.append('file', {
          uri: params.file.uri,
          name: params.file.name,
          type:
            params.file.mimeType ||
            (params.file.name.endsWith('.csv')
              ? 'text/csv'
              : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'),
        } as any);
      } else {
        throw new Error('Arquivo inválido selecionado.');
      }

      if (params.sheetName) formData.append('sheetName', params.sheetName);
      if (params.defaultScope) formData.append('defaultScope', params.defaultScope);
      if (params.columnMapping) {
        formData.append('columnMapping', JSON.stringify(params.columnMapping));
      }

      const { data } = await apiClient.post<ImportExpensesPreviewResponseDto>(
        '/expenses/import/preview',
        formData,
      );
      return data;
    },
  });

  const previewGoogleSheetsMutation = useMutation({
    mutationFn: async (dto: ImportGoogleSheetsPreviewDto) => {
      const { data } = await apiClient.post<ImportExpensesPreviewResponseDto>(
        '/expenses/import/google-sheets/preview',
        dto,
      );
      return data;
    },
  });

  const commitImportMutation = useMutation({
    mutationFn: async (dto: CommitExpensesImportDto) => {
      const { data } = await apiClient.post<CommitExpensesImportResponseDto>(
        '/expenses/import/commit',
        dto,
      );
      return data;
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.expenses.all });
    },
  });

  return {
    exportSpreadsheetFile: exportFileMutation.mutateAsync,
    isExportingFile: exportFileMutation.isPending,
    downloadTemplate: downloadTemplateMutation.mutateAsync,
    isDownloadingTemplate: downloadTemplateMutation.isPending,
    exportToGoogleSheets: exportGoogleSheetsMutation.mutateAsync,
    isExportingGoogleSheets: exportGoogleSheetsMutation.isPending,
    previewFileImport: previewFileMutation.mutateAsync,
    isPreviewingFile: previewFileMutation.isPending,
    previewGoogleSheetsImport: previewGoogleSheetsMutation.mutateAsync,
    isPreviewingGoogleSheets: previewGoogleSheetsMutation.isPending,
    commitImport: commitImportMutation.mutateAsync,
    isCommittingImport: commitImportMutation.isPending,
  };
}
