const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { ROOT_DIR, escapeHtml, escapeXml, loadCvData, relPrefix } = require('../scripts/lib/utils');
const { NAV_ITEMS, renderHeader, renderFooter, renderDocument } = require('../scripts/lib/layout');
const i18n = require('../scripts/lib/i18n');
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

    // Localized Estonian and Russian rendering + i18n helper checks
    assert.equal(i18n.getLangMeta().code, 'en');
    assert.equal(i18n.getLangMeta('fr').code, 'en');
    assert.equal(i18n.getUiStrings().menu, 'Menu');
    assert.equal(i18n.getUiStrings('fr').menu, 'Menu');
    assert.equal(i18n.buildLanguageLinks()[0].href, 'index.html');
    assert.deepEqual(i18n.buildAlternateUrls('', 'index.html'), []);
    assert.deepEqual(i18n.buildAlternateUrls(data.site.baseUrl, 'tech/java.html'), []);
    assert.equal(i18n.buildAlternateUrls(data.site.baseUrl).length, 4);
    assert.equal(i18n.buildLanguageLinks({ depth: 1, lang: 'en', pagePath: 'tech/java.html' })[1].href, '../ee/index.html#skills');

    const eeData = i18n.loadLocalizedCvData('ee');
    const ruData = i18n.loadLocalizedCvData('ru');
    assert.equal(i18n.loadLocalizedCvData().profile.name, data.profile.name);
    assert.equal(i18n.loadLocalizedCvData('fr').profile.name, data.profile.name);
    assert.equal(eeData.profile.location, 'Tallinn, Eesti');
    assert.equal(ruData.profile.name, 'Денис Степуленок');
    assert.equal(i18n.mergeLocalizedData(data, null), data);
    const partialMerge = i18n.mergeLocalizedData(data, {
        profile: { location: 'CustomLoc' },
        expertise: [{ id: 'unknown', title: 'X' }],
        architectureDiagrams: [{ slug: 'messenger-archive-search', tabTitle: 'AltTab' }],
        engineeringConcepts: [null],
        interests: ['OnlyOne'],
    });
    assert.equal(partialMerge.profile.location, 'CustomLoc');
    assert.equal(partialMerge.interests[0], 'OnlyOne');

    const tmpI18n = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-i18n-'));
    try {
        fs.mkdirSync(path.join(tmpI18n, 'data'), { recursive: true });
        fs.writeFileSync(path.join(tmpI18n, 'data', 'cv.json'), JSON.stringify(data));
        assert.equal(i18n.loadLocalizedCvData('ee', tmpI18n).profile.location, 'Tallinn, Estonia');
    } finally {
        fs.rmSync(tmpI18n, { recursive: true, force: true });
    }

    const docEe = renderDocument(eeData, {
        depth: 1,
        lang: 'ee',
        localeDepth: 0,
        pagePath: 'index.html',
        title: eeData.site.title,
        description: eeData.site.description,
        canonicalPath: 'ee/',
        bodyHtml: '<p>Sisu</p>',
    });
    assert.match(docEe, /<html lang="et">/);
    assert.match(docEe, /class="lang-switcher"/);
    assert.match(docEe, /data-lang-link="ee"[^>]*aria-current="true"/);

    const docRu = renderDocument(ruData, {
        depth: 2,
        lang: 'ru',
        localeDepth: 1,
        pagePath: 'cv/wise.html',
        title: ruData.site.title,
        description: ruData.site.description,
        canonicalPath: 'ru/cv/wise.html',
        bodyHtml: '<p>Контент</p>',
    });
    assert.match(docRu, /<html lang="ru">/);
    assert.match(docRu, /data-lang-link="ru"[^>]*aria-current="true"/);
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
    assert.ok(fs.existsSync(path.join(tmpRoot, 'ee', 'index.html')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'ee', 'cv', 'wise.html')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'ru', 'index.html')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'ru', 'cv', 'wise.html')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'assets', 'images', 'og-preview.svg')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'assets', 'fonts', 'inter-latin-wght-normal.woff2')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'assets', 'fonts', 'inter-latin-ext-wght-normal.woff2')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'assets', 'fonts', 'inter-cyrillic-wght-normal.woff2')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'sitemap.xml')));
    assert.ok(fs.existsSync(path.join(tmpRoot, 'robots.txt')));

    // Icon resolution & SVG asset coverage checks
    assert.deepEqual(buildSite.resolveTechIcons('Java (6–25)'), ['java']);
    assert.deepEqual(buildSite.resolveTechIcons('Spring Boot'), ['spring-boot']);
    assert.deepEqual(buildSite.resolveTechIcons('RabbitMQ & Kafka'), ['rabbitmq', 'kafka']);
    assert.deepEqual(buildSite.resolveTechIcons('PostgreSQL & Oracle'), ['postgresql', 'oracle']);
    assert.deepEqual(buildSite.resolveTechIcons('Docker & Kubernetes'), ['docker', 'kubernetes']);
    assert.deepEqual(buildSite.resolveTechIcons('Python & Rust'), ['python', 'rust']);
    assert.deepEqual(buildSite.resolveTechIcons('AI / MCP'), ['ai-mcp']);
    assert.deepEqual(buildSite.resolveTechIcons('Java Spring Docker Kubernetes'), ['spring', 'java']);
    assert.deepEqual(buildSite.resolveTechIcons(''), []);
    assert.deepEqual(buildSite.resolveTechIcons('Custom Tool Unmapped'), []);
    assert.equal(buildSite.renderTechIcons('Custom Tool Unmapped'), '');
    assert.match(buildSite.renderTechIcons('Java (6–25)', 0, { eager: true }), /assets\/images\/tech\/java\.svg/);
    assert.match(buildSite.renderTechIcons('Java (6–25)', 1), /\.\.\/assets\/images\/tech\/java\.svg"[^>]*loading="lazy"/);
    for (const [, slug] of buildSite.TECH_ICON_RULES) {
        assert.ok(fs.existsSync(path.join(ROOT_DIR, 'assets', 'images', 'tech', `${slug}.svg`)), `Missing SVG file for ${slug}`);
    }
    const homeHtml = fs.readFileSync(path.join(tmpRoot, 'index.html'), 'utf8');
    assert.match(homeHtml, /class="tech-icon"/);

    // Also run buildSite with data/i18n directory present in tmpRoot and missing extra fonts
    const tmpLocalizedRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-site-loc-'));
    try {
        fs.mkdirSync(path.join(tmpLocalizedRoot, 'data', 'i18n'), { recursive: true });
        fs.writeFileSync(path.join(tmpLocalizedRoot, 'data', 'cv.json'), JSON.stringify(data));
        fs.copyFileSync(path.join(ROOT_DIR, 'data', 'i18n', 'ee.json'), path.join(tmpLocalizedRoot, 'data', 'i18n', 'ee.json'));
        fs.copyFileSync(path.join(ROOT_DIR, 'data', 'i18n', 'ru.json'), path.join(tmpLocalizedRoot, 'data', 'i18n', 'ru.json'));
        const singleFontDir = path.join(tmpLocalizedRoot, 'font-src');
        fs.mkdirSync(singleFontDir, { recursive: true });
        const singleFont = path.join(singleFontDir, 'inter.woff2');
        fs.writeFileSync(singleFont, 'font');
        buildSite.main({ rootDir: tmpLocalizedRoot, fontSrc: singleFont, logger: { log: () => {} } });
        assert.ok(fs.existsSync(path.join(tmpLocalizedRoot, 'ee', 'index.html')));
        assert.ok(fs.existsSync(path.join(tmpLocalizedRoot, 'ru', 'index.html')));
    } finally {
        fs.rmSync(tmpLocalizedRoot, { recursive: true, force: true });
    }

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

    if (compactRole) {
        compactRole.url = 'https://example.com';
        assert.match(buildSite.renderExperience(altData, techLookup), /href="https:\/\/example\.com"/);
    }

    const cvIndexHtml = buildSite.renderCvIndexPage(data);
    assert.doesNotMatch(cvIndexHtml, /href="wise\.html"/);
    assert.match(cvIndexHtml, /href="senior-java\.html"/);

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

    const seniorJavaVariant = data.variants.find((v) => v.slug === 'senior-java');
    assert.ok(seniorJavaVariant);
    const seniorJavaPage = buildSite.renderVariantPage(data, seniorJavaVariant, techLookup);
    assert.match(seniorJavaPage, /Estonian residence permit/);
    assert.doesNotMatch(seniorJavaPage, /href="wise\.html"/);

    for (const [lang, authRe, englishRe, roleRe] of [
        ['en', /Estonian residence permit/, /Upper Intermediate \(B2\)/, /4 enterprise Java/],
        ['ee', /Eesti elamisluba/, /Kõrgem kesktase \(B2\)/, /4 ettevõtte Java/],
        ['ru', /ВНЖ Эстонии/, /Upper Intermediate, B2/, /4 корпоративных Java/],
    ]) {
        const loc = i18n.loadLocalizedCvData(lang);
        assert.match(loc.profile.availability.workAuthorisation, authRe);
        assert.match(loc.languages.map((l) => l.level).join(' '), englishRe);
        assert.match(loc.experience[0].responsibilities.join(' '), roleRe);
    }
});

