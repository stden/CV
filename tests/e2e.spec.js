const fs = require('node:fs');
const path = require('node:path');
const { expect, test } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

const HOME = '/CV/';
const CANONICAL = 'https://stden.github.io/CV/';
const SCREENSHOT_DIR = path.resolve(__dirname, '..', 'docs', 'screenshots');
const VIEWPORTS = [375, 390, 768, 1024, 1440, 1920];
const SECTIONS = ['overview', 'experience', 'projects', 'skills', 'architecture', 'education', 'contact'];
const VARIANTS = [
    { slug: 'senior-java', pdf: 'Denis-Stepulenok-Senior-Java-Engineer.pdf' },
    { slug: 'distributed-systems', pdf: 'Denis-Stepulenok-Distributed-Systems-Engineer.pdf' },
    { slug: 'fintech-integrations', pdf: 'Denis-Stepulenok-Fintech-Engineer.pdf' },
    { slug: 'wise', pdf: 'Denis-Stepulenok-Wise-Senior-Java-Engineer.pdf' },
    { slug: 'qa-automation', pdf: 'Denis-Stepulenok-QA-Automation-SDET.pdf' },
    { slug: 'ai-mcp', pdf: 'Denis-Stepulenok-AI-Engineer.pdf' },
    { slug: 'full', pdf: 'Denis-Stepulenok-Full-CV.pdf' },
];
const TECH_SLUGS = [
    'java', 'spring', 'spring-boot', 'jpa', 'sql', 'oracle', 'postgresql',
    'angular', 'react', 'maven', 'hibernate', 'jenkins', 'docker',
    'kubernetes', 'git', 'gitlab', 'python', 'mockito', 'jmockit', 'easymock',
];

// Theme colors animate over the 150 ms .btn color transition. Wait for those
// animations to finish so axe reads the settled dark-theme colors, not a mid-transition sample.
async function waitForThemeTransitions(page) {
    await page.waitForFunction(() => document.getAnimations().length === 0);
}

// Lazy tech logos start loading when the viewport, scroll position or page changes. A navigation that starts
// while they are in flight aborts them (ERR_ABORTED), and the issue tracker then reports the test's own
// navigation. Let every image finish first; the tracker still reports any image that really fails.
async function settleImages(page) {
    await page.evaluate(() => Promise.all(Array.from(document.images, (img) => {
        img.loading = 'eager';
        if (img.complete) return null;
        return new Promise((resolve) => {
            img.addEventListener('load', resolve, { once: true });
            img.addEventListener('error', resolve, { once: true });
        });
    })));
}

async function clickLanguageLink(page, lang) {
    await settleImages(page);
    await page.locator(`[data-lang-link="${lang}"]`).click();
}

function attachIssueTracker(page, baseURL) {
    const origin = new URL(baseURL).origin;
    const issues = [];
    page.on('pageerror', (err) => issues.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
        if (msg.type() === 'error') issues.push(`console.error: ${msg.text()}`);
    });
    page.on('response', (res) => {
        if (res.url().startsWith(`${origin}/`) && res.status() >= 400) {
            issues.push(`HTTP ${res.status()}: ${res.url()}`);
        }
    });
    page.on('requestfailed', (req) => {
        if (req.url().startsWith(`${origin}/`)) {
            issues.push(`requestfailed: ${req.failure()?.errorText} ${req.url()}`);
        }
    });
    return issues;
}

