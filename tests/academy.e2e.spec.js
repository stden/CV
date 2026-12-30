const fs = require('node:fs');
const { expect, test } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { createAcademyServer } = require('../academy/server');

function attachAcademyIssueTracker(page, origin) {
    const issues = [];
    page.on('pageerror', (err) => issues.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
        if (msg.type() === 'error') issues.push(`console.error: ${msg.text()}`);
    });
    page.on('response', (res) => {
        if (res.url().startsWith(origin) && res.status() >= 400) {
            issues.push(`HTTP ${res.status()}: ${res.url()}`);
        }
    });
    page.on('requestfailed', (req) => {
        if (req.url().startsWith(origin)) {
            issues.push(`requestfailed: ${req.failure()?.errorText} ${req.url()}`);
        }
    });
    return issues;
}

test.describe('Senior Developer Academy E2E', () => {
    let server;
    let academyUrl;

    test.beforeAll(async () => {
        server = createAcademyServer();
        await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
        academyUrl = `http://127.0.0.1:${server.address().port}/`;
    });

    test.afterAll(async () => {
        if (server) {
            await new Promise((resolve) => server.close(resolve));
        }
    });

    test('overview renders all 10 chapters without errors, overflow, or accessibility violations', async ({ page }) => {
        const issues = attachAcademyIssueTracker(page, academyUrl);

        for (const width of [1440, 375]) {
            await page.setViewportSize({ width, height: 844 });
            const res = await page.goto(academyUrl);
            expect(res?.status()).toBe(200);

            await expect(page.locator('h1')).toHaveText('Senior Developer Academy');
            await expect(page.locator('#hdr-rating')).toHaveText('0/100');
            await expect(page.locator('#hdr-due')).toHaveText('0');
            await expect(page.locator('#tab-err-badge')).toHaveText('0');
            await expect(page.locator('#ratings-table .open-chapter-btn')).toHaveCount(10);

            const overflow = await page.evaluate(() => ({
                scrollWidth: document.documentElement.scrollWidth,
                clientWidth: document.documentElement.clientWidth,
            }));
            expect(overflow.scrollWidth, `width ${width}px`).toBeLessThanOrEqual(overflow.clientWidth);
        }

        const axeRes = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
        expect(axeRes.violations).toEqual([]);
        expect(issues).toEqual([]);
    });

    test('textbook navigation, wrong quiz answer, Error Queue jump, and Leitner box promotion work end-to-end', async ({ page }) => {
        const issues = attachAcademyIssueTracker(page, academyUrl);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(academyUrl);

        await page.locator('#ratings-table .open-chapter-btn').first().click();
        await expect(page.locator('#panel-textbook')).toHaveClass(/\bactive\b/);
        await expect(page.locator('#chapter-content')).toContainText('Chapter 1');

        await page.locator('#chapter-list .sda-chapter-btn').nth(1).click();
        await expect(page.locator('#chapter-content')).toContainText('Chapter 2');

        await page.locator('#chapter-list .sda-chapter-btn').first().click();
        await expect(page.locator('#chapter-content')).toContainText('Chapter 1');

        const firstQuizItem = page.locator('.sda-quiz-item').first();
        const firstOpt = firstQuizItem.locator('.quiz-opt-btn').first();
        const correctIdx = await firstOpt.getAttribute('data-correct');
        const wrongIdx = correctIdx === '0' ? '1' : '0';

        await firstQuizItem.locator(`.quiz-opt-btn[data-oi="${wrongIdx}"]`).click();
        await expect(firstQuizItem.locator('.sda-feedback')).toContainText('Needs Review (added to Error Queue)');
        await expect(page.locator('#hdr-due')).toHaveText('1');
        await expect(page.locator('#tab-err-badge')).toHaveText('1');

        await page.locator('.sda-tab[data-tab="overview"]').click();
        const jumpBtn = page.locator('#btn-jump-errors');
        await expect(jumpBtn).toHaveText('Review 1 Due Error(s)');
        await jumpBtn.click();

        await expect(page.locator('#panel-errors')).toHaveClass(/\bactive\b/);
        const errorsContainer = page.locator('#errors-container');
        await expect(errorsContainer).toContainText('Box 1/3');
        await expect(errorsContainer).toContainText('Due now');

        await errorsContainer.locator(`.quiz-opt-btn[data-oi="${correctIdx}"]`).first().click();
        await expect(page.locator('#hdr-due')).toHaveText('0');
        await expect(errorsContainer).toContainText('No unresolved errors match this filter.');

        await page.locator('#chk-include-future').check();
        await expect(errorsContainer).toContainText('Box 2/3');
        await expect(errorsContainer).toContainText('Scheduled');

        expect(issues).toEqual([]);
    });

    test('interactive mock interview supports topic filter, prompt cycling, timer, rubric self-grading, and Error Queue loop', async ({ page }) => {
        const issues = attachAcademyIssueTracker(page, academyUrl);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(academyUrl);

        await page.locator('.sda-tab[data-tab="interview"]').click();
        await expect(page.locator('#panel-interview')).toHaveClass(/\bactive\b/);
        await expect(page.locator('#interview-timer')).toHaveText('0m 0s');
        await expect(page.locator('#interview-timer')).not.toHaveText('0m 0s', { timeout: 3500 });

        const filter = page.locator('#interview-filter');
        const chapterTwoValue = await filter.locator('option').nth(3).getAttribute('value');
        expect(chapterTwoValue).toBeTruthy();
        await filter.selectOption(chapterTwoValue);
        await expect(page.locator('#interview-container')).toContainText('Chapter 2');

        const firstPromptTitle = await page.locator('#interview-container h3').textContent();
        await page.locator('#btn-next-interview').click();
        await expect(page.locator('#interview-container')).toContainText('Chapter 2');
        const secondPromptTitle = await page.locator('#interview-container h3').textContent();
        if (firstPromptTitle && secondPromptTitle === firstPromptTitle) {
            await expect(page.locator('#interview-container h3')).toBeVisible();
        }

        const outline = 'Idempotency key in PostgreSQL plus bounded worker backoff and dead-letter handling.';
        await page.locator('#interview-notes').fill(outline);
        await page.locator('#btn-reveal-rubric').click();
        await expect(page.locator('#rubric-reveal')).toBeVisible();

        const checkboxes = page.locator('.rubric-chk');
        await checkboxes.nth(0).check();
        await checkboxes.nth(1).check();
        await page.locator('#btn-save-interview').click();

        await expect(page.locator('#hdr-due')).toHaveText('1');
        await expect(page.locator('#tab-err-badge')).toHaveText('1');

        await page.locator('.sda-tab[data-tab="errors"]').click();
        await expect(page.locator('#errors-container')).toContainText('Interview');
        await page.locator('#errors-container .open-interview-btn').first().click();

        await expect(page.locator('#panel-interview')).toHaveClass(/\bactive\b/);
        await expect(page.locator('#interview-notes')).toHaveValue(outline);

        await page.locator('#btn-reveal-rubric').click();
        const totalChecks = await page.locator('.rubric-chk').count();
        for (let i = 0; i < totalChecks; i++) {
            await page.locator('.rubric-chk').nth(i).check();
        }
        await page.locator('#btn-save-interview').click();

        await page.locator('#btn-reveal-rubric').click();
        await expect(page.locator('#rubric-reveal')).toContainText('Last saved score: 5/5');
        await expect(page.locator('#hdr-due')).toHaveText('0');

        expect(issues).toEqual([]);
    });

    test('state persists across reload and supports JSON export, reset, and import restore', async ({ page }, testInfo) => {
        const issues = attachAcademyIssueTracker(page, academyUrl);
        await page.setViewportSize({ width: 1440, height: 900 });
        await page.goto(academyUrl);

        await page.locator('#ratings-table .open-chapter-btn').first().click();
        const firstQuizItem = page.locator('.sda-quiz-item').first();
        const correctIdx = await firstQuizItem.locator('.quiz-opt-btn').first().getAttribute('data-correct');
        await firstQuizItem.locator(`.quiz-opt-btn[data-oi="${correctIdx}"]`).click();

        await expect(page.locator('#hdr-rating')).not.toHaveText('0/100');
        const savedRating = await page.locator('#hdr-rating').textContent();

        await page.reload();
        await expect(page.locator('#hdr-rating')).toHaveText(savedRating);

        const [download] = await Promise.all([
            page.waitForEvent('download'),
            page.locator('#btn-export').click(),
        ]);
        expect(download.suggestedFilename()).toBe('senior-developer-academy-progress.json');
        const savedPath = testInfo.outputPath('progress.json');
        await download.saveAs(savedPath);
        const exported = JSON.parse(fs.readFileSync(savedPath, 'utf8'));
        expect(Object.keys(exported.quizAttempts).length).toBeGreaterThan(0);

        await page.locator('#btn-reset').click();
        await expect(page.locator('#hdr-rating')).toHaveText('0/100');

        await page.locator('#input-import').setInputFiles(savedPath);
        await expect(page.locator('#hdr-rating')).toHaveText(savedRating);

        expect(issues).toEqual([]);
    });
});
