const { expect, test } = require('@playwright/test');
const AxeBuilder = require('@axe-core/playwright').default;
const { attachIssueTracker, settleImages } = require('./browser-helpers');

const HOME = '/CV/';
const CANONICAL = 'https://stden.github.io/CV/';
const routes = [
    { path: 'cv/index.html', heading: /Targeted CV Versions/ },
    { path: 'cv/senior-java.html', heading: /Senior Java Backend Engineer/ },
    { path: 'cv/qa-automation.html', heading: /Senior QA Automation Engineer/ },
    { path: 'ee/cv/senior-java.html', heading: /Vanem Java taustaarendaja/ },
    { path: 'ru/cv/wise.html', heading: /Денис Степуленок/ },
];

for (const theme of ['light', 'dark']) {
    test(`CV index and localized variants pass WCAG 2.1 AA checks in ${theme} mode`, async ({ page }) => {
        await page.emulateMedia({ colorScheme: theme });
        for (const route of routes) {
            await page.goto(HOME + route.path);
            await expect(page.locator('h1')).toHaveText(route.heading);
            await expect(page.locator('html')).toHaveAttribute('data-theme', theme);
            const results = await new AxeBuilder({ page })
                .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa'])
                .analyze();
            expect(results.violations, route.path).toEqual([]);
        }
    });
}

for (const width of [375, 1440]) {
    test(`CV index and localized variants render at ${width}px without overflow or broken assets`, async ({ page, baseURL }) => {
        const issues = attachIssueTracker(page, baseURL);
        await page.setViewportSize({ width, height: 900 });
        for (const route of routes) {
            const response = await page.goto(HOME + route.path);
            expect(response.status(), route.path).toBe(200);
            await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', CANONICAL + route.path);
            await settleImages(page);
            const layout = await page.evaluate(async () => {
                await document.fonts.ready;
                return {
                    overflow: document.documentElement.scrollWidth > document.documentElement.clientWidth,
                    brokenImages: Array.from(document.images).filter((img) => !img.naturalWidth).map((img) => img.src),
                };
            });
            expect(layout, route.path).toEqual({ overflow: false, brokenImages: [] });
        }
        expect(issues).toEqual([]);
    });
}

test('internal links from portfolio, localized CV and technology pages resolve under /CV/', async ({ page, request, baseURL }) => {
    const origin = new URL(baseURL).origin;
    const discovered = new Set();
    for (const route of ['', 'ee/', 'ru/', 'tech/java.html', ...routes.map((r) => r.path)]) {
        await page.goto(HOME + route);
        const hrefs = await page.locator('a[href]').evaluateAll((anchors) => anchors.map((a) => a.href));
        for (const href of hrefs) {
            const target = new URL(href);
            if (target.origin !== origin) continue;
            expect(target.pathname, href).toMatch(/^\/CV\//);
            discovered.add(target.pathname);
        }
    }
    expect(discovered.size).toBeGreaterThanOrEqual(25);
    for (const pathname of discovered) {
        const response = await request.get(pathname);
        expect(response.status(), pathname).toBe(200);
        await response.dispose();
    }
});

test('print media hides navigation and interactive controls while keeping portfolio content visible', async ({ page }) => {
    await page.goto(HOME);
    const controls = page.locator('.site-header, .site-footer, .skills-toolbar, .arch-tabs');
    await expect(controls).toHaveCount(4);
    await expect(controls.filter({ visible: true })).toHaveCount(4);
    await page.emulateMedia({ media: 'print' });
    await expect(controls.filter({ visible: true })).toHaveCount(0);
    for (const section of ['overview', 'skills', 'architecture', 'experience']) {
        await expect(page.locator(`#${section} h2, #${section} h1`).first()).toBeVisible();
    }
});
