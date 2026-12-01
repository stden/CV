const { expect, test } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;

const HOME = '/CV/';
const CANONICAL = 'https://stden.github.io/CV/';

const EXTENDED_ROUTES = [
    { path: 'contact/', heading: /Contact/i },
    { path: 'cv/', heading: /CV Versions/i },
    { path: 'cv/senior-java.html', heading: /Senior Java Backend Engineer/i },
    { path: 'cv/wise.html', heading: /Senior Java Backend Engineer/i },
    { path: 'cv/genai-platform.html', heading: /Generative AI Platform/i },
    { path: 'role-alignment/', heading: /Role alignment/i },
    { path: 'articles/', heading: /Engineering articles/i },
    { path: 'articles/keyed-lock-registry-lifetime/', heading: /Java keyed locks/i },
    { path: 'articles/idempotent-consumer-boundaries/', heading: /Idempotency across a database commit/i },
    { path: 'tech/java.html', heading: /Java/i },
];

function trackPageIssues(page, baseURL) {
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
    return issues;
}

for (const theme of ['light', 'dark']) {
    test(`WCAG 2.1 AA accessibility passes in ${theme} mode on contact, CV, role-alignment, articles, and tech pages`, async ({ page }) => {
        await page.goto(HOME);
        if (theme === 'dark') {
            await page.locator('#theme-toggle').click();
            await expect(page.locator('html')).toHaveAttribute('data-theme', 'dark');
        }
        for (const route of EXTENDED_ROUTES) {
            await page.goto(HOME + route.path);
            await expect(page.locator('h1')).toHaveCount(1);
            await expect(page.locator('h1')).toContainText(route.heading);
            const results = await new AxeBuilder({ page })
                .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
                .analyze();
            expect(results.violations, `${theme} ${route.path}`).toEqual([]);
        }
    });
}

test('secondary and discovery routes render cleanly on mobile (375px) and desktop (1440px) without overflow or errors', async ({ page, baseURL }) => {
    const issues = trackPageIssues(page, baseURL);
    for (const viewport of [{ width: 375, height: 844 }, { width: 1440, height: 900 }]) {
        await page.setViewportSize(viewport);
        for (const route of ['contact/', 'cv/', 'role-alignment/', 'articles/', 'articles/keyed-lock-registry-lifetime/', 'articles/idempotent-consumer-boundaries/']) {
            const response = await page.goto(HOME + route);
            expect(response?.status(), route).toBe(200);
            const expectedCanonicalPath = route === 'cv/' ? 'cv/index.html' : route;
            await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', CANONICAL + expectedCanonicalPath);
            const check = await page.evaluate(async () => {
                await document.fonts.ready;
                return {
                    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                    brokenImages: Array.from(document.images).filter((img) => !img.complete || img.naturalWidth === 0).length,
                };
            });
            expect(check.overflow, `${viewport.width}px ${route} overflow`).toBe(false);
            expect(check.brokenImages, `${viewport.width}px ${route} broken images`).toBe(0);
        }
    }
    expect(issues).toEqual([]);
});

test('all internal /CV/ links across primary English routes resolve with HTTP 200', async ({ page, request, baseURL }) => {
    const origin = new URL(baseURL).origin;
    const entryRoutes = [
        '',
        'experience/',
        'skills/',
        'projects/',
        'architecture/',
        'contact/',
        'cv/',
        'role-alignment/',
        'articles/',
        'articles/keyed-lock-registry-lifetime/',
        'articles/idempotent-consumer-boundaries/',
    ];

    const discovered = new Set();
    for (const route of entryRoutes) {
        await page.goto(HOME + route);
        const hrefs = await page.locator('a[href]').evaluateAll((anchors) =>
            anchors.map((a) => a.href)
        );
        for (const href of hrefs) {
            const parsed = new URL(href);
            if (parsed.origin === origin && parsed.pathname.startsWith(HOME)) {
                discovered.add(parsed.pathname);
            }
        }
    }

    expect(discovered.size).toBeGreaterThanOrEqual(25);
    for (const pathname of discovered) {
        const res = await request.get(pathname);
        expect(res.status(), pathname).toBe(200);
    }
});

test('print media query hides chrome and keeps main portfolio content visible', async ({ page }) => {
    await page.emulateMedia({ media: 'print' });

    await page.goto(HOME);
    await expect(page.locator('.site-header')).toBeHidden();
    await expect(page.locator('.site-footer')).toBeHidden();
    await expect(page.locator('main')).toBeVisible();

    await page.goto(`${HOME}skills/`);
    await expect(page.locator('.skills-toolbar')).toBeHidden();
    await expect(page.locator('main')).toBeVisible();

    await page.goto(`${HOME}architecture/`);
    await expect(page.locator('.arch-tabs')).toBeHidden();
    await expect(page.locator('main')).toBeVisible();
});

test('public preview blocks repository internals, locale sources, and private artifacts', async ({ request }) => {
    const blocked = [
        'applications/example/resume.pdf',
        '.private/confidential-denylist.txt',
        'data/cv.json',
        'data/articles.json',
        'data/locales/en.json',
        'scripts/build-job-cv.js',
        'scripts/check-confidentiality.js',
        'scripts/stage-public.js',
        'CONTENT_REVIEW.md',
        'package.json',
    ];
    for (const candidate of blocked) {
        const res = await request.get(`${HOME}${candidate}`);
        expect(res.status(), candidate).toBe(404);
    }
});
