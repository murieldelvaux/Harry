import { test, expect } from '@playwright/test';
import { setupMockApi } from './helpers/mockApi';

test.describe('Financeiro & Lançamentos (Expenses)', () => {
  test.beforeEach(async ({ page }) => {
    await setupMockApi(page);
    await page.goto('/expenses');
    await page.waitForLoadState('networkidle');
  });

  test('deve renderizar o extrato e os cards de resumo financeiro', async ({ page }) => {
    await expect(page.getByText('Financeiro & Extrato').first()).toBeVisible();
    await expect(page.getByText(/Meu Saldo Individual/i).first()).toBeVisible();
    await expect(page.getByText(/Meus Ganhos/i).first()).toBeVisible();
    await expect(page.getByText(/Meus Gastos Reais/i).first()).toBeVisible();
    await expect(page.getByText(/Seus Gastos Privados/i).first()).toBeVisible();
    await expect(page.getByText(/Sua Cota da Casa/i).first()).toBeVisible();
  });

  test('deve filtrar lançamentos por Tipo (Gastos / Ganhos)', async ({ page }) => {
    // Inicialmente exibe gastos e ganhos
    await expect(page.getByText('Supermercado Mensal').first()).toBeVisible();
    await expect(page.getByText('Salário Mensal').first()).toBeVisible();

    // Filtra apenas Gastos
    await page.getByText(/Gastos/i).first().click();
    await expect(page.getByText('Supermercado Mensal').first()).toBeVisible();

    // Filtra apenas Ganhos
    await page.getByText(/Ganhos/i).first().click();
    await expect(page.getByText('Salário Mensal').first()).toBeVisible();
  });

  test('deve filtrar lançamentos por Escopo (Compartilhados / Meus Privados)', async ({ page }) => {
    await page.getByText(/Compartilhados/i).first().click();
    await expect(page.getByText('Supermercado Mensal').first()).toBeVisible();

    await page.getByText(/Meus Privados/i).first().click();
    await expect(page.getByText('Curso Online').first()).toBeVisible();
  });

  test('deve abrir modal e registrar um novo Gasto com sucesso', async ({ page }) => {
    // Clica no botão de novo lançamento
    await page.locator("text=+ Novo Lançamento").or(page.locator("text=Novo Lançamento")).first().click();

    // Modal visível
    await expect(page.getByText(/Novo Gasto \(Saída\)/i).first()).toBeVisible();

    // Preenche descrição e valor
    await page.locator("input[placeholder*='Supermercado']:visible").fill('Jantar no Restaurante');
    await page.locator("input[placeholder*='0,00']:visible").fill('220.00');

    // Seleciona categoria Restaurante
    await page.getByText(/Restaurante/i).first().click();

    // Submete
    await page.getByText('Salvar Gasto').first().click();

    // Lançamento deve aparecer na lista
    await expect(page.getByText('Jantar no Restaurante').first()).toBeVisible();
  });

  test('deve abrir modal e registrar um novo Ganho (Entrada) com sucesso', async ({ page }) => {
    await page.locator("text=+ Novo Lançamento").or(page.locator("text=Novo Lançamento")).first().click();

    // Alterna para Ganho (Entrada)
    await page.getByText(/Ganho \(Entrada\)/i).first().click();
    await expect(page.getByText(/Novo Ganho \(Entrada\)/i).first()).toBeVisible();

    // O placeholder de descrição muda para 'Salário do mês'
    await page.locator("input[placeholder*='Salário']:visible").or(page.locator("input[placeholder*='Supermercado']:visible")).first().fill('Projeto Freelance');
    await page.locator("input[placeholder*='0,00']:visible").fill('1800.00');

    await page.getByText('Salvar Ganho').first().click();

    await expect(page.getByText('Projeto Freelance').first()).toBeVisible();
  });

  test('deve permitir excluir um lançamento com diálogo de confirmação', async ({ page }) => {
    await expect(page.getByText('Supermercado Mensal').first()).toBeVisible();

    // Configura o handler para aceitar o window.confirm
    page.once('dialog', async (dialog) => {
      await dialog.accept();
    });

    // Clica no botão de lixeira do primeiro item
    await page.locator('text=🗑️').first().click();

    // Item não deve mais estar visível
    await expect(page.getByText('Supermercado Mensal')).not.toBeVisible();
  });

  test('deve lançar gasto parcelado e exibir parcelas nos meses seguintes', async ({ page }) => {
    // Abre modal de criação
    await page.locator("text=+ Novo Lançamento").or(page.locator("text=Novo Lançamento")).first().click();
    await expect(page.getByText(/Novo Gasto \(Saída\)/i).first()).toBeVisible();

    // Preenche descrição e valor total
    await page.locator("input[placeholder*='Supermercado']:visible").fill('Smartphone Novo');
    await page.locator("input[placeholder*='0,00']:visible").fill('900.00');

    // Clica no toggle de Compra Parcelada
    await page.getByTestId('toggle-installment-btn').click();
    await expect(page.getByText(/Número de Parcelas/i).first()).toBeVisible();

    // Seleciona 3 parcelas
    await page.getByTestId('installment-chip-3').click();

    // Verifica prévia do cálculo da simulação: 3 parcelas de R$ 300,00
    await expect(page.getByTestId('installment-preview-box')).toBeVisible();
    await expect(page.getByText(/3 parcelas de R\$\s*300,00/i).first()).toBeVisible();

    // Salva o gasto parcelado
    await page.getByText('Salvar Gasto').first().click();

    // Mês 1 (Atual): Deve exibir a parcela 1/3
    await expect(page.getByText(/Smartphone Novo/i).first()).toBeVisible();
    await expect(page.getByText(/1\/3/).first()).toBeVisible();

    // Navega para o próximo mês
    await page.getByTestId('next-month-btn').click();

    // Mês 2: Deve exibir a parcela 2/3
    await expect(page.getByText(/Smartphone Novo/i).first()).toBeVisible();
    await expect(page.getByText(/2\/3/).first()).toBeVisible();

    // Navega para o próximo mês
    await page.getByTestId('next-month-btn').click();

    // Mês 3: Deve exibir a parcela 3/3
    await expect(page.getByText(/Smartphone Novo/i).first()).toBeVisible();
    await expect(page.getByText(/3\/3/).first()).toBeVisible();
  });

  test('deve permitir editar um gasto existente para torná-lo parcelado', async ({ page }) => {
    // Localiza e clica para editar o primeiro item ("Supermercado Mensal")
    await page.locator('text=✏️').first().click();
    await expect(page.getByText(/Editar Gasto/i).first()).toBeVisible();

    // Clica no toggle de Compra Parcelada na edição
    await page.getByTestId('edit-toggle-installment-btn').click();
    await expect(page.getByTestId('edit-installment-chip-2')).toBeVisible();

    // Seleciona 2 parcelas
    await page.getByTestId('edit-installment-chip-2').click();
    await expect(page.getByTestId('edit-installment-preview-box')).toBeVisible();

    // Salva a alteração
    await page.getByText('Salvar Alterações').first().click();

    // Deve agora exibir a badge de parcela 1/2 no mês atual
    await expect(page.getByText(/1\/2/).first()).toBeVisible();

    // Navega para o próximo mês e verifica a parcela 2/2
    await page.getByTestId('next-month-btn').click();
    await expect(page.getByText(/2\/2/).first()).toBeVisible();
  });

  test('não deve decrementar a data no calendário ao editar ou selecionar dia X', async ({ page }) => {
    // Abre modal de criação
    await page.locator("text=+ Novo Lançamento").or(page.locator("text=Novo Lançamento")).first().click();
    await expect(page.getByText(/Novo Gasto \(Saída\)/i).first()).toBeVisible();

    await page.locator("input[placeholder*='Supermercado']:visible").fill('Compra Teste Data');
    await page.locator("input[placeholder*='0,00']:visible").fill('150.00');

    // Abre o date picker de criação
    await page.getByTestId('expense-create-date-picker').click();
    await expect(page.getByTestId('expense-create-date-picker-modal')).toBeVisible();

    // Clica no dia 15
    await page.getByTestId('expense-create-date-picker-day-15').click();
    await page.getByText('Confirmar').click();

    // Salva o gasto
    await page.getByText('Salvar Gasto').first().click();

    // Card deve exibir dia 15 (e não 14)
    await expect(page.getByText('Compra Teste Data').first()).toBeVisible();
    await expect(page.getByText(/15 de/i).first()).toBeVisible();

    // Abre modal de edição
    await page.locator('text=✏️').first().click();
    await expect(page.getByText(/Editar Gasto/i).first()).toBeVisible();

    // Abre date picker de edição para checar se o dia 15 segue selecionado
    await page.getByTestId('expense-edit-date-picker').click();
    await expect(page.getByTestId('expense-edit-date-picker-modal')).toBeVisible();
    await expect(page.getByText(/15\/\d{2}\/\d{4}/).first()).toBeVisible();
    await page.getByText('Confirmar').click();

    // Salva sem alterar a data
    await page.getByText('Salvar Alterações').first().click();

    // Card deve continuar exibindo dia 15 (não deve decrementar para 14)
    await expect(page.getByText(/15 de/i).first()).toBeVisible();

    // Abre e salva uma segunda vez para garantir estabilidade idempotente
    await page.locator('text=✏️').first().click();
    await expect(page.getByText(/Editar Gasto/i).first()).toBeVisible();
    await page.getByText('Salvar Alterações').first().click();
    await expect(page.getByText(/15 de/i).first()).toBeVisible();
  });

  test('deve exportar gastos para Excel (.xlsx), CSV (.csv) e Google Planilhas', async ({ page }) => {
    await page.getByTestId('open-export-modal-btn').click();
    await expect(page.getByText('Exportar Lançamentos').first()).toBeVisible();

    const xlsxDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-xlsx-btn').click();
    const xlsxDownload = await xlsxDownloadPromise;
    expect(xlsxDownload.suggestedFilename()).toContain('.xlsx');

    const csvDownloadPromise = page.waitForEvent('download');
    await page.getByTestId('export-csv-btn').click();
    const csvDownload = await csvDownloadPromise;
    expect(csvDownload.suggestedFilename()).toContain('.csv');

    await page.getByTestId('export-gsheets-btn').click();
    await expect(page.getByTestId('open-exported-gsheet-link')).toBeVisible();
  });

  test('deve exibir ação de autorização quando Google Planilhas exigir novo escopo OAuth', async ({ page }) => {
    await setupMockApi(page, { googleSheetsReauthRequired: true });
    await page.goto('/expenses');
    await page.waitForLoadState('networkidle');

    await page.getByTestId('open-export-modal-btn').click();
    await page.getByTestId('export-gsheets-btn').click();

    await expect(page.getByTestId('authorize-gsheets-export-btn')).toBeVisible();
  });

  test('deve baixar modelo e importar arquivo com pré-visualização, alerta de duplicata e commit', async ({ page }) => {
    await page.getByTestId('open-import-modal-btn').click();
    await expect(page.getByText('Importar Planilha').first()).toBeVisible();

    const templatePromise = page.waitForEvent('download');
    await page.getByTestId('download-template-btn').click();
    const templateDownload = await templatePromise;
    expect(templateDownload.suggestedFilename()).toBe('nexo-modelo-gastos.xlsx');

    await page.getByTestId('import-file-input').setInputFiles({
      name: 'gastos-teste.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Data;Descrição;Valor\n09/12/2026;Padaria Importada;34,50'),
    });

    await expect(page.getByText('Revisar Lançamentos').first()).toBeVisible();
    await expect(page.getByText('Padaria Importada').first()).toBeVisible();
    await expect(page.getByText('Lojas Edmil (09/10)').first()).toBeVisible();
    await expect(page.getByText(/Parcela 9\/10 \(\+8 ant\. • \+1 fut\.\)/i).first()).toBeVisible();
    await expect(page.getByText(/Possível duplicata detectada/i).first()).toBeVisible();
    await expect(page.getByText(/Válidos: 2/i).first()).toBeVisible();

    await page.getByTestId('confirm-import-btn').click();
    await expect(page.getByTestId('import-result-card')).toBeVisible();
    await expect(page.getByText(/Parcelas anteriores geradas: 8/i).first()).toBeVisible();
    await expect(page.getByText(/Parcelas futuras projetadas: 1/i).first()).toBeVisible();
    await page.getByTestId('finish-import-btn').click();

    await expect(page.getByText('Padaria Importada').first()).toBeVisible();
    await expect(page.getByText('Lojas Edmil (09/10)').first()).toBeVisible();

    // Avança para o mês seguinte e confirma que a parcela 10/10 foi propagada
    await page.getByTestId('next-month-btn').click();
    await expect(page.getByText('Lojas Edmil (10/10)').first()).toBeVisible();
  });

  test('deve importar gastos a partir de link do Google Planilhas com pré-visualização', async ({ page }) => {
    await page.getByTestId('open-import-modal-btn').click();
    await page.getByTestId('import-source-gsheets-tab').click();

    await page
      .getByTestId('gsheets-url-input')
      .fill('https://docs.google.com/spreadsheets/d/1BxiMVs0XRA5nFMdKvBdBZjgmUUqptlbs74OgvE2upms/edit');
    await page.getByTestId('preview-gsheets-btn').click();

    await expect(page.getByText('Farmácia Google Sheets').first()).toBeVisible();
    await page.getByTestId('confirm-import-btn').click();
    await expect(page.getByTestId('import-result-card')).toBeVisible();
    await page.getByTestId('finish-import-btn').click();

    await expect(page.getByText('Farmácia Google Sheets').first()).toBeVisible();
  });

  test('deve lançar gasto avulso no cartão de crédito para o próximo mês (M + 1) com badge e data da compra', async ({ page }) => {
    await page.locator("text=+ Novo Lançamento").or(page.locator("text=Novo Lançamento")).first().click();

    await page.locator("input[placeholder*='Supermercado']:visible").fill('Jantar Cartão Nubank');
    await page.locator("input[placeholder*='0,00']:visible").fill('150.00');

    await page.getByTestId('payment-method-credit-card').click();
    await expect(page.getByTestId('billing-month-label')).toBeVisible();
    await page.getByTestId('input-card-name').fill('Nubank');

    await page.getByText('Salvar Gasto').first().click();

    // Não deve aparecer na lista do mês atual (pois entrou na fatura M + 1)
    await expect(page.getByText('Jantar Cartão Nubank')).toHaveCount(0);

    // Avança para o mês seguinte (M + 1) e valida exibição com badge do cartão e data da compra
    await page.getByTestId('next-month-btn').click();
    await expect(page.getByText('Jantar Cartão Nubank').first()).toBeVisible();
    await expect(page.getByText('💳 Nubank').first()).toBeVisible();
    await expect(page.getByText(/Compra:/i).first()).toBeVisible();
  });

  test('deve importar fatura de cartão de crédito com propagação bidirecional (passadas e futuras) entre meses', async ({ page }) => {
    await page.getByTestId('open-import-modal-btn').click();
    await page.getByTestId('import-file-input').setInputFiles({
      name: 'fatura-novembro.csv',
      mimeType: 'text/csv',
      buffer: Buffer.from('Data;Descrição;Valor\n15/11/2026;Lojas Edmil (09/10);120,00'),
    });

    await expect(page.getByText('Revisar Lançamentos').first()).toBeVisible();
    await page.getByTestId('toggle-credit-card-bill').click();
    await expect(page.getByTestId('import-billing-month-label')).toBeVisible();
    await page.getByTestId('input-import-card-name').fill('Nubank');

    await expect(page.getByTestId('toggle-propagate-past-installments')).toBeVisible();
    await expect(page.getByTestId('toggle-propagate-future-installments')).toBeVisible();

    await page.getByTestId('confirm-import-btn').click();
    await expect(page.getByTestId('import-result-card')).toBeVisible();
    await expect(page.getByText(/Parcelas anteriores geradas: 8/i).first()).toBeVisible();
    await expect(page.getByText(/Parcelas futuras projetadas: 1/i).first()).toBeVisible();
    await page.getByTestId('finish-import-btn').click();

    // Parcela 09/10 no mês da fatura com badge Nubank
    await expect(page.getByText('Lojas Edmil (09/10)').first()).toBeVisible();
    await expect(page.getByText('💳 Nubank').first()).toBeVisible();

    // Avança 1 mês -> parcela 10/10
    await page.getByTestId('next-month-btn').click();
    await expect(page.getByText('Lojas Edmil (10/10)').first()).toBeVisible();

    // Volta 2 meses (para o mês anterior ao pagamento) -> parcela 08/10
    await page.getByTestId('prev-month-btn').click();
    await page.getByTestId('prev-month-btn').click();
    await expect(page.getByText('Lojas Edmil (08/10)').first()).toBeVisible();
  });
});
