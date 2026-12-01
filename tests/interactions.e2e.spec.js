const { expect, test } = require('@playwright/test');

const HOME = '/CV/';

test('mobile drawer closes on Escape with focus restored and closes on link navigation', async ({ page }) => {
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto(HOME);

    await expect(page.locator('.skip-link')).toHaveAttribute('href', '#main-content');

    const toggle = page.locator('#nav-toggle');
    const drawer = page.locator('#mobile-drawer');

    await toggle.click();
    await expect(toggle).toHaveAttribute('aria-expanded', 'true');
    await expect(drawer).toBeVisible();

    await page.keyboard.press('Escape');
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
    await expect(drawer).toBeHidden();
    await expect(toggle).toBeFocused();

    await toggle.click();
    await expect(drawer).toBeVisible();
    await drawer.locator('a[href$="#experience"]').click();
    await expect(drawer).toBeHidden();
    await expect(toggle).toHaveAttribute('aria-expanded', 'false');
});

test('theme selection persists across reloads and routes, and honors prefers-color-scheme: dark', async ({ page, browser, baseURL }) => {
    await page.goto(HOME);
    const toggle = page.locator('#theme-toggle');
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');

    await toggle.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    const stored = await page.evaluate(() => localStorage.getItem('cv-theme'));
    expect(stored).toBe('dark');

    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');

    await page.goto(`${HOME}role-alignment/`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    await page.goto(`${HOME}articles/keyed-lock-registry-lifetime/`);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');

    const darkContext = await browser.newContext({ baseURL, colorScheme: 'dark' });
    try {
        const darkPage = await darkContext.newPage();
        await darkPage.goto(HOME);
        await expect(darkPage.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(darkPage.locator('#theme-toggle')).toHaveAttribute('aria-pressed', 'true');
    } finally {
        await darkContext.close();
    }
});

test('architecture tablist supports ArrowRight/ArrowLeft/Home/End keyboard navigation and hash routing', async ({ page }) => {
    await page.goto(`${HOME}architecture/`);

    const tabOrder = [
        'messenger-archive-search',
        'entity-concurrency-locking',
        'ref-event-driven-outbox',
        'ref-async-job-pipeline',
        'ref-llm-gateway-guardrails',
    ];

    const firstTab = page.locator(`#arch-tab-${tabOrder[0]}`);
    await firstTab.focus();
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('ArrowRight');
    const secondTab = page.locator(`#arch-tab-${tabOrder[1]}`);
    await expect(secondTab).toBeFocused();
    await expect(secondTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator(`[data-arch-panel="${tabOrder[1]}"]`)).toBeVisible();

    await page.keyboard.press('End');
    const lastTab = page.locator(`#arch-tab-${tabOrder[4]}`);
    await expect(lastTab).toBeFocused();
    await expect(lastTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator(`[data-arch-panel="${tabOrder[4]}"]`)).toBeVisible();

    await page.keyboard.press('ArrowRight');
    await expect(firstTab).toBeFocused();
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('ArrowLeft');
    await expect(lastTab).toBeFocused();
    await expect(lastTab).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('Home');
    await expect(firstTab).toBeFocused();
    await expect(firstTab).toHaveAttribute('aria-selected', 'true');

    await page.goto(`${HOME}architecture/#arch-tab-ref-llm-gateway-guardrails`);
    await expect(lastTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator(`[data-arch-panel="${tabOrder[4]}"]`)).toBeVisible();

    await page.evaluate(() => {
        window.location.hash = '#arch-tab-ref-async-job-pipeline';
    });
    const asyncTab = page.locator(`#arch-tab-${tabOrder[3]}`);
    await expect(asyncTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.locator(`[data-arch-panel="${tabOrder[3]}"]`)).toBeVisible();
});

test('architecture component inspector responds to Enter and Space keyboard activation', async ({ page }) => {
    await page.goto(`${HOME}architecture/`);

    const panel = page.locator('[data-arch-panel="messenger-archive-search"]');
    const rustSyncBtn = panel.locator('button.arch-component-btn[data-node-id="rust-sync"]');
    const pgQueueBtn = panel.locator('button.arch-component-btn[data-node-id="postgres-queue"]');
    const inspector = panel.locator('[data-inspector-detail]');

    await rustSyncBtn.focus();
    await page.keyboard.press('Enter');
    await expect(rustSyncBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(inspector.locator('[data-field="title"]')).toContainText('Sync Service (Rust)');
    await expect(inspector.locator('[data-field="concepts"]')).toContainText('Idempotency');

    await pgQueueBtn.focus();
    await page.keyboard.press('Space');
    await expect(pgQueueBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(rustSyncBtn).toHaveAttribute('aria-pressed', 'false');
    await expect(inspector.locator('[data-field="title"]')).toContainText('PostgreSQL Store & Queue');
    await expect(inspector.locator('[data-field="tradeoffs"]')).toContainText('arrival order');
});

test('skill tier filter hides empty category cards and restores all six categories', async ({ page }) => {
    await page.goto(`${HOME}skills/`);

    const cards = page.locator('.skill-card');
    await expect(cards).toHaveCount(6);
    await expect(cards.filter({ has: page.locator(':visible') })).toHaveCount(6);

    await page.getByRole('button', { name: 'Independent', exact: true }).click();
    const visibleAfterIndependent = await cards.evaluateAll((list) => list.filter((el) => !el.hidden).length);
    expect(visibleAfterIndependent).toBe(5);
    await expect(page.locator('.skill-items li[data-tier="personal"]:visible')).toHaveCount(11);
    await expect(page.locator('.skill-items li:not([data-tier="personal"]):visible')).toHaveCount(0);

    await page.getByRole('button', { name: 'Core', exact: true }).click();
    const visibleAfterCore = await cards.evaluateAll((list) => list.filter((el) => !el.hidden).length);
    expect(visibleAfterCore).toBe(4);

    await page.getByRole('button', { name: 'All', exact: true }).click();
    const visibleAfterAll = await cards.evaluateAll((list) => list.filter((el) => !el.hidden).length);
    expect(visibleAfterAll).toBe(6);
});

test('copy email button updates live status announcement on contact and CV variant pages', async ({ page }) => {
    await page.goto(`${HOME}contact/`);
    await page.locator('[data-copy-email]').click();
    await expect(page.locator('#copy-email-status')).toContainText('super.denis@gmail.com');

    await page.goto(`${HOME}cv/general.html`);
    await page.locator('[data-copy-email]').click();
    await expect(page.locator('#variant-copy-status')).toContainText('super.denis@gmail.com');
});
