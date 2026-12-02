const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { mock, test } = require('node:test');

const { ROOT_DIR, escapeHtml, escapeXml, loadCvData, relPrefix } = require('../scripts/lib/utils');
const { resolveChromeExecutable, launchChromium } = require('../scripts/lib/browser');
const { FONT_SUBSETS } = require('../scripts/lib/fonts');
const {
    ui,
    assetPrefix,
    pageUrl,
    defaultCvHref,
    displayCiStatus,
    renderDocument,
} = require('../scripts/lib/layout');
const { loadLocales, localize } = require('../scripts/lib/i18n');

test('utils escapeHtml, escapeXml, relPrefix handle nullish, empty, and special characters', () => {
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeHtml(undefined), '');
    assert.equal(escapeHtml(`a&b<c>d"e'f`), 'a&amp;b&lt;c&gt;d&quot;e&#39;f');

    assert.equal(escapeXml(null), '');
    assert.equal(escapeXml(undefined), '');
    assert.equal(escapeXml(`a&b<c>d"e`), 'a&amp;b&lt;c&gt;d&quot;e');

    assert.equal(relPrefix(-1), '');
    assert.equal(relPrefix(0), '');
    assert.equal(relPrefix(2), '../../');
});

test('loadCvData loads data and handles invalid schema, missing snapshot, and corrupt snapshot', (t) => {
    const valid = loadCvData();
    assert.ok(valid.profile.name);

    const realReadFileSync = fs.readFileSync;
    const realExistsSync = fs.existsSync;
    t.after(() => {
        mock.restoreAll();
    });

    // Invalid schema throws
    mock.method(fs, 'readFileSync', (target, enc) => {
        if (String(target).endsWith(path.join('data', 'cv.json'))) {
            return JSON.stringify({ profile: {}, experience: [], variants: [] });
        }
        return realReadFileSync(target, enc);
    });
    assert.throws(() => loadCvData(), /Invalid data\/cv\.json structure/);
    mock.restoreAll();

    // Also test missing profile / non-array experience / non-array variants
    for (const bad of [
        null,
        { profile: { name: 'X' }, experience: null, variants: [] },
        { profile: { name: 'X' }, experience: [], variants: null },
    ]) {
        mock.method(fs, 'readFileSync', (target, enc) => {
            if (String(target).endsWith(path.join('data', 'cv.json'))) return JSON.stringify(bad);
            return realReadFileSync(target, enc);
        });
        assert.throws(() => loadCvData(), /Invalid data\/cv\.json structure/);
        mock.restoreAll();
    }

    // Missing verification snapshot is allowed
    const snapshotSuffix = path.join('.build', 'github-project-verification.json');
    mock.method(fs, 'existsSync', (target) => {
        if (String(target).endsWith(snapshotSuffix)) return false;
        return realExistsSync(target);
    });
    const withoutSnapshot = loadCvData();
    assert.equal(withoutSnapshot.githubProjectVerification, undefined);
    mock.restoreAll();

    // Present valid & corrupt verification snapshot
    mock.method(fs, 'existsSync', (target) => {
        if (String(target).endsWith(snapshotSuffix)) return true;
        return realExistsSync(target);
    });
    mock.method(fs, 'readFileSync', (target, enc) => {
        if (String(target).endsWith(snapshotSuffix)) return '{not valid json';
        return realReadFileSync(target, enc);
    });
    const corruptSnapshot = loadCvData();
    assert.equal(corruptSnapshot.githubProjectVerification, undefined);
    mock.restoreAll();

    mock.method(fs, 'existsSync', (target) => {
        if (String(target).endsWith(snapshotSuffix)) return true;
        return realExistsSync(target);
    });
    mock.method(fs, 'readFileSync', (target, enc) => {
        if (String(target).endsWith(snapshotSuffix)) return '{}';
        return realReadFileSync(target, enc);
    });
    const emptySnapshot = loadCvData();
    assert.deepEqual(emptySnapshot.githubProjectVerification, {});
    mock.restoreAll();
});

