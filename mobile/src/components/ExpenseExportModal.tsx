import React, { useState } from 'react';
import {
  Modal,
  SafeAreaView,
  ScrollView,
  StyleSheet,
  Text,
  TouchableOpacity,
  View,
  Linking,
  ActivityIndicator,
} from 'react-native';
import { useTheme } from '../theme/ThemeContext';
import { Button } from './Button';
import { Input } from './Input';
import { useExpenseSpreadsheet } from '../hooks/useExpenses';
import { useGoogleSheetsAuth } from '../hooks/useGoogleSheetsAuth';
import { ExportGoogleSheetsResponseDto } from '../../../packages/shared/src';

interface ExpenseExportModalProps {
  visible: boolean;
  onClose: () => void;
  periodLabel: string;
  filters: {
    month?: string;
    startDate?: string;
    endDate?: string;
    scope?: 'ALL' | 'PRIVATE' | 'SHARED';
    type?: 'ALL' | 'EXPENSE' | 'INCOME';
  };
}

export function ExpenseExportModal({
  visible,
  onClose,
  periodLabel,
  filters,
}: ExpenseExportModalProps) {
  const { theme, isDark } = useTheme();
  const {
    exportSpreadsheetFile,
    isExportingFile,
    exportToGoogleSheets,
    isExportingGoogleSheets,
  } = useExpenseSpreadsheet();

  const [sheetTitle, setSheetTitle] = useState('');
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(
    null,
  );
  const [googleResult, setGoogleResult] = useState<ExportGoogleSheetsResponseDto | null>(null);
  const [needsGoogleReauth, setNeedsGoogleReauth] = useState(false);

  const { authorizeGoogleSheets, isAuthorizing, statusMessage: authMsg } = useGoogleSheetsAuth(() => {
    setNeedsGoogleReauth(false);
    setFeedback({
      type: 'success',
      message: 'Google Planilhas autorizado! Agora clique em "Exportar para Google Planilhas".',
    });
  });

  const isBusy = isExportingFile || isExportingGoogleSheets || isAuthorizing;

  const resetAndClose = () => {
    if (isBusy) return;
    setFeedback(null);
    setGoogleResult(null);
    setNeedsGoogleReauth(false);
    onClose();
  };

  const handleDownload = async (format: 'xlsx' | 'csv') => {
    if (isBusy) return;
    setFeedback(null);
    setGoogleResult(null);
    setNeedsGoogleReauth(false);

    try {
      const res = await exportSpreadsheetFile({
        format,
        ...filters,
      });
      setFeedback({
        type: 'success',
        message: `Planilha "${res.fileName}" exportada com sucesso!`,
      });
    } catch (err: any) {
      const msg =
        err?.response?.data?.message || err?.message || 'Não foi possível exportar a planilha.';
      setFeedback({
        type: 'error',
        message: Array.isArray(msg) ? msg[0] : msg,
      });
    }
  };

  const handleExportGoogleSheets = async () => {
    if (isBusy) return;
    setFeedback(null);
    setGoogleResult(null);
    setNeedsGoogleReauth(false);

    try {
      const res = await exportToGoogleSheets({
        title: sheetTitle.trim() || undefined,
        ...filters,
      });
      setGoogleResult(res);
      setFeedback({
        type: 'success',
        message: `Planilha "${res.title}" criada com ${res.exportedCount} lançamento(s) no Google Planilhas!`,
      });
    } catch (err: any) {
      const code = err?.response?.data?.code;
      const msg =
        err?.response?.data?.message ||
        err?.message ||
        'Não foi possível exportar para o Google Planilhas.';

      if (code === 'GOOGLE_SHEETS_REAUTH_REQUIRED' || code === 'GOOGLE_NOT_CONNECTED') {
        setNeedsGoogleReauth(true);
      }

      setFeedback({
        type: 'error',
        message: Array.isArray(msg) ? msg[0] : msg,
      });
    }
  };

  const scopeLabel =
    filters.scope === 'SHARED'
      ? 'Compartilhados'
      : filters.scope === 'PRIVATE'
        ? 'Meus Privados'
        : 'Todos (seus privados + compartilhados)';

  return (
    <Modal
      visible={visible}
      animationType="slide"
      transparent
      onRequestClose={resetAndClose}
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
                Exportar Lançamentos
              </Text>
              <Text style={[styles.subtitle, { color: theme.textSecondary }]}>
                Período: {periodLabel} • Escopo: {scopeLabel}
              </Text>
            </View>
            <TouchableOpacity
              testID="close-export-modal-btn"
              onPress={resetAndClose}
              disabled={isBusy}
              style={{ padding: 6 }}
            >
              <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 15 }}>
                Fechar
              </Text>
            </TouchableOpacity>
          </View>

          <ScrollView
            contentContainerStyle={styles.content}
            showsVerticalScrollIndicator={false}
          >
            {/* Aviso de Privacidade */}
            <View
              style={[
                styles.privacyBox,
                {
                  backgroundColor: isDark ? 'rgba(59,130,246,0.12)' : '#EFF6FF',
                  borderColor: isDark ? 'rgba(59,130,246,0.3)' : '#BFDBFE',
                },
              ]}
            >
              <Text style={[styles.privacyText, { color: theme.textPrimary }]}>
                🛡️ <Text style={{ fontWeight: '700' }}>Privacidade garantida:</Text> gastos privados do seu parceiro nunca são incluídos em arquivos ou planilhas exportadas.
              </Text>
            </View>

            {/* Excel (.xlsx) */}
            <TouchableOpacity
              testID="export-xlsx-btn"
              disabled={isBusy}
              onPress={() => handleDownload('xlsx')}
              activeOpacity={0.8}
              style={[
                styles.optionCard,
                {
                  backgroundColor: theme.surfaceSubtle,
                  borderColor: theme.border,
                  opacity: isBusy ? 0.65 : 1,
                },
              ]}
            >
              <Text style={styles.optionIcon}>📊</Text>
              <View style={{ flex: 1 }}>
                <Text style={[styles.optionTitle, { color: theme.textPrimary }]}>
                  Planilha Excel (.xlsx)
                </Text>
                <Text style={[styles.optionDesc, { color: theme.textSecondary }]}>
                  Arquivo formatado com abas Lançamentos e Resumo, compatível com Excel e Google Planilhas.
                </Text>
              </View>
              {isExportingFile ? (
                <ActivityIndicator size="small" color={theme.primary} />
              ) : (
                <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 13 }}>
                  Baixar
                </Text>
              )}
            </TouchableOpacity>

            {/* CSV (.csv) */}
            <TouchableOpacity
              testID="export-csv-btn"
              disabled={isBusy}
              onPress={() => handleDownload('csv')}
              activeOpacity={0.8}
              style={[
                styles.optionCard,
                {
                  backgroundColor: theme.surfaceSubtle,
                  borderColor: theme.border,
                  opacity: isBusy ? 0.65 : 1,
                },
              ]}
            >
              <Text style={styles.optionIcon}>📄</Text>
              <View style={{ flex: 1 }}>
                <Text style={[styles.optionTitle, { color: theme.textPrimary }]}>
                  Arquivo CSV (.csv)
                </Text>
                <Text style={[styles.optionDesc, { color: theme.textSecondary }]}>
                  Texto UTF-8 separado por ponto e vírgula, ideal para Excel Brasil e importação rápida.
                </Text>
              </View>
              <Text style={{ color: theme.primary, fontWeight: '800', fontSize: 13 }}>
                Baixar
              </Text>
            </TouchableOpacity>

            {/* Google Planilhas */}
            <View
              style={[
                styles.googleCard,
                {
                  backgroundColor: theme.surfaceSubtle,
                  borderColor: theme.border,
                },
              ]}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                <Text style={styles.optionIcon}>📗</Text>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.optionTitle, { color: theme.textPrimary }]}>
                    Google Planilhas (Direto no Drive)
                  </Text>
                  <Text style={[styles.optionDesc, { color: theme.textSecondary }]}>
                    Cria automaticamente uma planilha formatada na sua conta Google.
                  </Text>
                </View>
              </View>

              <Input
                label="Título da planilha (opcional)"
                placeholder={`Nexo Finanças — ${periodLabel}`}
                value={sheetTitle}
                onChangeText={setSheetTitle}
              />

              <Button
                testID="export-gsheets-btn"
                title={
                  isExportingGoogleSheets
                    ? 'Exportando para Google Planilhas...'
                    : 'Exportar para Google Planilhas'
                }
                onPress={handleExportGoogleSheets}
                isLoading={isExportingGoogleSheets}
                disabled={isBusy}
              />

              {needsGoogleReauth && (
                <View style={{ marginTop: 10 }}>
                  <Button
                    testID="authorize-gsheets-export-btn"
                    title={
                      isAuthorizing
                        ? 'Autorizando Google Planilhas...'
                        : 'Autorizar Google Planilhas'
                    }
                    variant="secondary"
                    onPress={authorizeGoogleSheets}
                    isLoading={isAuthorizing}
                  />
                </View>
              )}

              {authMsg && (
                <Text style={{ fontSize: 12, color: theme.textSecondary, marginTop: 8 }}>
                  {authMsg}
                </Text>
              )}
            </View>

            {/* Feedback & Link Result */}
            {feedback && (
              <View
                testID="export-feedback-banner"
                style={[
                  styles.feedbackBox,
                  {
                    backgroundColor:
                      feedback.type === 'success'
                        ? isDark
                          ? 'rgba(16,185,129,0.16)'
                          : '#ECFDF5'
                        : isDark
                          ? 'rgba(239,68,68,0.16)'
                          : '#FEF2F2',
                    borderColor:
                      feedback.type === 'success' ? '#10B981' : '#EF4444',
                  },
                ]}
              >
                <Text
                  style={{
                    fontSize: 13,
                    fontWeight: '600',
                    color:
                      feedback.type === 'success'
                        ? isDark
                          ? '#34D399'
                          : '#065F46'
                        : isDark
                          ? '#FCA5A5'
                          : '#991B1B',
                  }}
                >
                  {feedback.message}
                </Text>

                {googleResult?.spreadsheetUrl && (
                  <TouchableOpacity
                    testID="open-exported-gsheet-link"
                    onPress={() => Linking.openURL(googleResult.spreadsheetUrl)}
                    style={{ marginTop: 8 }}
                  >
                    <Text
                      style={{
                        color: theme.primary,
                        fontWeight: '700',
                        fontSize: 13,
                        textDecorationLine: 'underline',
                      }}
                    >
                      Abrir planilha no Google Planilhas ↗
                    </Text>
                  </TouchableOpacity>
                )}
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
    maxHeight: '90%',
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
    paddingBottom: 32,
  },
  privacyBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
  privacyText: {
    fontSize: 12,
    lineHeight: 17,
  },
  optionCard: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 12,
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  googleCard: {
    padding: 14,
    borderRadius: 16,
    borderWidth: 1,
  },
  optionIcon: {
    fontSize: 24,
  },
  optionTitle: {
    fontSize: 14.5,
    fontWeight: '700',
  },
  optionDesc: {
    fontSize: 12,
    marginTop: 2,
    lineHeight: 16,
  },
  feedbackBox: {
    padding: 12,
    borderRadius: 12,
    borderWidth: 1,
  },
});
