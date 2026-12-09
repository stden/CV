const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { ROOT_DIR, escapeHtml, escapeXml, loadCvData, relPrefix } = require('../scripts/lib/utils');
const { NAV_ITEMS, renderHeader, renderFooter, renderDocument } = require('../scripts/lib/layout');
const { resolveChromeExecutable, launchChromium } = require('../scripts/lib/browser');
const diagrams = require('../scripts/build-project-diagrams');
const techPages = require('../scripts/build-tech-pages');
const buildSite = require('../scripts/build-site');
const buildPdfs = require('../scripts/build-pdfs');

test('scripts/lib/utils handles HTML/XML escaping, relative prefixes, and data loading/validation', (t) => {
    assert.equal(escapeHtml(`<&"'>`), '&lt;&amp;&quot;&#39;&gt;');
    assert.equal(escapeHtml(null), '');
    assert.equal(escapeXml(`<&">`), '&lt;&amp;&quot;&gt;');
    assert.equal(escapeXml(undefined), '');
    assert.equal(relPrefix(-1), '');
    assert.equal(relPrefix(0), '');
    assert.equal(relPrefix(2), '../../');

    const data = loadCvData();
    assert.ok(data.profile.name);

    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-utils-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    fs.mkdirSync(path.join(tmpRoot, 'data'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'data', 'cv.json'), JSON.stringify({ profile: {} }));
    assert.throws(() => loadCvData(tmpRoot), /Invalid data\/cv\.json structure/);
});

test('scripts/lib/layout renders header, footer, and complete HTML document with and without optional metadata', () => {
    const data = loadCvData();
    assert.equal(NAV_ITEMS.length, 7);

    const headerDefault = renderHeader(data);
    assert.match(headerDefault, /href="assets\/pdf\/Denis-Stepulenok-Senior-Java-Engineer\.pdf"/);
    const headerNested = renderHeader(data, { depth: 1, downloadHref: '../custom.pdf' });
    assert.match(headerNested, /href="\.\.\/index\.html#overview"/);
    assert.match(headerNested, /href="\.\.\/custom\.pdf"/);

    const footerDefault = renderFooter(data);
    assert.match(footerDefault, /href="cv\/index\.html"/);
    const footerNested = renderFooter(data, { depth: 2 });
    assert.match(footerNested, /href="\.\.\/\.\.\/cv\/index\.html"/);

    const docBare = renderDocument(data, {
        title: 'Test Title',
        description: 'Test Desc',
        bodyHtml: '<p>Body</p>',
    });
    assert.doesNotMatch(docBare, /application\/ld\+json/);
    assert.match(docBare, new RegExp(`<link rel="canonical" href="${data.site.baseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/">`));

    const docFull = renderDocument(data, {
        depth: 1,
        title: 'Full Title',
        description: 'Full Desc',
        canonicalPath: 'cv/test.html',
        ogType: 'article',
        jsonLd: { '@type': 'WebPage' },
        downloadHref: '../x.pdf',
        bodyHtml: '<p>Main</p>',
    });
    assert.match(docFull, /application\/ld\+json/);
    assert.match(docFull, /cv\/test\.html/);
});

test('scripts/lib/browser resolves Chrome executables across priority branches and launches Chromium', async () => {
    assert.equal(
        resolveChromeExecutable({
            env: { CHROME_PATH: '/custom/chrome' },
            existsSync: (p) => p === '/custom/chrome',
            executablePath: () => '/pw/chrome',
        }),
        '/custom/chrome'
    );
    assert.equal(
        resolveChromeExecutable({
            env: {},
            existsSync: (p) => p === '/pw/chrome',
            executablePath: () => '/pw/chrome',
        }),
        '/pw/chrome'
    );
    assert.equal(
        resolveChromeExecutable({
            env: {},
            existsSync: (p) => p === '/usr/bin/chromium',
            executablePath: () => '',
        }),
        '/usr/bin/chromium'
    );
    assert.equal(
        resolveChromeExecutable({
            env: {},
            existsSync: () => false,
            executablePath: () => '',
        }),
        undefined
    );

    const launchCalls = [];
    const fakeLauncher = {
        async launch(opts) {
            launchCalls.push(opts);
            return { fake: true };
        },
    };
    await launchChromium({
        launcher: fakeLauncher,
        env: { CHROME_PATH: '/opt/chrome' },
        existsSync: (p) => p === '/opt/chrome',
        executablePath: () => '',
    });
    await launchChromium({
        launcher: fakeLauncher,
        env: {},
        existsSync: () => false,
    });
    assert.equal(launchCalls[0].executablePath, '/opt/chrome');
    assert.equal('executablePath' in launchCalls[1], false);
    resolveChromeExecutable({ env: {}, existsSync: () => false });
});

