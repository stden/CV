const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { ROOT_DIR, loadCvData } = require('../scripts/lib/utils');
const { loadLocales, localize, localeCodes } = require('../scripts/lib/i18n');
const { createPublicProfile } = require('../scripts/lib/public-profile');

const diagrams = require('../scripts/build-project-diagrams');
const techPages = require('../scripts/build-tech-pages');
const articlesMod = require('../scripts/build-articles');
const profileMod = require('../scripts/build-profile');
const siteMod = require('../scripts/build-site');
const pdfsMod = require('../scripts/build-pdfs');
const jobCvMod = require('../scripts/build-job-cv');

const preload = path.join(__dirname, 'helpers', 'cli-redirect.js');

function runCli(scriptName, args = [], extraEnv = {}) {
    return spawnSync(process.execPath, ['--require', preload, path.join(ROOT_DIR, 'scripts', scriptName), ...args], {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        env: { ...process.env, ...extraEnv },
    });
}

test('build-project-diagrams covers fitText, renderStandaloneSvg, renderInteractiveSvg, main, and CLI', (t) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-diag-'));
    t.after(() => fs.rmSync(out, { recursive: true, force: true }));

    assert.equal(diagrams.fitText('short', 42), '');
    assert.match(diagrams.fitText('x'.repeat(50), 42), /textLength="340"/);

    const data = loadCvData();
    const locales = loadLocales(data);
    const ru = localize(data, 'ru', locales.ru);
    assert.match(diagrams.renderStandaloneSvg(ru.architectureDiagrams[0], 'ru'), /xml:lang="ru"/);
    assert.match(diagrams.renderStandaloneSvg(data.architectureDiagrams[0]), /xml:lang="en"/);
    assert.match(diagrams.renderInteractiveSvg(ru.architectureDiagrams[0]), /class="arch-node"/);

    diagrams.main(out);
    assert.ok(fs.existsSync(path.join(out, 'ru', `${data.architectureDiagrams[0].slug}.svg`)));

    const cliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-diag-cli-'));
    t.after(() => fs.rmSync(cliOut, { recursive: true, force: true }));
    const res = runCli('build-project-diagrams.js', [], { CV_TEST_OUT_ROOT: cliOut });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(cliOut, 'assets', 'images', 'projects', 'ru', `${data.architectureDiagrams[0].slug}.svg`)));
});

test('build-tech-pages covers renderHeaderIcon, renderTechPage (with/without official URL), main, and CLI', (t) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-tech-'));
    t.after(() => fs.rmSync(out, { recursive: true, force: true }));

    const data = loadCvData();
    const en = localize(data, 'en', loadLocales(data).en);
    const withLogo = en.technologies.find((item) => item.logo);
    const withoutLogo = { ...withLogo, logo: false, official: '' };
    assert.match(techPages.renderHeaderIcon(en, withLogo), /class="tech-logo"/);
    assert.match(techPages.renderHeaderIcon(en, withoutLogo), /class="brand-mark"/);
    assert.doesNotMatch(techPages.renderTechPage(en, withoutLogo), /btn-secondary/);
    assert.match(techPages.renderTechPage(en, withLogo), /btn-secondary/);

    techPages.main(out);
    assert.ok(fs.existsSync(path.join(out, 'tech', `${withLogo.slug}.html`)));
    assert.ok(fs.existsSync(path.join(out, 'ru', 'tech', `${withLogo.slug}.html`)));

    const cliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-tech-cli-'));
    t.after(() => fs.rmSync(cliOut, { recursive: true, force: true }));
    const res = runCli('build-tech-pages.js', [], { CV_TEST_OUT_ROOT: cliOut });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(cliOut, 'tech', `${withLogo.slug}.html`)));
});

test('build-articles covers CLI entrypoint, non-English error guard, and buildArticles', (t) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-art-nonen-'));
    t.after(() => fs.rmSync(out, { recursive: true, force: true }));
    const data = loadCvData();
    const ru = localize(data, 'ru', loadLocales(data).ru);
    assert.throws(() => articlesMod.buildArticles(ru, out), /English portfolio data/);

    const cliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-art-cli-'));
    t.after(() => fs.rmSync(cliOut, { recursive: true, force: true }));
    const res = runCli('build-articles.js', [], { CV_TEST_OUT_ROOT: cliOut });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(cliOut, 'articles', 'index.html')));
});