for (const width of VIEWPORTS) {
    test(`homepage renders without overflow or errors at ${width}px`, async ({ page, baseURL }) => {
        const issues = attachIssueTracker(page, baseURL);
        await page.setViewportSize({ width, height: width < 768 ? 844 : 900 });
        const res = await page.goto(HOME);
        expect(res?.ok()).toBe(true);

        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Denis Stepulenok');
        const overview = page.locator('#overview');
        await expect(overview).toContainText('Senior Software Engineer | Java, Distributed Systems & AI Engineering');
        await expect(overview).toContainText('Tallinn, Estonia');
        await expect(overview).toContainText('Kuehne+Nagel');
        await expect(overview).toContainText('Oracle');
        await expect(overview).toContainText('Bolt');
        await expect(overview.getByRole('link', { name: /Download CV/i })).toBeVisible();
        expect(await overview.locator('.badge-list .tech-icon').count()).toBeGreaterThanOrEqual(11);
        expect(await page.locator('#skills .tech-icon').count()).toBeGreaterThan(20);

        await page.evaluate(async () => {
            await document.fonts.ready;
            await Promise.all(
                Array.from(document.images).map(async (img) => {
                    img.loading = 'eager';
                    if (!img.complete) {
                        await new Promise((resolve) => {
                            img.addEventListener('load', resolve, { once: true });
                            img.addEventListener('error', resolve, { once: true });
                        });
                    }
                })
            );
        });

        const metrics = await page.evaluate(() => ({
            scrollWidth: document.documentElement.scrollWidth,
            clientWidth: document.documentElement.clientWidth,
            brokenImages: Array.from(document.images).filter((i) => !i.complete || i.naturalWidth === 0).length,
        }));
        expect(metrics.brokenImages).toBe(0);
        expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.clientWidth);
        expect(issues).toEqual([]);

        fs.mkdirSync(SCREENSHOT_DIR, { recursive: true });
        if (width === 1440) {
            await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-light.png'), fullPage: false });
        } else if (width === 390) {
            await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'mobile-light.png'), fullPage: false });
        }
    });
}

test('navigation, mobile menu, earlier roles disclosure, skills filter, theme switcher, and contact actions work', async ({ page, baseURL, request }) => {
    const issues = attachIssueTracker(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(HOME);

    for (const id of SECTIONS) {
        await expect(page.locator(`#${id}`)).toBeAttached();
    }

    // Earlier experience expandable <details>
    const firstCompact = page.locator('details.compact-role').first();
    await firstCompact.locator('summary').click();
    await expect(firstCompact).toHaveAttribute('open', '');

    // Skill tier filter and zero percentage bars
    await expect(page.locator('.level-bar-inner')).toHaveCount(0);
    const personalFilter = page.getByRole('button', { name: 'Personal', exact: true });
    await personalFilter.click();
    await expect(personalFilter).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.skill-items li[data-tier="core"]:not([hidden])')).toHaveCount(0);
    await page.getByRole('button', { name: 'All', exact: true }).click();

    // Theme switching + persistence + dark screenshot
    const themeBtn = page.locator('#theme-toggle');
    await themeBtn.click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-dark.png'), fullPage: false });
    await page.reload();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await themeBtn.click();
    await expect(page.locator('html')).not.toHaveAttribute('data-theme', 'dark');

    // Copy email action + contact links
    await page.getByRole('button', { name: 'Copy Email Address' }).click();
    await expect(page.locator('#copy-email-status')).toContainText('super.denis@gmail.com');
    await expect(page.locator('#contact a[href="mailto:super.denis@gmail.com"]')).toBeVisible();
    await expect(page.locator('#contact a[href*="linkedin.com"]')).toBeVisible();
    await expect(page.locator('#contact a[href="https://github.com/stden"]')).toBeVisible();

    // Mobile drawer at 375px
    await page.setViewportSize({ width: 375, height: 812 });
    const navToggle = page.locator('#nav-toggle');
    await navToggle.click();
    await expect(page.locator('#mobile-drawer')).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(page.locator('#mobile-drawer')).toBeHidden();

    // Verify PDF download endpoint from hero
    const heroPdfHref = await page.locator('#overview a[download]').getAttribute('href');
    const pdfUrl = new URL(heroPdfHref, page.url());
    const pdfRes = await request.get(pdfUrl.toString());
    expect(pdfRes.ok()).toBe(true);
    expect((await pdfRes.body()).subarray(0, 5).toString('ascii')).toBe('%PDF-');

    expect(issues).toEqual([]);
});

test('interactive architecture tabs and component inspector update cleanly', async ({ page, baseURL }) => {
    const issues = attachIssueTracker(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(HOME);

    const archSection = page.locator('#architecture');
    await archSection.scrollIntoViewIfNeeded();

    const secondTab = page.getByRole('tab', { name: 'Outbox & Idempotent Events' });
    await secondTab.click();
    await expect(secondTab).toHaveAttribute('aria-selected', 'true');

    const activePanel = page.locator('#arch-panel-ref-event-driven-outbox');
    await expect(activePanel).toBeVisible();
    await expect(activePanel).toContainText('Independent educational reference architecture');
    const secondNodeBtn = activePanel.locator('.arch-component-btn[data-node-id="db-outbox"]');
    await secondNodeBtn.click();
    await expect(activePanel.locator('[data-field="title"]')).toHaveText('Relational DB + Outbox Table');
    await expect(activePanel.locator('[data-field="concepts"]')).toContainText('Eventual consistency');

    await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'desktop-architecture.png'), fullPage: false });
    expect(issues).toEqual([]);
});