test('scripts/build-project-diagrams and scripts/build-tech-pages generate expected outputs in isolated temp dirs', (t) => {
    const data = loadCvData();
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-diag-tech-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const singleNodeDiagram = {
        slug: 'single',
        title: 'Single',
        originLabel: 'Personal',
        label: 'Single node',
        nodes: [{ id: 'n1', title: 'Only', detail: 'Detail' }],
    };
    assert.doesNotMatch(diagrams.renderStandaloneSvg(singleNodeDiagram), /<line class="link"/);
    assert.doesNotMatch(diagrams.renderInteractiveSvg(singleNodeDiagram), /<line /);

    const diagLogs = [];
    diagrams.main({ rootDir: tmpRoot, data, logger: { log: (m) => diagLogs.push(m) } });
    assert.equal(diagLogs.length, 1);
    for (const d of data.architectureDiagrams) {
        assert.ok(fs.existsSync(path.join(tmpRoot, 'assets', 'images', 'projects', `${d.slug}.svg`)));
    }

    assert.match(techPages.renderHeaderIcon({ title: 'Rust', slug: 'rust', logo: true }), /<img /);
    assert.match(techPages.renderHeaderIcon({ title: 'SQL', slug: 'sql', logo: false }), /brand-mark/);
    const noOfficialHtml = techPages.renderTechPage(data, {
        ...data.technologies[0],
        official: '',
    });
    assert.doesNotMatch(noOfficialHtml, /Official documentation/);

    const techLogs = [];
    techPages.main({ rootDir: tmpRoot, data, logger: { log: (m) => techLogs.push(m) } });
    assert.equal(techLogs.length, 1);
    for (const tech of data.technologies) {
        assert.ok(fs.existsSync(path.join(tmpRoot, 'tech', `${tech.slug}.html`)));
    }
});

test('scripts/build-site renders full static site into temp dir and covers optional branches', (t) => {
    const data = loadCvData();
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-site-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    const logs = [];
    buildSite.main({ rootDir: tmpRoot, data, logger: { log: (m) => logs.push(m) } });
    assert.equal(logs.length, 1);
    assert.ok(fs.existsSync(path.join(tmpRoot, 'index.html')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'cv', 'index.html')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'assets', 'images', 'og-preview.svg')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'assets', 'fonts', 'inter-latin-wght-normal.woff2')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'sitemap.xml')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'robots.txt')));

    // Exercise conditional branches on cloned synthetic data
    const altData = JSON.parse(JSON.stringify(data));
    altData.profile.availability = {
        showOpenToWork: true,
        statusText: 'Open to Senior Backend roles',
        workAuthorisation: 'EU Authorized',
        relocation: 'Remote/Hybrid',
    };
    altData.experience[0].url = '';
    altData.experience[0].companyNote = '';
    altData.experience[0].additionalTechnologies = [];
    const primaryNoNote = altData.experience[1];
    assert.ok(primaryNoNote);
    const compactRole = altData.experience.find((r) => r.compact);
    if (compactRole) compactRole.url = '';
    altData.caseStudies[0].scopeType = 'reference';
    altData.githubProjects[0].secondaryLanguages = undefined;
    altData.skills[0].items.push({ name: 'Custom Tool Unmapped', tier: 'familiar' });

    const heroAvail = buildSite.renderHero(altData);
    assert.match(heroAvail, /hero-availability/);
    assert.match(heroAvail, /EU Authorized/);

    altData.profile.availability = { showOpenToWork: true, statusText: 'Available' };
    assert.doesNotMatch(buildSite.renderHero(altData), /undefined/);

    altData.profile.availability = undefined;
    assert.doesNotMatch(buildSite.renderHero(altData), /hero-availability/);

    const techLookup = buildSite.buildTechSlugLookup(altData);
    const chips = buildSite.renderTechChips(['Java', 'Custom Tool Unmapped'], techLookup, 1);
    assert.match(chips, /<a class="badge" href="\.\.\/tech\/java\.html">/);
    assert.match(chips, /<span class="badge">Custom Tool Unmapped<\/span>/);

    const expHtml = buildSite.renderExperience(altData, techLookup);
    const firstArticle = expHtml.split('</article>')[0];
    assert.doesNotMatch(firstArticle, /Additional role technologies/);
    assert.match(expHtml, /Additional role technologies/);

    const projHtml = buildSite.renderProjects(altData);
    assert.match(projHtml, /class="case-scope"/);

    const skillsHtml = buildSite.renderSkills(altData);
    assert.match(skillsHtml, /Custom Tool Unmapped/);

    const fullVariant = altData.variants.find((v) => v.includeCompactRoles);
    const shortVariant = altData.variants.find((v) => !v.includeCompactRoles);
    assert.ok(fullVariant && shortVariant);
    const fullPage = buildSite.renderVariantPage(altData, fullVariant, techLookup);
    const shortPage = buildSite.renderVariantPage(altData, shortVariant, techLookup);
    assert.ok(fullPage.length > 0 && shortPage.length > 0);
});

