const { expect, test } = require('@playwright/test');

const HOME = '/CV/';

test('keyboard navigation activates architecture tabs and the component inspector', async ({ page }) => {
    await page.goto(HOME + '#architecture');

    const archive = page.getByRole('tab', { name: /Semantic Search/ });
    const locks = page.getByRole('tab', { name: /Entity/ });
    await archive.focus();
    await page.keyboard.press('Tab');
    await expect(locks).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(locks).toHaveAttribute('aria-selected', 'true');
    await expect(archive).toHaveAttribute('aria-selected', 'false');
    await expect(page.locator('#arch-panel-entity-concurrency-locking')).toBeVisible();

    await page.keyboard.press('Shift+Tab');
    await expect(archive).toBeFocused();
    await page.keyboard.press('Space');
    await expect(archive).toHaveAttribute('aria-selected', 'true');
    const panel = page.locator('#arch-panel-messenger-archive-search');
    await expect(panel).toBeVisible();
    await expect(page.locator('#arch-panel-entity-concurrency-locking')).toBeHidden();
    const postgres = panel.locator('button[data-node-id="postgres-queue"]');
    await postgres.press('Space');
    await expect(postgres).toHaveAttribute('aria-pressed', 'true');
    await expect(panel.locator('[data-field="title"]')).toHaveText('PostgreSQL Store & Queue');
});

test('explicit theme choice overrides the system preference across reloads and routes', async ({ page }) => {
    await page.emulateMedia({ colorScheme: 'dark' });
    await page.goto(HOME);
    const toggle = page.locator('#theme-toggle');
    await expect(toggle).toHaveAttribute('aria-pressed', 'true');
    await toggle.click();
    expect(await page.evaluate(() => localStorage.getItem('cv-theme'))).toBe('light');

    await page.reload();
    await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    for (const route of ['cv/senior-java.html', 'ee/cv/index.html', 'tech/java.html']) {
        await page.goto(HOME + route);
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'light');
        await expect(toggle).toHaveAttribute('aria-pressed', 'false');
    }
});

test('skill tier filters hide empty categories and restore every item', async ({ page }) => {
    await page.goto(HOME + '#skills');
    const cards = page.locator('.skill-card');
    const allItems = page.locator('.skill-items li[data-tier]');
    const totalCards = await cards.count();
    const totalItems = await allItems.count();
    for (const tier of ['core', 'personal']) {
        await page.locator(`[data-skill-filter="${tier}"]`).click();
        const matching = page.locator(`.skill-items li[data-tier="${tier}"]`);
        expect(await matching.count()).toBeGreaterThan(0);
        await expect(allItems.filter({ visible: true })).toHaveCount(await matching.count());
        await expect(page.locator(`.skill-items li:not([data-tier="${tier}"]):visible`)).toHaveCount(0);
        const matchingCards = cards.filter({ has: matching });
        await expect(cards.filter({ visible: true })).toHaveCount(await matchingCards.count());
        expect(await matchingCards.count()).toBeLessThan(totalCards);
    }
    await page.locator('[data-skill-filter="all"]').click();
    await expect(cards.filter({ visible: true })).toHaveCount(totalCards);
    await expect(allItems.filter({ visible: true })).toHaveCount(totalItems);
});