test('build-profile covers roleSources, renderRoleAlignment, main, and CLI', (t) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-prof-'));
    t.after(() => fs.rmSync(out, { recursive: true, force: true }));

    const data = loadCvData();
    const en = localize(data, 'en', loadLocales(data).en);
    const profile = createPublicProfile(data);

    // Cover roleSources with external URL + independent-only & employment-only branches
    const extHtml = profileMod.roleSources([
        {
            evidence: [
                { type: 'public-repository', context: { id: 'gh1', name: 'Repo' }, sourceUrls: ['https://github.com/stden/EntityLocker'] },
            ],
        },
    ], profile.roleAlignment.canonicalProfileUrl);
    assert.match(extHtml, /Independent work/);
    assert.doesNotMatch(extHtml, /Candidate-reported employment/);

    const empHtml = profileMod.roleSources([
        {
            evidence: [
                { type: 'employment', context: { id: 'kn', name: 'KN' }, sourceUrls: [`${profile.roleAlignment.canonicalProfileUrl}experience/#role-kn`] },
            ],
        },
    ], profile.roleAlignment.canonicalProfileUrl);
    assert.match(empHtml, /Candidate-reported employment/);
    assert.doesNotMatch(empHtml, /Independent work/);

    const alignmentHtml = profileMod.renderRoleAlignment(en, profile);
    assert.match(alignmentHtml, /Role alignment/);

    profileMod.main(out);
    assert.ok(fs.existsSync(path.join(out, 'candidate.json')));
    assert.ok(fs.existsSync(path.join(out, 'role-alignment', 'index.html')));

    const cliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-prof-cli-'));
    t.after(() => fs.rmSync(cliOut, { recursive: true, force: true }));
    const res = runCli('build-profile.js', [], { CV_TEST_OUT_ROOT: cliOut });
    assert.equal(res.status, 0, res.stderr);
    assert.ok(fs.existsSync(path.join(cliOut, 'llms.txt')));
});

