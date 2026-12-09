import React, { useRef, useState } from 'react';
import {
  Modal,
  Platform,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
} from 'react-native';
import * as DocumentPicker from 'expo-document-picker';
import { useTheme } from '../theme/ThemeContext';
import { Button } from './Button';
import { Input } from './Input';
import { formatCurrency, getCategoryLabel, parseIsoToBrDate } from '../utils/format';
import { PickedSpreadsheetFile, useExpenseSpreadsheet } from '../hooks/useExpenses';
import { useGoogleSheetsAuth } from '../hooks/useGoogleSheetsAuth';
import {
  ColumnMappingDto,
  CommitExpensesImportResponseDto,
  ImportExpensesPreviewResponseDto,
  RecordScope,
  TransactionType,
} from '../../../packages/shared/src';

interface ExpenseImportModalProps {
  visible: boolean;
  onClose: () => void;
  hasHousehold: boolean;
  defaultBillingMonth?: string;
}

const IMPORT_MONTH_NAMES = [
  'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
  'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro',
];

const getCurrentYearMonth = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};

const shiftYearMonth = (ym: string, delta: number): string => {
  const [yStr, mStr] = ym.split('-');
  const y = parseInt(yStr, 10);
  const m = parseInt(mStr, 10);
  if (isNaN(y) || isNaN(m)) return getCurrentYearMonth();
  const total = y * 12 + (m - 1) + delta;
  const targetYear = Math.floor(total / 12);
  const targetMonth = (((total % 12) + 12) % 12) + 1;
  return `${targetYear}-${String(targetMonth).padStart(2, '0')}`;
};

const formatYearMonthLabel = (ym: string): string => {
  const [yStr, mStr] = ym.split('-');
  const mIdx = parseInt(mStr, 10) - 1;
  return `${IMPORT_MONTH_NAMES[mIdx] || mStr}/${yStr}`;
};

const MAPPING_FIELD_LABELS: Array<{ key: keyof ColumnMappingDto; label: string }> = [
  { key: 'date', label: 'Data' },
  { key: 'description', label: 'Descrição' },
  { key: 'amount', label: 'Valor' },
  { key: 'type', label: 'Tipo' },
  { key: 'category', label: 'Categoria' },
  { key: 'scope', label: 'Escopo' },
  { key: 'paidBy', label: 'Pago por' },
  { key: 'installment', label: 'Parcela' },
];