test('all targeted CV variants, PDFs, and 20 technology pages load under /CV/', async ({ page, baseURL, request }) => {
    const issues = attachIssueTracker(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });

    const cvIndexRes = await page.goto(`${HOME}cv/index.html`);
    expect(cvIndexRes?.ok()).toBe(true);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Targeted CV Versions');

    for (const variant of VARIANTS) {
        const res = await page.goto(`${HOME}cv/${variant.slug}.html`);
        expect(res?.ok(), variant.slug).toBe(true);
        await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', `${CANONICAL}cv/${variant.slug}.html`);
        const pdfLink = page.locator(`a[href*="${variant.pdf}"]`).first();
        await expect(pdfLink).toBeVisible();

        const pdfUrl = new URL(await pdfLink.getAttribute('href'), page.url());
        const pdfRes = await request.get(pdfUrl.toString());
        expect(pdfRes.ok()).toBe(true);
        expect((await pdfRes.body()).subarray(0, 5).toString('ascii')).toBe('%PDF-');

        if (variant.slug === 'wise') {
            await page.screenshot({ path: path.join(SCREENSHOT_DIR, 'cv-wise.png'), fullPage: false });
        }
    }

    for (const slug of TECH_SLUGS) {
        const res = await request.get(`${HOME}tech/${slug}.html`);
        expect(res.ok(), slug).toBe(true);
        expect(await res.text()).toMatch(/<h1\b/);
    }

    expect(issues).toEqual([]);
});

test('SEO metadata, JSON-LD, sitemap, and robots.txt are valid', async ({ page, request }) => {
    await page.goto(HOME);
    await expect(page).toHaveTitle(/Denis Stepulenok/);
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', CANONICAL);
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute('content', `${CANONICAL}assets/images/og-preview.png`);

    const ldText = await page.locator('script[type="application/ld+json"]').textContent();
    const ld = JSON.parse(ldText);
    expect(ld['@graph'].map((n) => n['@type'])).toEqual(expect.arrayContaining(['Person', 'ProfilePage']));

    const robots = await request.get(`${HOME}robots.txt`);
    expect(robots.ok()).toBe(true);
    expect(await robots.text()).toContain(`${CANONICAL}sitemap.xml`);

    const sitemap = await request.get(`${HOME}sitemap.xml`);
    expect(sitemap.ok()).toBe(true);
    expect(await sitemap.text()).toContain(`${CANONICAL}cv/wise.html`);
});

test('content and downloads remain usable with JavaScript disabled', async ({ browser, baseURL }) => {
    const context = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const page = await context.newPage();
    try {
        await page.goto(HOME);
        await expect(page.getByRole('heading', { level: 1 })).toHaveText('Denis Stepulenok');
        await expect(page.locator('#experience')).toContainText('Kuehne+Nagel');
        await expect(page.locator('#overview a[download]')).toBeVisible();
        const details = page.locator('details.compact-role').first();
        await details.locator('summary').click();
        await expect(details).toHaveAttribute('open', '');
    } finally {
        await context.close();
    }
});

for (const theme of ['light', 'dark']) {
    test(`WCAG 2.1 AA accessibility check passes in ${theme} mode`, async ({ page }) => {
        await page.goto(HOME);
        if (theme === 'dark') {
            await page.locator('#theme-toggle').click();
            await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
            await waitForThemeTransitions(page);
        }
        const results = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
        expect(results.violations).toEqual([]);
    });
}