test('build-site covers all render helpers, edge branches, main into temp dir, and CLI', (t) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-site-'));
    t.after(() => fs.rmSync(out, { recursive: true, force: true }));

    const data = loadCvData();
    const techLookup = siteMod.buildTechSlugLookup(data);
    const locales = loadLocales(data);
    const cloneEn = (mutator) => {
        const copy = structuredClone(data);
        if (mutator) mutator(copy);
        return localize(copy, 'en', locales.en);
    };
    const en = cloneEn();
    const ru = localize(data, 'ru', locales.ru);

    // Cover optional/edge UI data variations in renderers
    const customEn = cloneEn((d) => {
        d.profile.availability = { showOpenToWork: true, statusText: 'Open', workAuthorisation: 'EU', relocation: 'Remote' };
    });
    assert.match(siteMod.renderHero(customEn), /Open &middot; EU &middot; Remote/);

    const customEnMinAvail = cloneEn((d) => {
        d.profile.availability = { showOpenToWork: true, statusText: 'Open' };
    });
    assert.match(siteMod.renderHero(customEnMinAvail), /hero-availability/);

    const customEnNoAvail = cloneEn((d) => {
        d.profile.availability = null;
    });
    assert.doesNotMatch(siteMod.renderHero(customEnNoAvail), /hero-availability/);

    // Experience edge branches: company without url, with companyNote, with approved verifiedAchievements, with/without additionalTechnologies
    customEn.experience[0].url = '';
    customEn.experience[0].companyNote = 'Note';
    customEn.experience[0].verifiedAchievements = [{ publicApproved: true, text: 'Approved achievement', sourceUrl: 'https://example.org', sourceLabel: 'Ref' }];
    customEn.experience[0].additionalTechnologies = [];
    customEn.experience[1].verifiedAchievements = null;
    customEn.experience[1].additionalTechnologies = null;
    customEn.experience.find((r) => r.compact).url = 'https://example.org/compact';
    const expHtml = siteMod.renderExperience(customEn, techLookup, 1);
    assert.match(expHtml, /Approved achievement/);

    // Projects edge branches: verified with ciUrl + latestActivity + verifiedAt; without diagramSlug; without previewSourceUrl; without testsUrl; non-personal scopeType
    const projData = cloneEn((d) => {
        d.caseStudies[0].scopeType = 'team';
        d.caseStudies[0].diagramSlug = '';
        d.githubProjects[0].testsUrl = '';
        d.githubProjects[0].previewSourceUrl = '';
        d.githubProjectVerification = {
            [d.githubProjects[0].name]: {
                ciStatus: 'Passing',
                ciUrl: 'https://github.com/stden/EntityLocker/actions/runs/1',
                latestActivity: '2026-11-30',
                verifiedAt: '2026-12-01',
            },
        };
    });
    const projHtml = siteMod.renderProjects(projData, 1);
    assert.match(projHtml, /2026-11-30/);
    assert.equal(siteMod.renderProjectPreview(en, null), '');
    assert.match(siteMod.renderProjectPreview(en, en.githubProjects.find((p) => p.previewSourceUrl), '../', true), /Source/);

    // Provenance without sourceUrl
    assert.equal(siteMod.renderProvenance(en, { summary: 'Only summary' }), '<p class="provenance">Only summary</p>');

    // Skills with public-repository evidence & missing item techSlug & empty extraCategories
    const skillsData = cloneEn((d) => {
        d.skills[0].items[0].evidence = [{ kind: 'public-repository', ref: 'https://github.com/stden/EntityLocker' }];
    });
    assert.match(siteMod.renderSkills(skillsData, 0), /EntityLocker/);

    // Variant page with skillGroups, no skillGroups & filtered category empty, private project scope, non-en locale, missing repo for caseStudy
    const variantWithGroups = { ...en.variants[0], skillGroups: [{ title: 'Custom', items: ['Java (6–25)', 'UnlinkedSkill'] }], focusHighlights: [], caseStudyIds: ['messenger-archive-search'], githubProjectNames: [] };
    assert.match(siteMod.renderVariantPage(en, variantWithGroups, techLookup), /Custom/);
    const variantMissingCase = { ...en.variants[0], includeCompactRoles: true, caseStudyIds: ['nonexistent-case'], githubProjectNames: [] };
    assert.match(siteMod.renderVariantPage(customEn, variantMissingCase, techLookup), /general/);
    const variantTeamCase = { ...en.variants[0], caseStudyIds: [projData.caseStudies[0].id], githubProjectNames: [] };
    assert.match(siteMod.renderVariantPage(projData, variantTeamCase, techLookup), /case-scope/);
    const variantFull = en.variants.find((v) => v.slug === 'full');
    assert.match(siteMod.renderVariantPage(en, variantFull, techLookup), /Python/);

    // Variant with empty category after filtering (only 1 known skill)
    const variantNarrow = { ...en.variants[0], skillNames: ['Java (6–25)'], githubProjectNames: ['EntityLocker'] };
    assert.match(siteMod.renderVariantPage(en, variantNarrow, techLookup), /Java/);

    // Recruiter projects when caseRepositoryNames has an unmapped entry
    const recData = cloneEn((d) => {
        d.publicProfile.caseRepositoryNames = {};
    });
    assert.match(siteMod.renderRecruiterProjects(recData), /All case studies and repositories/);

    // Unknown detail route throws
    assert.throws(() => siteMod.detailPageDefinition(en, 'unknown', techLookup), /Unknown portfolio detail page/);

    // Non-en CV index page
    assert.match(siteMod.renderCvIndexPage(ru), /cv\/index\.html/);

    // Complete main(out) + CLI
    siteMod.main(out);
    for (const code of localeCodes) {
        assert.ok(fs.existsSync(path.join(out, code === 'en' ? '' : code, 'index.html')));
    }
    assert.ok(fs.existsSync(path.join(out, 'sitemap.xml')));
    assert.ok(fs.existsSync(path.join(out, 'robots.txt')));

    const cliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-site-cli-'));
    t.after(() => fs.rmSync(cliOut, { recursive: true, force: true }));
    const cliRes = runCli('build-site.js', [], { CV_TEST_OUT_ROOT: cliOut });
    assert.equal(cliRes.status, 0, cliRes.stderr);
    assert.ok(fs.existsSync(path.join(cliOut, 'ru', 'index.html')));
});