export function ExpenseImportModal({
  visible,
  onClose,
  hasHousehold,
  defaultBillingMonth,
}: ExpenseImportModalProps) {
  const { theme, isDark } = useTheme();
  const webFileInputRef = useRef<HTMLInputElement | null>(null);

  const {
    downloadTemplate,
    isDownloadingTemplate,
    previewFileImport,
    isPreviewingFile,
    previewGoogleSheetsImport,
    isPreviewingGoogleSheets,
    commitImport,
    isCommittingImport,
  } = useExpenseSpreadsheet();

  const [step, setStep] = useState<'SOURCE' | 'PREVIEW' | 'RESULT'>('SOURCE');
  const [sourceTab, setSourceTab] = useState<'FILE' | 'GOOGLE_SHEETS'>('FILE');
  const [defaultScope, setDefaultScope] = useState<RecordScope>(
    hasHousehold ? RecordScope.SHARED : RecordScope.PRIVATE,
  );
  const [pickedFile, setPickedFile] = useState<PickedSpreadsheetFile | null>(null);
  const [googleSheetInput, setGoogleSheetInput] = useState('');
  const [preview, setPreview] = useState<ImportExpensesPreviewResponseDto | null>(null);
  const [selectedRows, setSelectedRows] = useState<Record<number, boolean>>({});
  const [showMappingEditor, setShowMappingEditor] = useState(false);
  const [customMapping, setCustomMapping] = useState<ColumnMappingDto>({});
  const [isCreditCardBill, setIsCreditCardBill] = useState(false);
  const [billingMonth, setBillingMonth] = useState<string>(() => defaultBillingMonth || getCurrentYearMonth());
  const [cardName, setCardName] = useState('');
  const [propagatePastInstallments, setPropagatePastInstallments] = useState(true);
  const [propagateFutureInstallments, setPropagateFutureInstallments] = useState(true);
  const [commitResult, setCommitResult] = useState<CommitExpensesImportResponseDto | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [needsGoogleReauth, setNeedsGoogleReauth] = useState(false);

  const { authorizeGoogleSheets, isAuthorizing } = useGoogleSheetsAuth(() => {
    setNeedsGoogleReauth(false);
    setErrorMsg(null);
  });

  const isBusy =
    isDownloadingTemplate ||
    isPreviewingFile ||
    isPreviewingGoogleSheets ||
    isCommittingImport ||
    isAuthorizing;

  const resetState = () => {
    setStep('SOURCE');
    setPickedFile(null);
    setGoogleSheetInput('');
    setPreview(null);
    setSelectedRows({});
    setShowMappingEditor(false);
    setCustomMapping({});
    setIsCreditCardBill(false);
    setBillingMonth(defaultBillingMonth || getCurrentYearMonth());
    setCardName('');
    setPropagatePastInstallments(true);
    setPropagateFutureInstallments(true);
    setCommitResult(null);
    setErrorMsg(null);
    setNeedsGoogleReauth(false);
  };

  const handleClose = () => {
    if (isBusy) return;
    resetState();
    onClose();
  };

  const applyPreviewResult = (data: ImportExpensesPreviewResponseDto) => {
    setPreview(data);
    setCustomMapping(data.detectedMapping || {});
    const initialSel: Record<number, boolean> = {};
    for (const row of data.rows) {
      initialSel[row.rowNumber] = row.status !== 'ERROR' && !row.isDuplicate;
    }
    setSelectedRows(initialSel);
    setStep('PREVIEW');
  };

  const runFilePreview = async (
    file: PickedSpreadsheetFile,
    sheetName?: string,
    mappingOverride?: ColumnMappingDto,
  ) => {
    setErrorMsg(null);
    setNeedsGoogleReauth(false);
    try {
      const data = await previewFileImport({
        file,
        sheetName,
        defaultScope,
        columnMapping: mappingOverride,
      });
      applyPreviewResult(data);
    } catch (err: any) {
      const msg =
        err?.response?.data?.message || err?.message || 'Erro ao ler a planilha.';
      setErrorMsg(Array.isArray(msg) ? msg[0] : msg);
    }
  };

  const handlePickDocument = async () => {
    if (isBusy) return;
    if (Platform.OS === 'web' && webFileInputRef.current) {
      webFileInputRef.current.value = '';
      webFileInputRef.current.click();
      return;
    }

    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: [
          'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          'text/csv',
          'text/comma-separated-values',
          'application/csv',
          '*/*',
        ],
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (!result.canceled && result.assets?.[0]) {
        const asset = result.assets[0];
        const picked: PickedSpreadsheetFile = {
          uri: asset.uri,
          name: asset.name || 'planilha.xlsx',
          mimeType: asset.mimeType,
          file: (asset as any).file,
        };
        setPickedFile(picked);
        await runFilePreview(picked);
      }
    } catch {
      setErrorMsg('Não foi possível abrir o seletor de arquivos.');
    }
  };

  const handleWebFileInputChange = async (event: any) => {
    const file: File | undefined = event?.target?.files?.[0];
    if (!file) return;
    const picked: PickedSpreadsheetFile = {
      name: file.name,
      mimeType: file.type,
      file,
    };
    setPickedFile(picked);
    await runFilePreview(picked);
  };

  const handlePreviewGoogleSheets = async (
    sheetName?: string,
    mappingOverride?: ColumnMappingDto,
  ) => {
    if (isBusy) return;
    if (!googleSheetInput.trim()) {
      setErrorMsg('Cole a URL ou o ID da planilha do Google Planilhas.');
      return;
    }
    setErrorMsg(null);
    setNeedsGoogleReauth(false);

    try {
      const data = await previewGoogleSheetsImport({
        spreadsheetUrlOrId: googleSheetInput.trim(),
        sheetName,
        defaultScope,
        columnMapping: mappingOverride,
      });
      applyPreviewResult(data);
    } catch (err: any) {
      const code = err?.response?.data?.code;
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Não foi possível ler a planilha do Google.';
      if (code === 'GOOGLE_SHEETS_REAUTH_REQUIRED' || code === 'GOOGLE_NOT_CONNECTED') {
        setNeedsGoogleReauth(true);
      }
      setErrorMsg(Array.isArray(msg) ? msg[0] : msg);
    }
  };

  const handleSwitchSheet = async (sheetName: string) => {
    if (!preview || isBusy) return;
    if (preview.source === 'google_sheets_import') {
      await handlePreviewGoogleSheets(sheetName);
    } else if (pickedFile) {
      await runFilePreview(pickedFile, sheetName);
    }
  };

  const handleReapplyMapping = async () => {
    if (!preview || isBusy) return;
    if (preview.source === 'google_sheets_import') {
      await handlePreviewGoogleSheets(preview.selectedSheet, customMapping);
    } else if (pickedFile) {
      await runFilePreview(pickedFile, preview.selectedSheet, customMapping);
    }
  };

  const cycleColumnForField = (field: keyof ColumnMappingDto) => {
    if (!preview || preview.availableColumns.length === 0) return;
    const cols = ['(Nenhum)', ...preview.availableColumns];
    const current = customMapping[field] || '(Nenhum)';
    const idx = cols.indexOf(current);
    const nextCol = cols[(idx + 1) % cols.length];
    setCustomMapping((prev) => ({
      ...prev,
      [field]: nextCol === '(Nenhum)' ? undefined : nextCol,
    }));
  };

  const selectedValidRows = (preview?.rows || []).filter(
    (r) =>
      selectedRows[r.rowNumber] &&
      r.status !== 'ERROR' &&
      r.date &&
      r.amount &&
      r.amount > 0 &&
      r.description,
  );

  const rawProjectedPastTotal = selectedValidRows.reduce((sum, r) => {
    const past =
      r.projectedPastInstallments ??
      (r.installmentNumber && r.installmentNumber > 1 ? r.installmentNumber - 1 : 0);
    return sum + past;
  }, 0);

  const rawProjectedFutureTotal = selectedValidRows.reduce((sum, r) => {
    const future =
      r.projectedFutureInstallments ??
      (r.totalInstallments && r.installmentNumber && r.installmentNumber < r.totalInstallments
        ? r.totalInstallments - r.installmentNumber
        : 0);
    return sum + future;
  }, 0);

  const projectedPastTotal = propagatePastInstallments ? rawProjectedPastTotal : 0;
  const projectedFutureTotal = propagateFutureInstallments ? rawProjectedFutureTotal : 0;
  const projectedInstallmentsTotal = projectedPastTotal + projectedFutureTotal;

  const handleCommit = async () => {
    if (!preview || selectedValidRows.length === 0 || isBusy) return;
    if (isCreditCardBill && /(?:\d[\s-]?){13,19}/.test(cardName)) {
      setErrorMsg('Informe apenas o apelido do cartão, nunca o número completo.');
      return;
    }
    setErrorMsg(null);
    try {
      const res = await commitImport({
        source: preview.source,
        isCreditCardBill,
        ...(isCreditCardBill
          ? {
              billingMonth,
              ...(cardName.trim() ? { cardName: cardName.trim() } : {}),
            }
          : {}),
        propagateInstallments: propagatePastInstallments || propagateFutureInstallments,
        propagatePastInstallments,
        propagateFutureInstallments,
        items: selectedValidRows.map((r) => ({
          description: r.description,
          amount: Number(r.amount),
          type: r.type,
          category: r.category,
          scope: r.scope,
          date: r.date!,
          paidByUserId: r.paidByUserId || null,
          ...(r.installmentNumber && r.totalInstallments && r.totalInstallments >= 2
            ? {
                installmentNumber: r.installmentNumber,
                totalInstallments: r.totalInstallments,
              }
            : {}),
        })),
      });
      setCommitResult(res);
      setStep('RESULT');
    } catch (err: any) {
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Erro ao importar os lançamentos selecionados.';
      setErrorMsg(Array.isArray(msg) ? msg[0] : msg);
    }
  };

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={handleClose}
    >
      <View style={styles.overlay}>
        <SafeAreaView
          style={[
            styles.sheet,
            { backgroundColor: theme.surface, borderColor: theme.border },
          ]}
        >
          <View style={styles.handleWrap}>
            <View style={[styles.handle, { backgroundColor: theme.border }]} />
          </View>

          <View style={[styles.header, { borderBottomColor: theme.border }]}>
            <View style={{ flex: 1 }}>
              <Text style={[styles.title, { color: theme.textPrimary }]}>
                {step === 'SOURCE'
                  ? 'Importar Planilha'
                  : step === 'PREVIEW'
                    ? 'Revisar Lançamentos'
                    : 'Importação Concluída'}
              </Text>
              <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
                {step === 'SOURCE'
                  ? 'Excel (.xlsx), CSV (.csv) ou Google Planilhas'
                  : step === 'PREVIEW'
                    ? `${preview?.fileName || preview?.spreadsheetTitle || 'Planilha'} • Aba: ${preview?.selectedSheet}`
                    : 'Seus lançamentos foram gravados no extrato'}
              </Text>
            </View>
            <TouchableOpacity
              testID="close-import-modal-btn"
              onPress={handleClose}
              disabled={isBusy}
              style={{ padding: 6 }}
            >
              <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 15 }}>
                Fechar
              </Text>
            </TouchableOpacity>
          </View>

          {Platform.OS === 'web' && (
            <input
              ref={webFileInputRef as any}
              type="file"
              accept=".xlsx,.csv,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              data-testid="import-file-input"
              onChange={handleWebFileInputChange}
              style={{ display: 'none' }}
            />
          )}

          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            {step === 'SOURCE' && (
              <>
                {/* Seletor de Origem */}
                <View
                  style={[
                    styles.segmented,
                    { backgroundColor: theme.surfaceSubtle, borderColor: theme.border },
                  ]}
                >
                  <TouchableOpacity
                    testID="import-source-file-tab"
                    onPress={() => {
                      setSourceTab('FILE');
                      setErrorMsg(null);
                    }}
                    style={[
                      styles.segmentBtn,
                      sourceTab === 'FILE' && { backgroundColor: theme.primary },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontWeight: '700',
                        color: sourceTab === 'FILE' ? '#FFF' : theme.textSecondary,
                      }}
                    >
                      📊 Arquivo (.xlsx / .csv)
                    </Text>
                  </TouchableOpacity>
                  <TouchableOpacity
                    testID="import-source-gsheets-tab"
                    onPress={() => {
                      setSourceTab('GOOGLE_SHEETS');
                      setErrorMsg(null);
                    }}
                    style={[
                      styles.segmentBtn,
                      sourceTab === 'GOOGLE_SHEETS' && { backgroundColor: theme.primary },
                    ]}
                  >
                    <Text
                      style={{
                        fontSize: 12.5,
                        fontWeight: '700',
                        color: sourceTab === 'GOOGLE_SHEETS' ? '#FFF' : theme.textSecondary,
                      }}
                    >
                      📗 Google Planilhas
                    </Text>
                  </TouchableOpacity>
                </View>

                {/* Escopo Padrão */}
                {hasHousehold && (
                  <View style={{ marginBottom: 4 }}>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>
                      Escopo padrão quando a planilha não especificar
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 8 }}>
                      {[
                        { id: RecordScope.SHARED, label: '🏠 Compartilhado' },
                        { id: RecordScope.PRIVATE, label: '🔒 Privado' },
                      ].map((opt) => {
                        const active = defaultScope === opt.id;
                        return (
                          <TouchableOpacity
                            key={opt.id}
                            onPress={() => setDefaultScope(opt.id)}
                            style={[
                              styles.chip,
                              {
                                flex: 1,
                                backgroundColor: active ? theme.primaryLight : theme.surfaceSubtle,
                                borderColor: active ? theme.primary : theme.border,
                              },
                            ]}
                          >
                            <Text
                              style={{
                                fontSize: 12.5,
                                fontWeight: '700',
                                color: active ? theme.primary : theme.textPrimary,
                                textAlign: 'center',
                              }}
                            >
                              {opt.label}
                            </Text>
                          </TouchableOpacity>
                        );
                      })}
                    </View>
                  </View>
                )}

                {sourceTab === 'FILE' ? (
                  <View style={{ gap: 12 }}>
                    <View
                      style={[
                        styles.infoBox,
                        { backgroundColor: theme.surfaceSubtle, borderColor: theme.border },
                      ]}
                    >
                      <Text style={{ fontSize: 13, fontWeight: '700', color: theme.textPrimary }}>
                        1. Use nosso modelo ou sua própria planilha
                      </Text>
                      <Text style={{ fontSize: 12, color: theme.textSecondary, marginTop: 4, lineHeight: 17 }}>
                        Detectamos automaticamente colunas como Data, Descrição, Valor, Tipo, Categoria e Escopo. Limite: 5 MB e 1.000 linhas.
                      </Text>
                      <View style={{ marginTop: 10 }}>
                        <Button
                          testID="download-template-btn"
                          title={
                            isDownloadingTemplate
                              ? 'Baixando modelo...'
                              : 'Baixar planilha modelo (.xlsx)'
                          }
                          variant="secondary"
                          onPress={() => downloadTemplate().catch(() => setErrorMsg('Falha ao baixar template.'))}
                          isLoading={isDownloadingTemplate}
                          disabled={isBusy}
                        />
                      </View>
                    </View>

                    <Button
                      testID="pick-spreadsheet-btn"
                      title={
                        isPreviewingFile
                          ? 'Lendo planilha...'
                          : 'Selecionar arquivo .xlsx ou .csv'
                      }
                      onPress={handlePickDocument}
                      isLoading={isPreviewingFile}
                      disabled={isBusy}
                    />
                  </View>
                ) : (
                  <View style={{ gap: 10 }}>
                    <Input
                      testID="gsheets-url-input"
                      label="Link ou ID da planilha no Google Planilhas"
                      placeholder="https://docs.google.com/spreadsheets/d/..."
                      value={googleSheetInput}
                      onChangeText={setGoogleSheetInput}
                      autoCapitalize="none"
                    />
                    <Button
                      testID="preview-gsheets-btn"
                      title={
                        isPreviewingGoogleSheets
                          ? 'Carregando Google Planilha...'
                          : 'Carregar e Pré-visualizar'
                      }
                      onPress={() => handlePreviewGoogleSheets()}
                      isLoading={isPreviewingGoogleSheets}
                      disabled={isBusy}
                    />
                  </View>
                )}

                {needsGoogleReauth && (
                  <Button
                    testID="authorize-gsheets-import-btn"
                    title={
                      isAuthorizing
                        ? 'Autorizando Google Planilhas...'
                        : 'Autorizar Google Planilhas'
                    }
                    variant="secondary"
                    onPress={authorizeGoogleSheets}
                    isLoading={isAuthorizing}
                  />
                )}
              </>
            )}

            {step === 'PREVIEW' && preview && (
              <>
                {/* Cards de Resumo */}
                <View style={styles.statsRow}>
                  <View style={[styles.statPill, { backgroundColor: 'rgba(16,185,129,0.14)' }]}>
                    <Text style={{ fontSize: 11, color: '#059669', fontWeight: '700' }}>
                      ✓ Válidos: {preview.summary.validCount}
                    </Text>
                  </View>
                  <View style={[styles.statPill, { backgroundColor: 'rgba(245,158,11,0.16)' }]}>
                    <Text style={{ fontSize: 11, color: '#D97706', fontWeight: '700' }}>
                      ⚠ Duplicatas: {preview.summary.duplicateCount}
                    </Text>
                  </View>
                  <View style={[styles.statPill, { backgroundColor: 'rgba(239,68,68,0.14)' }]}>
                    <Text style={{ fontSize: 11, color: '#DC2626', fontWeight: '700' }}>
                      ✕ Erros: {preview.summary.errorCount}
                    </Text>
                  </View>
                </View>

                {/* Seletor de Aba */}
                {preview.availableSheets.length > 1 && (
                  <View>
                    <Text style={[styles.label, { color: theme.textSecondary }]}>
                      Aba da planilha
                    </Text>
                    <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                      <View style={{ flexDirection: 'row', gap: 8 }}>
                        {preview.availableSheets.map((sheet) => {
                          const active = sheet === preview.selectedSheet;
                          return (
                            <TouchableOpacity
                              key={sheet}
                              onPress={() => handleSwitchSheet(sheet)}
                              disabled={isBusy}
                              style={[
                                styles.chip,
                                {
                                  backgroundColor: active ? theme.primary : theme.surfaceSubtle,
                                  borderColor: active ? theme.primary : theme.border,
                                },
                              ]}
                            >
                              <Text
                                style={{
                                  fontSize: 12,
                                  fontWeight: '700',
                                  color: active ? '#FFF' : theme.textPrimary,
                                }}
                              >
                                {sheet}
                              </Text>
                            </TouchableOpacity>
                          );
                        })}
                      </View>
                    </ScrollView>
                  </View>
                )}

                {/* Ajuste de Mapeamento de Colunas */}
                <TouchableOpacity
                  onPress={() => setShowMappingEditor(!showMappingEditor)}
                  style={[
                    styles.mappingToggle,
                    { backgroundColor: theme.surfaceSubtle, borderColor: theme.border },
                  ]}
                >
                  <Text style={{ fontSize: 12.5, fontWeight: '700', color: theme.textPrimary }}>
                    ⚙️ Ajustar mapeamento de colunas
                  </Text>
                  <Text style={{ fontSize: 12, color: theme.primary, fontWeight: '700' }}>
                    {showMappingEditor ? 'Ocultar' : 'Editar'}
                  </Text>
                </TouchableOpacity>

                {showMappingEditor && (
                  <View
                    style={[
                      styles.infoBox,
                      { backgroundColor: theme.surfaceSubtle, borderColor: theme.border, gap: 8 },
                    ]}
                  >
                    <Text style={{ fontSize: 11.5, color: theme.textSecondary }}>
                      Toque em cada campo para alternar a coluna correspondente da sua planilha:
                    </Text>
                    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
                      {MAPPING_FIELD_LABELS.map(({ key, label }) => (
                        <TouchableOpacity
                          key={key}
                          onPress={() => cycleColumnForField(key)}
                          style={[
                            styles.chip,
                            { backgroundColor: theme.surface, borderColor: theme.border },
                          ]}
                        >
                          <Text style={{ fontSize: 11.5, color: theme.textPrimary }}>
                            <Text style={{ fontWeight: '700' }}>{label}:</Text>{' '}
                            {customMapping[key] || '(Nenhum)'}
                          </Text>
                        </TouchableOpacity>
                      ))}
                    </View>
                    <Button
                      title="Reaplicar Colunas"
                      variant="secondary"
                      onPress={handleReapplyMapping}
                      disabled={isBusy}
                    />
                  </View>
                )}

                {/* Fatura de Cartão de Crédito */}
                <View
                  style={[
                    styles.mappingToggle,
                    {
                      flexDirection: 'column',
                      alignItems: 'stretch',
                      gap: 10,
                      backgroundColor: isCreditCardBill
                        ? isDark
                          ? 'rgba(59,130,246,0.14)'
                          : '#EFF6FF'
                        : theme.surfaceSubtle,
                      borderColor: isCreditCardBill ? theme.primary : theme.border,
                    },
                  ]}
                >
                  <TouchableOpacity
                    testID="toggle-credit-card-bill"
                    activeOpacity={0.8}
                    onPress={() => setIsCreditCardBill((v) => !v)}
                    style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}
                  >
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '700', color: theme.textPrimary }}>
                        💳 Esta planilha é uma fatura de cartão de crédito?
                      </Text>
                      <Text style={{ fontSize: 11, color: theme.textSecondary, marginTop: 2 }}>
                        Os itens entrarão no mês da fatura escolhida, mantendo a data original da compra
                      </Text>
                    </View>
                    <Text style={{ fontSize: 16 }}>
                      {isCreditCardBill ? '☑️' : '⬜'}
                    </Text>
                  </TouchableOpacity>

                  {isCreditCardBill && (
                    <View
                      style={{
                        paddingTop: 10,
                        borderTopWidth: StyleSheet.hairlineWidth,
                        borderTopColor: theme.border,
                        gap: 10,
                      }}
                    >
                      <View>
                        <Text style={{ fontSize: 11.5, fontWeight: '700', color: theme.textSecondary, marginBottom: 6 }}>
                          Mês de Pagamento da Fatura
                        </Text>
                        <View
                          style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            justifyContent: 'space-between',
                            backgroundColor: theme.surface,
                            borderRadius: 10,
                            borderWidth: 1,
                            borderColor: theme.border,
                            paddingHorizontal: 10,
                            paddingVertical: 8,
                          }}
                        >
                          <TouchableOpacity
                            testID="import-billing-month-prev"
                            onPress={() => setBillingMonth((prev) => shiftYearMonth(prev, -1))}
                            style={{ paddingHorizontal: 10, paddingVertical: 4 }}
                          >
                            <Text style={{ fontSize: 16, fontWeight: '800', color: theme.primary }}>◀</Text>
                          </TouchableOpacity>
                          <Text
                            testID="import-billing-month-label"
                            style={{ fontSize: 13.5, fontWeight: '800', color: theme.textPrimary }}
                          >
                            {formatYearMonthLabel(billingMonth)}
                          </Text>
                          <TouchableOpacity
                            testID="import-billing-month-next"
                            onPress={() => setBillingMonth((prev) => shiftYearMonth(prev, 1))}
                            style={{ paddingHorizontal: 10, paddingVertical: 4 }}
                          >
                            <Text style={{ fontSize: 16, fontWeight: '800', color: theme.primary }}>▶</Text>
                          </TouchableOpacity>
                        </View>
                      </View>

                      <Input
                        testID="input-import-card-name"
                        label="Nome do Cartão (Opcional)"
                        placeholder="Ex: Nubank, Itaú (apenas apelido)"
                        value={cardName}
                        onChangeText={setCardName}
                        maxLength={40}
                      />
                    </View>
                  )}
                </View>

                {/* Toggles Bidirecionais de Propagação de Parcelas */}
                {rawProjectedPastTotal > 0 && (
                  <TouchableOpacity
                    testID="toggle-propagate-past-installments"
                    activeOpacity={0.8}
                    onPress={() => setPropagatePastInstallments((v) => !v)}
                    style={[
                      styles.mappingToggle,
                      {
                        backgroundColor: propagatePastInstallments
                          ? isDark
                            ? 'rgba(139,92,246,0.14)'
                            : '#F5F3FF'
                          : theme.surfaceSubtle,
                        borderColor: propagatePastInstallments ? '#7C3AED' : theme.border,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '700', color: theme.textPrimary }}>
                        ⏪ Propagar parcelas anteriores
                      </Text>
                      <Text style={{ fontSize: 11, color: theme.textSecondary, marginTop: 2 }}>
                        {propagatePastInstallments
                          ? `Lança automaticamente +${rawProjectedPastTotal} parcela(s) anterior(es) para histórico`
                          : 'Não gera parcelas anteriores nos meses passados'}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 16 }}>
                      {propagatePastInstallments ? '☑️' : '⬜'}
                    </Text>
                  </TouchableOpacity>
                )}

                {rawProjectedFutureTotal > 0 && (
                  <TouchableOpacity
                    testID="toggle-propagate-future-installments"
                    activeOpacity={0.8}
                    onPress={() => setPropagateFutureInstallments((v) => !v)}
                    style={[
                      styles.mappingToggle,
                      {
                        backgroundColor: propagateFutureInstallments
                          ? isDark
                            ? 'rgba(59,130,246,0.14)'
                            : '#EFF6FF'
                          : theme.surfaceSubtle,
                        borderColor: propagateFutureInstallments ? theme.primary : theme.border,
                      },
                    ]}
                  >
                    <View style={{ flex: 1, marginRight: 8 }}>
                      <Text style={{ fontSize: 12.5, fontWeight: '700', color: theme.textPrimary }}>
                        ⏩ Propagar parcelas futuras
                      </Text>
                      <Text style={{ fontSize: 11, color: theme.textSecondary, marginTop: 2 }}>
                        {propagateFutureInstallments
                          ? `Lança automaticamente +${rawProjectedFutureTotal} parcela(s) restante(s) nos próximos meses`
                          : 'Não gera parcelas futuras nos próximos meses'}
                      </Text>
                    </View>
                    <Text style={{ fontSize: 16 }}>
                      {propagateFutureInstallments ? '☑️' : '⬜'}
                    </Text>
                  </TouchableOpacity>
                )}

                {/* Lista de Linhas */}
                <View style={{ gap: 8 }}>
                  {preview.rows.map((row) => {
                    const isError = row.status === 'ERROR';
                    const isChecked = !!selectedRows[row.rowNumber];
                    return (
                      <TouchableOpacity
                        key={row.rowNumber}
                        testID={`preview-row-${row.rowNumber}`}
                        disabled={isError}
                        onPress={() =>
                          setSelectedRows((prev) => ({
                            ...prev,
                            [row.rowNumber]: !prev[row.rowNumber],
                          }))
                        }
                        style={[
                          styles.rowCard,
                          {
                            backgroundColor: theme.surfaceSubtle,
                            borderColor: isError
                              ? '#EF4444'
                              : row.isDuplicate
                                ? '#F59E0B'
                                : isChecked
                                  ? theme.primary
                                  : theme.border,
                            opacity: isError ? 0.72 : 1,
                          },
                        ]}
                      >
                        <View style={styles.rowHeader}>
                          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
                            <Text style={{ fontSize: 15 }}>
                              {isError ? '⛔' : isChecked ? '☑️' : '⬜'}
                            </Text>
                            <View style={{ flex: 1 }}>
                              <Text
                                style={{ fontSize: 13.5, fontWeight: '700', color: theme.textPrimary }}
                                numberOfLines={1}
                              >
                                {row.description || `(Linha ${row.rowNumber} sem descrição)`}
                              </Text>
                              <Text style={{ fontSize: 11.5, color: theme.textSecondary, marginTop: 2 }}>
                                {row.date ? parseIsoToBrDate(row.date) : 'Sem data'} •{' '}
                                {getCategoryLabel(row.category)} •{' '}
                                {row.scope === RecordScope.SHARED ? 'Compartilhado' : 'Privado'}
                              </Text>
                            </View>
                          </View>
                          <Text
                            style={{
                              fontSize: 13.5,
                              fontWeight: '800',
                              color:
                                row.type === TransactionType.INCOME
                                  ? isDark
                                    ? '#34D399'
                                    : '#059669'
                                  : theme.textPrimary,
                            }}
                          >
                            {row.amount !== null ? formatCurrency(row.amount) : '--'}
                          </Text>
                        </View>

                        {row.installmentNumber && row.totalInstallments && (() => {
                          const rowPast =
                            row.projectedPastInstallments ??
                            (row.installmentNumber > 1 ? row.installmentNumber - 1 : 0);
                          const rowFuture =
                            row.projectedFutureInstallments ??
                            (row.installmentNumber < row.totalInstallments
                              ? row.totalInstallments - row.installmentNumber
                              : 0);
                          const parts: string[] = [];
                          if (propagatePastInstallments && rowPast > 0) parts.push(`+${rowPast} ant.`);
                          if (propagateFutureInstallments && rowFuture > 0) parts.push(`+${rowFuture} fut.`);
                          return (
                            <Text
                              style={{
                                fontSize: 11,
                                color: isDark ? '#60A5FA' : '#2563EB',
                                fontWeight: '700',
                                marginTop: 4,
                              }}
                            >
                              {parts.length > 0
                                ? `💳 Parcela ${row.installmentNumber}/${row.totalInstallments} (${parts.join(' • ')})`
                                : `💳 Parcela ${row.installmentNumber}/${row.totalInstallments}`}
                            </Text>
                          );
                        })()}
                        {row.isDuplicate && (
                          <Text style={{ fontSize: 11, color: '#D97706', fontWeight: '700', marginTop: 4 }}>
                            ⚠ Possível duplicata detectada (desmarcada por padrão)
                          </Text>
                        )}
                        {row.errors.length > 0 && (
                          <Text style={{ fontSize: 11, color: '#DC2626', fontWeight: '600', marginTop: 4 }}>
                            Erro: {row.errors.join(' • ')}
                          </Text>
                        )}
                      </TouchableOpacity>
                    );
                  })}
                </View>

                <View style={{ flexDirection: 'row', gap: 10, marginTop: 6 }}>
                  <Button
                    title="Voltar"
                    variant="ghost"
                    onPress={() => setStep('SOURCE')}
                    disabled={isBusy}
                    style={{ flex: 1 }}
                  />
                  <Button
                    testID="confirm-import-btn"
                    title={
                      isCommittingImport
                        ? 'Importando...'
                        : projectedInstallmentsTotal > 0
                          ? `Importar ${selectedValidRows.length} lançamento(s) (+${projectedInstallmentsTotal} parcelas)`
                          : `Importar ${selectedValidRows.length} lançamento(s)`
                    }
                    onPress={handleCommit}
                    isLoading={isCommittingImport}
                    disabled={isBusy || selectedValidRows.length === 0}
                    style={{ flex: 2 }}
                  />
                </View>
              </>
            )}

            {step === 'RESULT' && commitResult && (
              <View
                testID="import-result-card"
                style={[
                  styles.infoBox,
                  {
                    backgroundColor: isDark ? 'rgba(16,185,129,0.14)' : '#ECFDF5',
                    borderColor: '#10B981',
                    gap: 8,
                  },
                ]}
              >
                <Text style={{ fontSize: 17, fontWeight: '800', color: isDark ? '#34D399' : '#065F46' }}>
                  ✅ {commitResult.createdCount} lançamento(s) importado(s)!
                </Text>
                <Text style={{ fontSize: 13, color: theme.textPrimary }}>
                  • Compartilhados: {commitResult.sharedCount}
                </Text>
                <Text style={{ fontSize: 13, color: theme.textPrimary }}>
                  • Privados: {commitResult.privateCount}
                </Text>
                {!!commitResult.projectedPastCount && commitResult.projectedPastCount > 0 && (
                  <Text style={{ fontSize: 13, color: theme.textPrimary }}>
                    • Parcelas anteriores geradas: {commitResult.projectedPastCount}
                  </Text>
                )}
                {((commitResult.projectedFutureCount ?? commitResult.projectedInstallmentsCount ?? 0) > 0) && (
                  <Text style={{ fontSize: 13, color: theme.textPrimary }}>
                    • Parcelas futuras projetadas:{' '}
                    {commitResult.projectedFutureCount ?? commitResult.projectedInstallmentsCount}
                  </Text>
                )}
                <View style={{ marginTop: 8 }}>
                  <Button
                    testID="finish-import-btn"
                    title="Concluir e ver Extrato"
                    onPress={handleClose}
                  />
                </View>
              </View>
            )}

            {errorMsg && (
              <View
                testID="import-error-banner"
                style={[
                  styles.errorBox,
                  {
                    backgroundColor: isDark ? 'rgba(239,68,68,0.16)' : '#FEF2F2',
                    borderColor: '#EF4444',
                  },
                ]}
              >
                <Text style={{ fontSize: 12.5, fontWeight: '600', color: isDark ? '#FCA5A5' : '#991B1B' }}>
                  {errorMsg}
                </Text>
              </View>
            )}
          </ScrollView>
        </SafeAreaView>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.6)',
    justifyContent: 'flex-end',
  },
  sheet: {
    borderTopLeftRadius: 24,
    borderTopRightRadius: 24,
    maxHeight: '92%',
    borderTopWidth: 1,
  },
  handleWrap: {
    alignItems: 'center',
    paddingTop: 10,
    paddingBottom: 4,
  },
  handle: {
    width: 40,
    height: 5,
    borderRadius: 3,
  },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: 20,
    paddingVertical: 12,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  title: {
    fontSize: 18,
    fontWeight: '800',
  },
  subtitle: {
    fontSize: 12,
    marginTop: 2,
  },
  content: {
    padding: 20,
    gap: 12,
    paddingBottom: 34,
  },
  segmented: {
    flexDirection: 'row',
    borderRadius: 12,
    padding: 4,
    borderWidth: 1,
    gap: 4,
  },
  segmentBtn: {
    flex: 1,
    paddingVertical: 10,
    borderRadius: 9,
    alignItems: 'center',
  },
  label: {
    fontSize: 12,
    fontWeight: '600',
    marginBottom: 6,
  },
  chip: {
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 10,
    borderWidth: 1,
  },
  infoBox: {
    padding: 14,
    borderRadius: 14,
    borderWidth: 1,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
  statPill: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
  },
  mappingToggle: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  rowCard: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  errorBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
});