test('browser resolveChromeExecutable and launchChromium cover env, playwright, fallback, and undefined paths', async (t) => {
    const { chromium } = require('playwright');
    const origEnv = process.env.CHROME_PATH;
    t.after(() => {
        mock.restoreAll();
        if (origEnv === undefined) delete process.env.CHROME_PATH;
        else process.env.CHROME_PATH = origEnv;
    });

    // 1. CHROME_PATH exists
    process.env.CHROME_PATH = '/fake/env-chrome';
    mock.method(fs, 'existsSync', (p) => p === '/fake/env-chrome');
    assert.equal(resolveChromeExecutable(), '/fake/env-chrome');
    mock.restoreAll();

    // 2. Playwright executablePath exists (when CHROME_PATH unset or missing)
    process.env.CHROME_PATH = '/missing/env-chrome';
    mock.method(chromium, 'executablePath', () => '/fake/pw-chrome');
    mock.method(fs, 'existsSync', (p) => p === '/fake/pw-chrome');
    assert.equal(resolveChromeExecutable(), '/fake/pw-chrome');
    mock.restoreAll();

    // 3. System fallback candidate exists
    delete process.env.CHROME_PATH;
    mock.method(chromium, 'executablePath', () => '');
    mock.method(fs, 'existsSync', (p) => p === '/usr/bin/chromium');
    assert.equal(resolveChromeExecutable(), '/usr/bin/chromium');
    mock.restoreAll();

    // 4. None exists -> returns undefined, launchChromium omits executablePath
    mock.method(chromium, 'executablePath', () => '/nonexistent/pw');
    mock.method(fs, 'existsSync', () => false);
    assert.equal(resolveChromeExecutable(), undefined);
    let launchedOpts = null;
    mock.method(chromium, 'launch', async (opts) => {
        launchedOpts = opts;
        return { close: async () => {} };
    });
    await launchChromium();
    assert.equal('executablePath' in launchedOpts, false);
    assert.deepEqual(launchedOpts.args, ['--no-sandbox', '--disable-dev-shm-usage']);
    mock.restoreAll();

    // 5. Found executablePath -> launchChromium forwards executablePath
    process.env.CHROME_PATH = '/fake/env-chrome';
    mock.method(fs, 'existsSync', (p) => p === '/fake/env-chrome');
    mock.method(chromium, 'launch', async (opts) => {
        launchedOpts = opts;
        return { close: async () => {} };
    });
    await launchChromium();
    assert.equal(launchedOpts.executablePath, '/fake/env-chrome');
});

test('layout helpers and renderDocument cover all CI statuses, depths, routes, locales, and options', () => {
    const data = loadCvData();
    const locales = loadLocales(data);
    assert.ok(FONT_SUBSETS.length > 0);

    const en = localize(data, 'en', locales.en);
    const ru = localize(data, 'ru', locales.ru);

    assert.equal(assetPrefix(en, 0), '');
    assert.equal(assetPrefix(en, 1), '../');
    assert.equal(assetPrefix(ru, 0), '../');
    assert.equal(defaultCvHref(en), 'assets/pdf/Denis-Stepulenok-CV-EN.pdf');
    assert.equal(defaultCvHref(ru, 1), '../../assets/pdf/Denis-Stepulenok-CV-RU.pdf');
    assert.equal(pageUrl(en), `${en.site.baseUrl}/`);
    assert.equal(pageUrl(en, 'skills/'), `${en.site.baseUrl}/skills/`);

    assert.equal(displayCiStatus(en, 'Passing'), 'Passing');
    assert.equal(displayCiStatus(en, 'Failing'), 'Failing');
    assert.equal(displayCiStatus(en, 'Cancelled'), 'Cancelled');
    assert.equal(displayCiStatus(en, 'UnknownStatus'), 'Not verified');

    const homeHtml = renderDocument(en, {
        title: 'Home',
        description: 'Desc',
        bodyHtml: '<main-body/>',
    });
    assert.match(homeHtml, /<html lang="en">/);
    assert.ok(!homeHtml.includes('application/ld+json'));

    // Also test translated cv subpage fallback when route isn't localized (e.g. cv/full.html)
    const fullCvHtml = renderDocument(en, {
        depth: 1,
        canonicalPath: 'cv/full.html',
        title: 'Full CV',
        description: 'Desc',
        downloadHref: '../custom.pdf',
        jsonLd: { '@context': 'https://schema.org' },
        bodyHtml: '<p>Full CV</p>',
    });
    assert.match(fullCvHtml, /href="\.\.\/custom\.pdf"/);
    assert.match(fullCvHtml, /application\/ld\+json/);
    assert.match(fullCvHtml, /ru\/cv\/index\.html/);

    const roleHtml = renderDocument(en, {
        depth: 1,
        canonicalPath: 'role-alignment/',
        title: 'Roles',
        description: 'Desc',
        bodyHtml: '<p>Roles</p>',
    });
    assert.match(roleHtml, /role-alignment\.json/);

    const variantHtml = renderDocument(ru, {
        depth: 1,
        canonicalPath: 'cv/general.html',
        title: 'CV',
        description: 'Desc',
        bodyHtml: '<p>CV</p>',
    });
    assert.match(variantHtml, /<html lang="ru">/);
});