test('scripts/build-pdfs renders variant PDF HTML and drives Playwright lifecycle with and without font/OG SVG', async (t) => {
    const data = loadCvData();
    const fullVariant = data.variants.find((v) => v.slug === 'full');
    const shortVariant = data.variants.find((v) => v.slug !== 'full' && !v.includeCompactRoles);
    assert.ok(fullVariant && shortVariant);

    const htmlFull = buildPdfs.renderPdfHtml(data, fullVariant, 'AAAA');
    assert.match(htmlFull, /@font-face/);
    assert.match(htmlFull, /Estonian residence permit/);
    assert.match(htmlFull, /github\.com\/stden/);
    assert.ok(htmlFull.indexOf('Professional Experience') < htmlFull.indexOf('Technical Skills'));
    const altData = JSON.parse(JSON.stringify(data));
    altData.profile.availability = undefined;
    altData.experience[0].companyNote = '';
    altData.experience[0].additionalTechnologies = [];
    altData.experience[1].projectTechnologies = [];
    const htmlNoFont = buildPdfs.renderPdfHtml(altData, shortVariant, '');
    assert.doesNotMatch(htmlNoFont, /@font-face/);
    assert.doesNotMatch(htmlNoFont, /Estonian residence permit/);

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

test('builder CLI entrypoints run cleanly when executed as main without mutating repo files', async (t) => {
    function runAsMain(modulePath) {
        const orig = require.cache[modulePath];
        delete require.cache[modulePath];
        try {
            return Module._load(modulePath, null, true);
        } finally {
            if (orig) require.cache[modulePath] = orig;
            else delete require.cache[modulePath];
        }
    }

    const writeMock = t.mock.method(fs, 'writeFileSync', () => {});
    const copyMock = t.mock.method(fs, 'copyFileSync', () => {});
    const mkdirMock = t.mock.method(fs, 'mkdirSync', () => {});
    const logMock = t.mock.method(console, 'log', () => {});
    try {
        runAsMain(require.resolve('../scripts/build-project-diagrams.js'));
        runAsMain(require.resolve('../scripts/build-tech-pages.js'));
        runAsMain(require.resolve('../scripts/build-site.js'));
        assert.ok(writeMock.mock.callCount() > 10);
    } finally {
        writeMock.mock.restore();
        copyMock.mock.restore();
        mkdirMock.mock.restore();
        logMock.mock.restore();
    }

    // build-pdfs.js async main entrypoint
    const browserMod = require('../scripts/lib/browser');
    let resolveDone;
    const donePromise = new Promise((resolve) => {
        resolveDone = resolve;
    });
    const launchMock = t.mock.method(browserMod, 'launchChromium', async () => ({
        async newContext() {
            return {
                async newPage() {
                    return {
                        async setContent() {},
                        async pdf() {},
                        async setViewportSize() {},
                        async screenshot() {},
                    };
                },
            };
        },
        async close() {
            resolveDone();
        },
    }));
    const pdfMkdirMock = t.mock.method(fs, 'mkdirSync', () => {});
    const pdfLogMock = t.mock.method(console, 'log', () => {});
    try {
        runAsMain(require.resolve('../scripts/build-pdfs.js'));
        await donePromise;
        assert.equal(launchMock.mock.callCount(), 1);
    } finally {
        launchMock.mock.restore();
        pdfMkdirMock.mock.restore();
        pdfLogMock.mock.restore();
    }
});