test('build-pdfs covers embeddedFont, pdfFontCss, renderPdfHtml, printPdf, main, and CLI success/error', async (t) => {
    const out = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pdfs-'));
    t.after(() => fs.rmSync(out, { recursive: true, force: true }));

    const data = loadCvData();
    const locales = loadLocales(data);
    const ru = localize(data, 'ru', locales.ru);

    assert.match(pdfsMod.embeddedFont('AAA', 'U+0-FF'), /unicode-range: U\+0-FF/);
    assert.match(pdfsMod.pdfFontCss([{ data: 'AAA', range: 'U+0-FF' }]), /@font-face/);
    assert.equal(pdfsMod.pdfFontCss(''), '');

    // Variant with empty highlights/cases/repos/compactRoles + verified CI with & without latestActivity + skillGroups + full role with additionalTechnologies
    const customData = structuredClone(data);
    customData.experience[0].companyNote = 'Note';
    customData.githubProjectVerification = {
        EntityLocker: { ciStatus: 'Passing', latestActivity: '2026-12-01' },
        RustShot: { ciStatus: 'Failing' },
    };
    const emptyVariant = {
        slug: 'custom',
        roleTitle: 'Engineer',
        summary: 'Summary',
        focusHighlights: [],
        includeCompactRoles: false,
        skillCategoryOrder: [...data.skills.map((s) => s.id), 'missing-cat'],
        skillNames: ['Java (6–25)', 'Terraform'],
        caseStudyIds: [],
        githubProjectNames: ['EntityLocker', 'RustShot'],
        pdfFilename: 'Custom.pdf',
    };
    const customHtml = pdfsMod.renderPdfHtml({ ...customData, t: undefined, locale: undefined }, emptyVariant, 'FONT', { privateCv: false });
    assert.match(customHtml, /2026-12-01/);
    assert.match(customHtml, /\[Failing\]/);
    assert.match(customHtml, /\(Note\)/);
    // Localized familiarity branch (with data.t present and no skillGroups)
    assert.match(pdfsMod.renderPdfHtml(ru, { ...emptyVariant, skillGroups: undefined }, ''), /Java/);

    const fullVariant = data.variants.find((v) => v.slug === 'full');
    assert.match(pdfsMod.renderPdfHtml(data, fullVariant, ''), /Additional:/);
    const fullNoAddData = structuredClone(data);
    fullNoAddData.experience.forEach((r) => { r.additionalTechnologies = null; });
    assert.doesNotMatch(pdfsMod.renderPdfHtml(fullNoAddData, { ...fullVariant, skillGroups: [] }, ''), /Additional:/);

    const groupVariant = { ...emptyVariant, skillGroups: [{ title: 'Grp', items: ['Java (6–25)'] }] };
    assert.match(pdfsMod.renderPdfHtml(ru, groupVariant, [{ data: 'X', range: 'U+0400' }]), /Grp:/);

    // printPdf with mock page
    const calls = [];
    const mockPage = {
        setContent: async () => calls.push('setContent'),
        evaluate: async (fn) => {
            const origDoc = globalThis.document;
            globalThis.document = { fonts: { ready: Promise.resolve() } };
            try { return await fn(); } finally { globalThis.document = origDoc; }
        },
        pdf: async (opts) => {
            calls.push(opts.path);
            fs.mkdirSync(path.dirname(opts.path), { recursive: true });
            fs.writeFileSync(opts.path, '%PDF-1.4\n');
        },
        setViewportSize: async () => calls.push('viewport'),
        screenshot: async ({ path: p }) => {
            calls.push(p);
            fs.mkdirSync(path.dirname(p), { recursive: true });
            fs.writeFileSync(p, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
        },
    };
    await pdfsMod.printPdf(mockPage, '<html></html>', path.join(out, 'one.pdf'));
    assert.deepEqual(calls, ['setContent', path.join(out, 'one.pdf')]);

    // main() with mock launchChromiumFn and missing asset font fallback (temporarily hide via fs.existsSync? wait asset exists, test both!)
    fs.mkdirSync(path.join(out, 'assets', 'images'), { recursive: true });
    await pdfsMod.main({
        rootDir: out,
        launchChromiumFn: async () => ({
            newContext: async () => ({ newPage: async () => mockPage }),
            close: async () => calls.push('close'),
        }),
    });
    assert.ok(fs.existsSync(path.join(out, 'assets', 'pdf', 'Denis-Stepulenok-CV-EN.pdf')));

    // Also cover main() when assets/fonts/* and og-preview.svg are missing (falls back to node_modules font & skips og rasterization)
    const { mock } = require('node:test');
    const outFallback = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pdfs-fb-'));
    t.after(() => fs.rmSync(outFallback, { recursive: true, force: true }));
    const origExists = fs.existsSync;
    mock.method(fs, 'existsSync', (p) => {
        const s = String(p);
        if (s.includes(path.join('assets', 'fonts')) || s.endsWith('og-preview.svg')) return false;
        return origExists(p);
    });
    try {
        await pdfsMod.main({
            rootDir: outFallback,
            launchChromiumFn: async () => ({
                newContext: async () => ({ newPage: async () => mockPage }),
                close: async () => {},
            }),
        });
    } finally {
        mock.restoreAll();
    }
    assert.ok(fs.existsSync(path.join(outFallback, 'assets', 'pdf', 'Denis-Stepulenok-CV-RU.pdf')));

    // CLI success & error exit via preload
    const cliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pdfs-cli-'));
    t.after(() => fs.rmSync(cliOut, { recursive: true, force: true }));
    const okRes = runCli('build-pdfs.js', [], { CV_TEST_OUT_ROOT: cliOut, CV_TEST_MOCK_BROWSER: '1' });
    assert.equal(okRes.status, 0, okRes.stderr);

    const failRes = runCli('build-pdfs.js', [], { CV_TEST_OUT_ROOT: cliOut, CV_TEST_MOCK_BROWSER: '1', CV_TEST_FAIL_MAIN: '1' });
    assert.equal(failRes.status, 1);
    assert.match(failRes.stderr, /MOCK_BROWSER_FAILED/);
});

test('build-job-cv covers applicationDirectory, buildJobCv success/cleanup, and CLI success/error', async (t) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-job-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    const vacFile = path.join(__dirname, 'fixtures', 'vacancy-example.json');

    // Symlinked applications dir rejected
    const badRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-job-sym-'));
    t.after(() => fs.rmSync(badRoot, { recursive: true, force: true }));
    fs.symlinkSync(tmpRoot, path.join(badRoot, 'applications'));
    await assert.rejects(jobCvMod.applicationDirectory(badRoot), /local directory/);

    // Success path with mock chromium & printPdfFn
    const pkgRel = await jobCvMod.buildJobCv(vacFile, {
        rootDir: tmpRoot,
        launchChromiumFn: async () => ({
            newPage: async () => ({
                route: async (_p, handler) => handler({ abort: () => {} }),
            }),
            close: async () => {},
        }),
        printPdfFn: async (_page, _html, dest) => {
            fs.writeFileSync(dest, '%PDF-1.4\n');
        },
    });
    assert.ok(pkgRel.startsWith('applications/application-'));
    assert.ok(fs.existsSync(path.join(tmpRoot, pkgRel, 'resume.pdf')));

    // Failure during build cleans up created temp directory
    const beforeCount = fs.readdirSync(path.join(tmpRoot, 'applications')).length;
    await assert.rejects(jobCvMod.buildJobCv(vacFile, {
        rootDir: tmpRoot,
        launchChromiumFn: async () => { throw new Error('chrome crashed'); },
    }), /chrome crashed/);
    assert.equal(fs.readdirSync(path.join(tmpRoot, 'applications')).length, beforeCount);

    // CLI success & non-VacancyError failure via preload
    const cliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-job-cli-'));
    t.after(() => fs.rmSync(cliOut, { recursive: true, force: true }));
    const okCli = runCli('build-job-cv.js', [vacFile], { CV_TEST_OUT_ROOT: cliOut, CV_TEST_MOCK_BROWSER: '1' });
    assert.equal(okCli.status, 0, okCli.stderr);
    assert.match(okCli.stdout, /Private application package saved in/);

    const errCli = runCli('build-job-cv.js', [vacFile], { CV_TEST_OUT_ROOT: cliOut, CV_TEST_MOCK_BROWSER: '1', CV_TEST_FAIL_MAIN: '1' });
    assert.equal(errCli.status, 1);
    assert.match(errCli.stderr, /Could not generate the private package/);
});