test('language switcher EN / EE / RU updates content, preserves section hash, and works across subpages and no-JS', async ({ page, baseURL, browser }) => {
    const issues = attachIssueTracker(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${HOME}#experience`);

    // EN active by default
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');
    await expect(page.locator('[data-lang-link="en"]')).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('#overview')).toContainText('Estonian residence permit (employer transfer only)');
    await expect(page.locator('#education')).toContainText('Upper Intermediate (B2)');
    await expect(page.locator('#experience-heading')).toHaveText('Professional Experience');

    // Switch EN -> EE preserving #experience hash
    await clickLanguageLink(page, 'ee');
    await expect(page).toHaveURL(/\/CV\/ee\/(?:index\.html)?#experience$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'et');
    await expect(page.locator('[data-lang-link="ee"]')).toHaveAttribute('aria-current', 'true');
    await expect(page.locator('#experience-heading')).toHaveText('Töökogemus');
    await expect(page.locator('#overview')).toContainText('Tallinn, Eesti');
    await expect(page.locator('#overview')).toContainText('Eesti elamisluba');
    expect(await page.evaluate(() => localStorage.getItem('cv-lang'))).toBe('ee');

    // Switch EE -> RU preserving #experience hash
    await clickLanguageLink(page, 'ru');
    await expect(page).toHaveURL(/\/CV\/ru\/(?:index\.html)?#experience$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');
    await expect(page.locator('[data-lang-link="ru"]')).toHaveAttribute('aria-current', 'true');
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Денис Степуленок');
    await expect(page.locator('#overview')).toContainText('ВНЖ Эстонии');
    await expect(page.locator('#experience-heading')).toHaveText('Опыт работы');
    expect(await page.evaluate(() => localStorage.getItem('cv-lang'))).toBe('ru');

    // Switch RU -> EN
    await clickLanguageLink(page, 'en');
    await expect(page).toHaveURL(/\/CV\/(?:index\.html)?#experience$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'en');

    // Variant subpage switching (/CV/cv/wise.html -> EE -> RU)
    await settleImages(page);
    await page.goto(`${HOME}cv/wise.html`);
    await clickLanguageLink(page, 'ee');
    await expect(page).toHaveURL(/\/CV\/ee\/cv\/wise\.html$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'et');
    await clickLanguageLink(page, 'ru');
    await expect(page).toHaveURL(/\/CV\/ru\/cv\/wise\.html$/);
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

    // Verify no overflow and zero accessibility violations on EE & RU at mobile and desktop widths
    for (const locPath of [`${HOME}ee/`, `${HOME}ru/`]) {
        for (const width of [375, 1440]) {
            await page.setViewportSize({ width, height: 844 });
            await settleImages(page);
            await page.goto(locPath);
            const overflow = await page.evaluate(() => ({
                scrollWidth: document.documentElement.scrollWidth,
                clientWidth: document.documentElement.clientWidth,
            }));
            expect(overflow.scrollWidth, `${locPath} at ${width}px`).toBeLessThanOrEqual(overflow.clientWidth);
        }
        const axeRes = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
        expect(axeRes.violations, `${locPath} axe`).toEqual([]);
    }

    // Works with JavaScript disabled
    const noJsCtx = await browser.newContext({ javaScriptEnabled: false, baseURL });
    const noJsPage = await noJsCtx.newPage();
    try {
        await noJsPage.goto(HOME);
        await noJsPage.locator('[data-lang-link="ee"]').click();
        await expect(noJsPage.locator('html')).toHaveAttribute('lang', 'et');
        await noJsPage.locator('[data-lang-link="ru"]').click();
        await expect(noJsPage.locator('html')).toHaveAttribute('lang', 'ru');
    } finally {
        await noJsCtx.close();
    }

    expect(issues).toEqual([]);
});

test('localized interactive controls (theme, skills filter, copy email, architecture) and dark-mode accessibility work in EE and RU', async ({ page, baseURL }) => {
    const issues = attachIssueTracker(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });

    const locales = [
        { path: `${HOME}ee/`, lang: 'et', themeDark: 'Tume', themeLight: 'Hele' },
        { path: `${HOME}ru/`, lang: 'ru', themeDark: 'Тёмная', themeLight: 'Светлая' },
    ];

    for (const loc of locales) {
        await page.goto(loc.path, { waitUntil: 'networkidle' });
        await page.evaluate(() => localStorage.removeItem('cv-theme'));
        await page.reload({ waitUntil: 'networkidle' });

        await expect(page.locator('html')).toHaveAttribute('lang', loc.lang);
        await expect(page.locator('#theme-toggle .theme-label')).toHaveText(loc.themeDark);

        await page.locator('#theme-toggle').click();
        await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(page.locator('#theme-toggle')).toHaveAttribute('aria-pressed', 'true');
        await expect(page.locator('#theme-toggle .theme-label')).toHaveText(loc.themeLight);
        await waitForThemeTransitions(page);

        const axeDark = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
            .analyze();
        expect(axeDark.violations, `${loc.path} dark axe`).toEqual([]);

        // Skill filters
        const totalCards = await page.locator('.skill-card').count();
        await page.locator('[data-skill-filter="core"]').click();
        await expect(page.locator('[data-skill-filter="core"]')).toHaveAttribute('aria-pressed', 'true');
        expect(await page.locator('.skill-items li[data-tier="additional"]:visible').count()).toBe(0);
        expect(await page.locator('.skill-items li[data-tier="core"]:visible').count()).toBeGreaterThan(0);

        await page.locator('[data-skill-filter="personal"]').click();
        await expect(page.locator('.skill-card:not([hidden])')).not.toHaveCount(totalCards);
        expect(await page.locator('.skill-items li[data-tier="personal"]:visible').count()).toBeGreaterThan(0);

        await page.locator('[data-skill-filter="all"]').click();
        await expect(page.locator('.skill-card:not([hidden])')).toHaveCount(totalCards);

        // Localized copy email status
        await page.locator('#contact [data-copy-email]').click();
        await expect(page.locator('#copy-email-status')).toContainText(/super\.denis@gmail\.com/);

        // Architecture tabs + inspector
        const secondTab = page.locator('.arch-tab').nth(1);
        await secondTab.click();
        await expect(secondTab).toHaveAttribute('aria-selected', 'true');
        const visiblePanel = page.locator('.arch-panel:not([hidden])');
        await expect(visiblePanel).toBeVisible();
        const titleField = visiblePanel.locator('[data-inspector-detail] [data-field="title"]');
        const beforeTitle = await titleField.textContent();
        await visiblePanel.locator('.arch-component-btn[data-node-id]').nth(1).click();
        await expect(titleField).not.toHaveText(beforeTitle || '');
    }

    // Dark theme persists when switching EE -> RU
    await page.goto(`${HOME}ee/`, { waitUntil: 'networkidle' });
    if ((await page.locator('html').getAttribute('data-theme')) !== 'dark') {
        await page.locator('#theme-toggle').click();
    }
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await page.waitForLoadState('networkidle');
    await page.locator('[data-lang-link="ru"]').click();
    await expect(page).toHaveURL(/\/CV\/ru\/(?:index\.html)?$/);
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await expect(page.locator('#theme-toggle .theme-label')).toHaveText('Светлая');

    expect(issues).toEqual([]);
});

test('all localized EE and RU CV index and targeted variant pages have valid hreflang, PDFs, copy-email, and locale links', async ({ page, request, baseURL }) => {
    const issues = attachIssueTracker(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });
    const checkedPdfs = new Set();

    const locales = [
        { prefix: 'ee/', htmlLang: 'et', canonicalPrefix: `${CANONICAL}ee/` },
        { prefix: 'ru/', htmlLang: 'ru', canonicalPrefix: `${CANONICAL}ru/` },
    ];

    for (const loc of locales) {
        const indexRes = await page.goto(`${HOME}${loc.prefix}cv/index.html`, { waitUntil: 'networkidle' });
        expect(indexRes?.status()).toBe(200);
        await expect(page.locator('html')).toHaveAttribute('lang', loc.htmlLang);
        for (const variant of VARIANTS) {
            if (variant.slug === 'wise') {
                await expect(page.locator(`a[href="${variant.slug}.html"]`)).toHaveCount(0);
            } else {
                await expect(page.locator(`a[href="${variant.slug}.html"]`).first()).toBeVisible();
            }
        }

        for (const variant of VARIANTS) {
            const res = await page.goto(`${HOME}${loc.prefix}cv/${variant.slug}.html`, { waitUntil: 'networkidle' });
            expect(res?.status()).toBe(200);
            await expect(page.locator('html')).toHaveAttribute('lang', loc.htmlLang);
            await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
                'href',
                `${loc.canonicalPrefix}cv/${variant.slug}.html`
            );
            for (const hl of ['en', 'et', 'ru', 'x-default']) {
                await expect(page.locator(`link[rel="alternate"][hreflang="${hl}"]`)).toHaveCount(1);
            }
            const pdfHref = await page.locator(`a[href$="${variant.pdf}"]`).first().getAttribute('href');
            expect(pdfHref).toBeTruthy();
            if (!checkedPdfs.has(variant.pdf)) {
                const resolvedPdfUrl = new URL(pdfHref, page.url()).href;
                const pdfRes = await request.get(resolvedPdfUrl);
                expect(pdfRes.status()).toBe(200);
                const bytes = await pdfRes.body();
                expect(bytes.subarray(0, 5).toString('ascii')).toBe('%PDF-');
                checkedPdfs.add(variant.pdf);
            }
        }

        // Localized copy-email and same-locale sibling variant link on wise.html
        await page.goto(`${HOME}${loc.prefix}cv/wise.html`, { waitUntil: 'networkidle' });
        await page.locator('[data-copy-email]').click();
        await expect(page.locator('#variant-copy-status')).toContainText(/super\.denis@gmail\.com/);
        const siblingLink = page.locator('a[href="senior-java.html"]').first();
        await siblingLink.scrollIntoViewIfNeeded();
        await page.waitForLoadState('networkidle');
        await siblingLink.click();
        await expect(page).toHaveURL(new RegExp(`/CV/${loc.prefix}cv/senior-java\\.html$`));
        await expect(page.locator('html')).toHaveAttribute('lang', loc.htmlLang);
    }

    expect(issues).toEqual([]);
});

