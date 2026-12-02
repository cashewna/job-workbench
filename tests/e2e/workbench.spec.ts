import { expect, test } from '@playwright/test';

const FRONTEND_URL: string = process.env.E2E_FRONTEND_URL || 'http://127.0.0.1:5173/?api=http://127.0.0.1:4325';
const EXPECTED_RUNTIME: string = process.env.E2E_RUNTIME || '';

const TINY_PNG: Buffer = Buffer.from(
  '89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489' +
    '0000000d49444154789c6360606060000000050001a5f645400000000049454e44ae426082',
  'hex',
);

test.describe.serial('job-workbench cross-stack parity', () => {
  test('1. loads seeded catalog, KPIs, filters, and sort', async ({ page }) => {
    await page.goto(FRONTEND_URL);

    if (EXPECTED_RUNTIME) {
      await expect(page.getByTestId('runtime-badge')).toHaveText(EXPECTED_RUNTIME);
    } else {
      await expect(page.getByTestId('runtime-badge')).not.toHaveText(/connecting|offline/);
    }

    await expect(page.getByTestId('kpi-total')).toHaveText('500');
    await expect(page.getByTestId('job-card')).toHaveCount(50);
    await expect(page.getByTestId('btn-load-more')).toBeVisible();

    await page.getByTestId('filter-sector-Other').click();
    await expect(page.getByTestId('filter-sector-Other')).toHaveClass(/btn-active/);

    await page.getByTestId('filter-sector-Tech').click();
    await expect(page.getByTestId('filter-sector-Tech')).toHaveClass(/btn-active/);

    const themeToggle = page.getByTestId('theme-toggle');
    const role = await themeToggle.getAttribute('role');
    if (role === 'radiogroup') {
      await page.getByTestId('theme-option-ayu-light').click();
      await expect(page.getByTestId('theme-option-ayu-light')).toHaveAttribute('aria-checked', 'true');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'ayu-light');

      await page.getByTestId('theme-option-ayu-mirage').click();
      await expect(page.getByTestId('theme-option-ayu-mirage')).toHaveAttribute('aria-checked', 'true');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'ayu-mirage');

      await page.getByTestId('theme-option-ayu-dark').click();
      await expect(page.getByTestId('theme-option-ayu-dark')).toHaveAttribute('aria-checked', 'true');
      await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
      await expect(page.locator('html')).toHaveAttribute('data-palette', 'ayu-dark');
    } else {
      await expect(themeToggle).toHaveAttribute('role', 'switch');
      const initialChecked = await themeToggle.getAttribute('aria-checked');
      expect(initialChecked === 'true' || initialChecked === 'false').toBe(true);
      const initialTheme = initialChecked === 'true' ? 'dark' : 'light';
      const flippedTheme = initialChecked === 'true' ? 'light' : 'dark';
      const flippedChecked = initialChecked === 'true' ? 'false' : 'true';
      await expect(page.locator('html')).toHaveAttribute('data-theme', initialTheme);
      await themeToggle.click();
      await expect(themeToggle).toHaveAttribute('aria-checked', flippedChecked);
      await expect(page.locator('html')).toHaveAttribute('data-theme', flippedTheme);
      await themeToggle.click();
      await expect(themeToggle).toHaveAttribute('aria-checked', initialChecked!);
      await expect(page.locator('html')).toHaveAttribute('data-theme', initialTheme);
    }

    await page.getByTestId('filter-hills').click();
    await page.getByTestId('filter-sort').selectOption('fit');
    await page.getByTestId('filter-search').fill('Developer');

    const filteredCount = await page.getByTestId('job-card').count();
    expect(filteredCount).toBeGreaterThan(0);

    await page.getByTestId('btn-reset-filters').click();
    await expect(page.getByTestId('job-card')).toHaveCount(50);
  });

  test('2. persists triage transitions across full page reload', async ({ page }) => {
    await page.goto(FRONTEND_URL);
    const firstCard = page.getByTestId('job-card').first();
    const jobId = await firstCard.getAttribute('data-job-id');
    expect(jobId).toBeTruthy();

    const targetCard = page.locator(`[data-testid="job-card"][data-job-id="${jobId}"]`);
    await targetCard.getByTestId('triage-Saved').click();
    await expect(targetCard.getByTestId('triage-Saved')).toHaveAttribute('aria-pressed', 'true');

    await page.reload();
    const reloadedCard = page.locator(`[data-testid="job-card"][data-job-id="${jobId}"]`);
    await expect(reloadedCard.getByTestId('triage-Saved')).toHaveAttribute('aria-pressed', 'true');

    await reloadedCard.getByTestId('triage-Skip').click();
    await expect(reloadedCard).toHaveClass(/is-skipped/);

    await page.reload();
    await page.getByTestId('filter-triage-Skip').click();
    const reloadedSkipped = page.locator(`[data-testid="job-card"][data-job-id="${jobId}"]`);
    await expect(reloadedSkipped.getByTestId('triage-Skip')).toHaveAttribute('aria-pressed', 'true');
    await expect(reloadedSkipped).toHaveClass(/is-skipped/);

    await reloadedSkipped.getByTestId('triage-Todo').click();
    await page.getByTestId('filter-triage-all').click();
    const restored = page.locator(`[data-testid="job-card"][data-job-id="${jobId}"]`);
    await expect(restored.getByTestId('triage-Todo')).toHaveAttribute('aria-pressed', 'true');
  });

  test('3. supports SEEK lookup, job creation, and 409 DUPLICATE_JOB rejection', async ({ page }) => {
    await page.goto(FRONTEND_URL);
    await expect(page.getByTestId('kpi-total')).toHaveText('500');

    await page.getByTestId('btn-open-add-job').click();
    const modal = page.getByTestId('modal-add-job');
    await expect(modal).toBeVisible();

    await modal.getByTestId('add-url').fill('https://www.seek.com.au/job/97001122');
    await modal.getByTestId('btn-lookup-url').click();

    await expect(modal.getByTestId('lookup-status')).toContainText('MockCloud Pty Ltd');
    await expect(modal.getByTestId('add-company')).toHaveValue('MockCloud Pty Ltd');
    await expect(modal.getByTestId('add-role')).toHaveValue('Graduate Cloud Support Engineer');

    await modal.getByTestId('btn-submit-add-job').click();
    await expect(modal).toBeHidden();
    await expect(page.getByTestId('kpi-total')).toHaveText('501');

    // Duplicate check
    await page.getByTestId('btn-open-add-job').click();
    await expect(modal).toBeVisible();
    await modal.getByTestId('add-url').fill('https://www.seek.com.au/job/97001122');
    await modal.getByTestId('add-company').fill('MockCloud Pty Ltd');
    await modal.getByTestId('add-role').fill('Graduate Cloud Support Engineer');
    await modal.getByTestId('btn-submit-add-job').click();

    await expect(modal.getByTestId('add-job-error')).toContainText('DUPLICATE_JOB');
    await modal.getByRole('button', { name: 'Cancel' }).click();
    await expect(modal).toBeHidden();
  });

  test('4. logs application with PNG evidence and compiles Workforce Australia Typst PDF', async ({ page }) => {
    await page.goto(FRONTEND_URL);

    await page.getByTestId('filter-search').fill('MockCloud');
    const mockCloudCard = page.getByTestId('job-card').filter({ hasText: 'MockCloud Pty Ltd' }).first();
    await expect(mockCloudCard).toBeVisible();

    await mockCloudCard.getByTestId('btn-log-apply').click();
    const applyModal = page.getByTestId('modal-apply');
    await expect(applyModal).toBeVisible();
    await expect(applyModal.getByTestId('apply-company')).toHaveValue('MockCloud Pty Ltd');

    await applyModal.getByTestId('apply-notes').fill('Submitted via Playwright E2E test');
    await applyModal.getByTestId('apply-evidence-files').setInputFiles({
      name: 'seek-confirmation.png',
      mimeType: 'image/png',
      buffer: TINY_PNG,
    });
    await applyModal.getByTestId('btn-submit-apply').click();

    await expect(applyModal.getByTestId('apply-result')).toContainText('1 evidence file(s)');
    await applyModal.getByRole('button', { name: 'Close' }).first().click();
    await expect(applyModal).toBeHidden();

    // Open Effort Report modal and verify row + evidence + Typst PDF compilation
    await page.getByTestId('btn-open-effort').click();
    const effortModal = page.getByTestId('modal-effort');
    await expect(effortModal).toBeVisible();

    const today = new Date().toISOString().slice(0, 10);
    await effortModal.getByTestId('effort-from').fill('2026-01-01');
    await effortModal.getByTestId('effort-to').fill(today > '2026-12-31' ? today : '2026-12-31');
    await effortModal.getByTestId('btn-refresh-effort').click();

    const mockRow = effortModal.getByTestId('effort-row').filter({ hasText: 'MockCloud Pty Ltd' }).first();
    await expect(mockRow).toBeVisible();
    const evLink = mockRow.getByTestId('effort-evidence-link').first();
    await expect(evLink).toContainText('seek-confirmation.png');

    const evHref = await evLink.getAttribute('href');
    if (!evHref) throw new Error('Expected evidence link href');
    const evRes = await page.request.get(evHref);
    expect(evRes.status()).toBe(200);
    const evBytes = await evRes.body();
    expect(evBytes.subarray(0, 4).toString('hex')).toBe('89504e47');

    await effortModal.getByTestId('btn-compile-pdf').click();
    const pdfLink = effortModal.getByTestId('effort-pdf-link');
    await expect(pdfLink).toBeVisible();
    await expect(effortModal.getByTestId('effort-pdf-meta')).toContainText('underLimit: true');

    const pdfHref = await pdfLink.getAttribute('href');
    if (!pdfHref) throw new Error('Expected effort PDF href');
    const pdfRes = await page.request.get(pdfHref);
    expect(pdfRes.status()).toBe(200);
    const pdfBytes = await pdfRes.body();
    expect(pdfBytes.subarray(0, 5).toString('utf8')).toBe('%PDF-');

    await effortModal.getByRole('button', { name: 'Close' }).click();
    await expect(effortModal).toBeHidden();
  });

  test('5. opens Quick-Swap drawer and switches templates cleanly', async ({ page }) => {
    await page.goto(FRONTEND_URL);
    await page.getByTestId('job-card').first().getByTestId('btn-quick-swap').click();

    const drawer = page.getByTestId('drawer-quick-swap');
    await expect(drawer).toBeVisible();

    const initialCl = await drawer.getByTestId('qs-cover-letter').inputValue();
    expect(initialCl.length).toBeGreaterThan(100);
    expect(initialCl).not.toContain('\u2014');

    await drawer.getByTestId('qs-template-select').selectOption('Retail');
    const retailCl = await drawer.getByTestId('qs-cover-letter').inputValue();
    expect(retailCl).toContain('Alex Rivera');
    expect(retailCl).toContain('POS transactions');

    const pitch = await drawer.getByTestId('qs-pitch').inputValue();
    expect(pitch).toContain('retail sales and operations');

    await drawer.getByRole('button', { name: 'Close' }).click();
    await expect(drawer).toBeHidden();
  });

  test('6. updates JD Intel fit score override and exports Tracker MD, Jobs CSV, and Resume PDF', async ({ page }) => {
    await page.goto(FRONTEND_URL);

    const firstCard = page.getByTestId('job-card').first();
    const jobId = await firstCard.getAttribute('data-job-id');
    await firstCard.getByTestId('btn-intel').click();

    const intelModal = page.getByTestId('modal-intel');
    await expect(intelModal).toBeVisible();
    await intelModal.getByTestId('intel-fit-ovr').fill('3.5');
    await intelModal.getByTestId('intel-summary').fill('Verified via Playwright E2E');
    await intelModal.getByTestId('btn-save-intel').click();
    await expect(intelModal).toBeHidden();

    const updatedCard = page.locator(`[data-testid="job-card"][data-job-id="${jobId}"]`);
    await expect(updatedCard).toContainText('F3.5');
    await expect(updatedCard).toContainText('Verified via Playwright E2E');

    const trackerHref = await page.getByTestId('btn-export-tracker').getAttribute('href');
    if (!trackerHref) throw new Error('Expected tracker export href');
    const trackerRes = await page.request.get(trackerHref);
    expect(trackerRes.status()).toBe(200);
    expect(await trackerRes.text()).toContain('MockCloud Pty Ltd');

    const csvHref = await page.getByTestId('btn-export-csv').getAttribute('href');
    if (!csvHref) throw new Error('Expected CSV export href');
    const csvRes = await page.request.get(csvHref);
    expect(csvRes.status()).toBe(200);
    expect(await csvRes.text()).toContain('id,sector,company,role');

    const resumeHref = await page.getByTestId('resume-link-Tech').getAttribute('href');
    if (!resumeHref) throw new Error('Expected resume link href');
    const resumeRes = await page.request.get(resumeHref);
    expect(resumeRes.status()).toBe(200);
    expect((await resumeRes.body()).subarray(0, 5).toString('utf8')).toBe('%PDF-');
  });

  test('7. updates and persists dynamic profile labels via Settings modal', async ({ page }) => {
    await page.goto(FRONTEND_URL);
    await expect(page.getByTestId('kpi-hills-label')).toHaveText('Local Zone');

    await page.getByTestId('btn-open-settings').click();
    const modal = page.getByTestId('modal-settings');
    await expect(modal).toBeVisible();

    await modal.getByTestId('settings-candidate-name').fill('Taylor Kim');
    await modal.getByTestId('settings-home-label').fill('North Sector');
    await modal.getByTestId('btn-save-settings').click();
    await expect(modal).toBeHidden();

    await expect(page.getByTestId('kpi-hills-label')).toHaveText('North Sector');
    await expect(page.getByTestId('filter-hills')).toContainText('North Sector');

    await page.reload();
    await expect(page.getByTestId('kpi-hills-label')).toHaveText('North Sector');
    await expect(page.getByTestId('filter-hills')).toContainText('North Sector');
  });
});
