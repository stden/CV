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

module.exports = { attachIssueTracker, settleImages };