test('keyboard navigation, focus management, and prefers-color-scheme dark init work cleanly', async ({ page, baseURL, browser }) => {
    const issues = attachIssueTracker(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(HOME, { waitUntil: 'networkidle' });

    // Skip link activates #main-content
    const skipLink = page.locator('a.skip-link');
    await skipLink.focus();
    await page.keyboard.press('Enter');
    await expect(page).toHaveURL(/#main-content$/);

    // Keyboard Enter and Space activate architecture diagram nodes
    const firstPanel = page.locator('.arch-panel').first();
    const titleField = firstPanel.locator('[data-inspector-detail] [data-field="title"]');
    const svgNodes = firstPanel.locator('g.arch-node[data-node-id]');
    const secondNode = svgNodes.nth(1);
    const thirdNode = svgNodes.nth(2);

    await secondNode.focus();
    await page.keyboard.press('Enter');
    await expect(secondNode).toHaveAttribute('aria-pressed', 'true');
    const titleAfterEnter = await titleField.textContent();
    expect(titleAfterEnter).toBeTruthy();

    await thirdNode.focus();
    await page.keyboard.press(' ');
    await expect(thirdNode).toHaveAttribute('aria-pressed', 'true');
    await expect(titleField).not.toHaveText(titleAfterEnter || '');

    // Mobile drawer closes on link click and restores focus to #nav-toggle on Escape
    await page.setViewportSize({ width: 390, height: 844 });
    const navToggle = page.locator('#nav-toggle');
    const drawer = page.locator('#mobile-drawer');

    await navToggle.click();
    await expect(drawer).toBeVisible();
    await expect(navToggle).toHaveAttribute('aria-expanded', 'true');
    await drawer.locator('a[href="index.html#skills"]').click();
    await expect(drawer).toBeHidden();
    await expect(navToggle).toHaveAttribute('aria-expanded', 'false');

    await navToggle.click();
    await expect(drawer).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    expect(await page.evaluate(() => document.activeElement?.id)).toBe('nav-toggle');

    // System prefers-color-scheme: dark initializes dark theme before explicit user toggle
    const darkCtx = await browser.newContext({ baseURL, colorScheme: 'dark' });
    const darkPage = await darkCtx.newPage();
    try {
        await darkPage.goto(HOME, { waitUntil: 'networkidle' });
        await expect(darkPage.locator('html')).toHaveAttribute('data-theme', 'dark');
        await expect(darkPage.locator('#theme-toggle')).toHaveAttribute('aria-pressed', 'true');
        await expect(darkPage.locator('#theme-toggle .theme-label')).toHaveText('Light');
    } finally {
        await darkCtx.close();
    }

    expect(issues).toEqual([]);
});

test('technology detail page navigation, assets, language links, and WCAG 2.1 AA pass', async ({ page, baseURL }) => {
    const issues = attachIssueTracker(page, baseURL);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(HOME, { waitUntil: 'networkidle' });

    const javaLink = page.locator('#skills a[href$="tech/java.html"]').first();
    await javaLink.scrollIntoViewIfNeeded();
    await page.waitForLoadState('networkidle');
    await javaLink.click();
    await expect(page).toHaveURL(/\/CV\/tech\/java\.html$/);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('h1')).toHaveText('Java');

    const logoState = await page.locator('.tech-logo').evaluate((img) => ({
        visible: img.offsetWidth > 0 && img.offsetHeight > 0,
        complete: img.complete,
        naturalWidth: img.naturalWidth,
    }));
    expect(logoState.visible && logoState.complete && logoState.naturalWidth > 0).toBe(true);
    expect(await page.locator('.flow-steps li').count()).toBeGreaterThan(0);

    const axeLight = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
    expect(axeLight.violations).toEqual([]);

    await page.locator('#theme-toggle').click();
    await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
    await waitForThemeTransitions(page);
    const axeDark = await new AxeBuilder({ page })
        .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
        .analyze();
    expect(axeDark.violations).toEqual([]);

    const breadcrumbLink = page.locator('.breadcrumb a');
    await breadcrumbLink.scrollIntoViewIfNeeded();
    await page.waitForLoadState('networkidle');
    await breadcrumbLink.click();
    await expect(page).toHaveURL(/\/CV\/(?:index\.html)?#skills$/);
    await page.waitForLoadState('networkidle');

    await page.goto(`${HOME}tech/java.html`, { waitUntil: 'networkidle' });
    const eeLink = page.locator('[data-lang-link="ee"]');
    await eeLink.scrollIntoViewIfNeeded();
    await page.waitForLoadState('networkidle');
    await eeLink.click();
    await expect(page).toHaveURL(/\/CV\/ee\/index\.html#skills$/);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('html')).toHaveAttribute('lang', 'et');

    await page.goto(`${HOME}tech/java.html`, { waitUntil: 'networkidle' });
    const ruLink = page.locator('[data-lang-link="ru"]');
    await ruLink.scrollIntoViewIfNeeded();
    await page.waitForLoadState('networkidle');
    await ruLink.click();
    await expect(page).toHaveURL(/\/CV\/ru\/index\.html#skills$/);
    await page.waitForLoadState('networkidle');
    await expect(page.locator('html')).toHaveAttribute('lang', 'ru');

    expect(issues).toEqual([]);
});

test('subpath server handles /CV redirect and 404 responses', async ({ page, request }) => {
    const redir = await request.get('/CV', { maxRedirects: 0 });
    expect(redir.status()).toBe(301);
    expect(redir.headers()['location']).toBe('/CV/');

    await page.goto('/CV');
    await expect(page).toHaveURL(/\/CV\/$/);
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Denis Stepulenok');

    const missing = await request.get('/CV/nonexistent-page-404.html');
    expect(missing.status()).toBe(404);
});