test('scripts/build-pdfs renders variant PDF HTML and drives Playwright lifecycle with and without font/OG SVG', async (t) => {
    const data = loadCvData();
    const fullVariant = data.variants.find((v) => v.slug === 'full');
    const shortVariant = data.variants.find((v) => v.slug !== 'full' && !v.includeCompactRoles);
    assert.ok(fullVariant && shortVariant);

    const htmlFull = buildPdfs.renderPdfHtml(data, fullVariant, 'AAAA');
    assert.match(htmlFull, /@font-face/);
    const altData = JSON.parse(JSON.stringify(data));
    altData.experience[0].companyNote = '';
    altData.experience[0].additionalTechnologies = [];
    altData.experience[1].projectTechnologies = [];
    const htmlNoFont = buildPdfs.renderPdfHtml(altData, shortVariant, '');
    assert.doesNotMatch(htmlNoFont, /@font-face/);

    const tmpWithAssets = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pdfs-yes-'));
    t.after(() => fs.rmSync(tmpWithAssets, { recursive: true, force: true }));
    fs.mkdirSync(path.join(tmpWithAssets, 'assets', 'fonts'), { recursive: true });
    fs.mkdirSync(path.join(tmpWithAssets, 'assets', 'images'), { recursive: true });
    fs.copyFileSync(
        path.join(ROOT_DIR, 'assets', 'fonts', 'inter-latin-wght-normal.woff2'),
        path.join(tmpWithAssets, 'assets', 'fonts', 'inter-latin-wght-normal.woff2')
    );
    fs.writeFileSync(path.join(tmpWithAssets, 'assets', 'images', 'og-preview.svg'), '<svg></svg>');

    let pdfCount = 0;
    let screenshotCalled = false;
    let closedCount = 0;
    const fakeLaunch = async () => ({
        async newContext() {
            return {
                async newPage() {
                    return {
                        async setContent() {},
                        async pdf({ path: outPath }) {
                            pdfCount += 1;
                            fs.writeFileSync(outPath, '%PDF-1.4\n');
                        },
                        async setViewportSize() {},
                        async screenshot({ path: shotPath }) {
                            screenshotCalled = true;
                            fs.writeFileSync(shotPath, 'PNG');
                        },
                    };
                },
            };
        },
        async close() {
            closedCount += 1;
        },
    });

    const logs = [];
    await buildPdfs.main({ rootDir: tmpWithAssets, data, launch: fakeLaunch, logger: { log: (m) => logs.push(m) } });
    assert.equal(pdfCount, data.variants.length);
    assert.equal(screenshotCalled, true);
    assert.equal(closedCount, 1);
    assert.equal(logs.length, data.variants.length + 1);

    // Without font file or og-preview.svg, and throwing mid-run to verify finally browser.close()
    const tmpBare = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pdfs-no-'));
    t.after(() => fs.rmSync(tmpBare, { recursive: true, force: true }));
    screenshotCalled = false;
    await buildPdfs.main({ rootDir: tmpBare, data, launch: fakeLaunch, logger: { log: () => {} } });
    assert.equal(screenshotCalled, false);
    assert.equal(closedCount, 2);

    const failingLaunch = async () => ({
        async newContext() {
            return {
                async newPage() {
                    return {
                        async setContent() {
                            throw new Error('render failed');
                        },
                    };
                },
            };
        },
        async close() {
            closedCount += 1;
        },
    });
    await assert.rejects(
        buildPdfs.main({ rootDir: tmpBare, data, launch: failingLaunch, logger: { log: () => {} } }),
        /render failed/
    );
    assert.equal(closedCount, 3);

    // runCliMain resolves cleanly and reports error + exit(1) on rejection
    const cliErrors = [];
    const cliExits = [];
    await buildPdfs.runCliMain({
        run: async () => {},
        logger: { error: (e) => cliErrors.push(e) },
        exit: (c) => cliExits.push(c),
    });
    assert.deepEqual(cliExits, []);
    await buildPdfs.runCliMain({
        run: async () => { throw new Error('cli-pdf-fail'); },
        logger: { error: (e) => cliErrors.push(e) },
        exit: (c) => cliExits.push(c),
    });
    assert.equal(cliErrors.length, 1);
    assert.deepEqual(cliExits, [1]);
});
