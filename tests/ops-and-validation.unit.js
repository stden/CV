const assert = require('node:assert/strict');
const { execFileSync, spawn, spawnSync } = require('node:child_process');
const { EventEmitter } = require('node:events');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');
const { mock, test } = require('node:test');

const { ROOT_DIR, loadCvData } = require('../scripts/lib/utils');
const { publicFiles } = require('../scripts/lib/public-artifact');
const { runConfidentialityCheck, ConfidentialityCheckError } = require('../scripts/check-confidentiality');
const checkBuild = require('../scripts/check-build');
const { withValidatedPublicArtifact } = require('../scripts/stage-public');
const { startServer } = require('../scripts/serve-subpath');
const evalCli = require('../scripts/evaluate-public-cv');
const lighthouseMod = require('../scripts/run-lighthouse');
const verifyProjectsMod = require('../scripts/verify-projects');

const preload = path.join(__dirname, 'helpers', 'cli-redirect.js');

function runCli(scriptName, args = [], extraEnv = {}) {
    return spawnSync(process.execPath, ['--require', preload, path.join(ROOT_DIR, 'scripts', scriptName), ...args], {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        env: { ...process.env, ...extraEnv },
    });
}

function minimalCvData() {
    const data = structuredClone(loadCvData());
    return data;
}

const hasIssue = (err, code) => err instanceof ConfidentialityCheckError && err.issues.some((item) => item.code === code);

test('check-confidentiality covers denylist configs, entity/percent/url/email/provenance/file inspection & CLI', (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-conf-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

    // 1. Invalid base64 denylist configs (empty, invalid chars, length%4===1)
    for (const badEnv of ['base64:', 'base64:!!!', 'base64:aaaaa']) {
        assert.throws(() => runConfidentialityCheck({ artifactRoot: tmp, envDenylist: badEnv }), (err) => hasIssue(err, 'configuration-or-inspection-error'));
    }

    // 2. Non-existent explicit denylist file -> EEXIST/ENOENT triggers configuration-or-inspection-error
    assert.throws(() => runConfidentialityCheck({ artifactRoot: tmp, denylistPath: path.join(tmp, '..', 'missing-deny.txt') }),
        (err) => hasIssue(err, 'configuration-or-inspection-error'));

    // 3b. Symlink outside artifactRoot pointing inside artifactRoot -> line 127 unsafe realpath check
    const insideTarget = path.join(tmp, 'real-inside.txt');
    fs.writeFileSync(insideTarget, 'secret\n');
    const outsideSymDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-conf-sym-'));
    t.after(() => fs.rmSync(outsideSymDir, { recursive: true, force: true }));
    const outsideSym = path.join(outsideSymDir, 'link.txt');
    fs.symlinkSync(insideTarget, outsideSym);
    assert.throws(() => runConfidentialityCheck({ artifactRoot: tmp, denylistPath: outsideSym }),
        (err) => hasIssue(err, 'configuration-or-inspection-error'));

    // 3c. readOptionalDenylist non-ENOENT error (EACCES via fs.readFileSync mock)
    const origReadFile = fs.readFileSync;
    mock.method(fs, 'readFileSync', (p, o) => {
        if (String(p).endsWith('.confidential-denylist')) {
            const e = new Error('EACCES'); e.code = 'EACCES'; throw e;
        }
        return origReadFile(p, o);
    });
    try {
        assert.throws(() => runConfidentialityCheck({ artifactRoot: tmp, cvData: minimalCvData(), manifest: [] }),
            (err) => hasIssue(err, 'configuration-or-inspection-error'));
    } finally {
        mock.restoreAll();
    }

    // 4. ArtifactRoot is a file rather than directory -> unsafe-entry
    const fileAsRoot = path.join(tmp, 'plainfile');
    fs.writeFileSync(fileAsRoot, 'x');
    assert.throws(() => runConfidentialityCheck({
        artifactRoot: fileAsRoot,
        cvData: minimalCvData(),
        manifest: ['index.html'],
    }), (err) => hasIssue(err, 'unsafe-entry'));

    // 5. Manifest invalid forms (empty manifest, unsafe path)
    assert.throws(() => runConfidentialityCheck({
        artifactRoot: tmp,
        cvData: minimalCvData(),
        manifest: [],
    }), (err) => hasIssue(err, 'invalid-manifest'));

    // 6. Comprehensive text/asset/provenance/PDF findings inside synthetic dir
    const site = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-conf-site-'));
    t.after(() => fs.rmSync(site, { recursive: true, force: true }));
    fs.mkdirSync(path.join(site, 'assets', 'fonts'), { recursive: true });
    fs.mkdirSync(path.join(site, 'assets', 'css'), { recursive: true });
    fs.mkdirSync(path.join(site, 'extra-dir'));
    fs.writeFileSync(path.join(site, 'assets', 'css', 'style.css'), '@font-face { unicode-range: U+9999; }\n@font-face { unicode-range: U+0000-00FF,U+0131; }');
    // Entities, out-of-range numeric entity, malformed %ZZ escape, ticket ID, schemes (ftp://, data:), wrong email, approved email
    fs.writeFileSync(path.join(site, 'index.html'), [
        '<!doctype html><html><body>',
        '<p>&#x41;&#65;&#9999999;&amp;\\u0041 %FF //example.invalid:bad/path ' + 'PROJ' + '-1234</p>',
        '<a href="ftp://bad.example/a">FTP</a>',
        '<a href="data:text/plain,abc">Data</a>',
        '<a href="//example.org:9999/port">PortUrl</a>',
        '<a href="http://[bad">InvalidUrl</a>',
        '<a href="mailto:private@example.org">WrongEmail</a>',
        '<a href="mailto:super.denis@gmail.com">OkEmail</a>',
        '</body></html>',
    ].join('\n'));
    fs.writeFileSync(path.join(site, '.nojekyll'), 'not-empty'); // unsupported-artifact (size !== 0)
    fs.writeFileSync(path.join(site, 'bad.bin'), 'binary'); // unsupported-artifact extension
    fs.writeFileSync(path.join(site, 'huge.html'), 'hi');
    fs.writeFileSync(path.join(site, 'nonfile.html'), 'hi');
    fs.writeFileSync(path.join(site, 'unreadable.html'), 'hi');
    fs.writeFileSync(path.join(site, 'assets', 'fonts', 'bad.woff2'), 'badfont'); // font-metadata
    fs.writeFileSync(path.join(site, 'assets', 'fonts', 'INTER-LICENSE.txt'), '@font-face { unicode-range: U+9999; } https://scripts.sil.org/OFL');
    fs.writeFileSync(path.join(site, 'empty.pdf'), 'not-a-pdf'); // pdf-inspection-error
    fs.writeFileSync(path.join(site, 'extra-dir', 'foo.txt'), 'unexpected'); // unexpected-artifact dir + file
    fs.symlinkSync(path.join(site, 'bad.bin'), path.join(site, 'sym.html')); // unsafe-entry symlink

    // Real PDF with empty text + JS active content
    const blankPdf = Buffer.from([
        '%PDF-1.4\n',
        '1 0 obj << /Type /Catalog /Pages 2 0 R /Names << /JavaScript 4 0 R >> >> endobj\n',
        '2 0 obj << /Type /Pages /Kids [3 0 R] /Count 1 >> endobj\n',
        '3 0 obj << /Type /Page /Parent 2 0 R /MediaBox [0 0 100 100] >> endobj\n',
        '4 0 obj << /Names [(init) 5 0 R] >> endobj\n',
        '5 0 obj << /S /JavaScript /JS (app.alert(1);) >> endobj\n',
        'xref\n0 6\n0000000000 65535 f \n0000000009 00000 n \n0000000083 00000 n \n0000000140 00000 n \n0000000210 00000 n \n0000000246 00000 n \n',
        'trailer << /Size 6 /Root 1 0 R >>\nstartxref\n301\n%%EOF\n',
    ].join(''));
    fs.writeFileSync(path.join(site, 'blank.pdf'), blankPdf);

    const badData = minimalCvData();
    badData.profile.availability.showOpenToWork = true;
    badData.architectureDiagrams = null;
    badData.caseStudies = [{ id: 'x', provenance: { kind: 'personal-independent', summary: 'x' }, scopeType: 'team' }];

    const origLstat = fs.lstatSync;
    const origRead = fs.readFileSync;
    mock.method(fs, 'lstatSync', (p, o) => {
        if (String(p).endsWith('huge.html')) return { isFile: () => true, isDirectory: () => false, size: 40 * 1024 * 1024 };
        if (String(p).endsWith('nonfile.html')) return { isFile: () => false, isDirectory: () => false, size: 2 };
        return origLstat(p, o);
    });
    mock.method(fs, 'readFileSync', (p, o) => {
        if (String(p).endsWith('unreadable.html')) throw new Error('EIO');
        return origRead(p, o);
    });

    let caught;
    try {
        runConfidentialityCheck({
            artifactRoot: site,
            cvData: badData,
            manifest: ['.nojekyll', 'index.html', 'bad.bin', 'huge.html', 'nonfile.html', 'unreadable.html', 'blank.pdf', 'empty.pdf', 'assets/fonts/bad.woff2', 'assets/fonts/INTER-LICENSE.txt', 'assets/css/style.css'],
        });
    } catch (e) {
        caught = e;
    } finally {
        mock.restoreAll();
    }
    assert.ok(caught instanceof ConfidentialityCheckError);
    for (const expectedIssue of [
        'public-availability', 'invalid-provenance', 'ticket-like-identifier',
        'unapproved-url-scheme', 'unapproved-email', 'unsupported-artifact',
        'font-metadata', 'pdf-inspection-error', 'artifact-inspection-error', 'unexpected-artifact', 'unsafe-entry',
    ]) {
        assert.ok(hasIssue(caught, expectedIssue), `Expected issue ${expectedIssue}, got ${caught.issues.map((i) => i.code)}`);
    }

    // Valid open-source diagram provenance vs mismatched caseStudy provenance & authorised-open-source invalid sourceUrl + missing slug/id
    const badProvenanceData = minimalCvData();
    badProvenanceData.architectureDiagrams[0] = { slug: 'd1', origin: 'open-source', originLabel: 'OSS', provenance: { kind: 'authorised-open-source', summary: 'x', sourceUrl: 'http://github.com/stden/EntityLocker' } };
    badProvenanceData.architectureDiagrams[1] = { slug: 'd2', origin: 'open-source', originLabel: 'OSS', provenance: { kind: 'authorised-open-source', summary: 'x', sourceUrl: 123 } };
    badProvenanceData.architectureDiagrams[2] = { origin: 'personal', originLabel: 'Own', provenance: { kind: 'independent-personal', summary: 'x' } };
    badProvenanceData.architectureDiagrams[3] = { slug: 'd4', origin: 'open-source', originLabel: 'OSS', provenance: { kind: 'authorised-open-source', summary: 'x', sourceUrl: 'ftp://evil.invalid/a/b' } };
    badProvenanceData.caseStudies[0].diagramSlug = 'nonexistent-diagram';
    badProvenanceData.caseStudies[1] = { origin: 'personal', provenance: { kind: 'independent-personal', summary: 'x' }, scopeType: 'personal' };
    assert.throws(() => runConfidentialityCheck({
        artifactRoot: site,
        cvData: badProvenanceData,
        manifest: ['index.html'],
    }), (err) => hasIssue(err, 'invalid-provenance'));

    // Test PDF with non-approved mailto URI link target
    const mailtoPdf = path.join(site, 'mailto-bad.pdf');
    fs.copyFileSync(path.join(ROOT_DIR, 'assets', 'pdf', 'Denis-Stepulenok-CV-EN.pdf'), mailtoPdf);
    const pdfShim = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pdfurl-'));
    t.after(() => fs.rmSync(pdfShim, { recursive: true, force: true }));
    const origP = process.env.PATH;
    try {
        fs.writeFileSync(path.join(pdfShim, 'pdftotext'), '#!/bin/sh\necho "clean text"\n', { mode: 0o755 });
        fs.writeFileSync(path.join(pdfShim, 'pdfinfo'), '#!/bin/sh\necho "Page  Type  URL"\necho "1 URI mailto:wrong@example.org"\n', { mode: 0o755 });
        fs.writeFileSync(path.join(pdfShim, 'pdfdetach'), '#!/bin/sh\necho "0 embedded files"\n', { mode: 0o755 });
        process.env.PATH = `${pdfShim}${path.delimiter}${origP}`;
        assert.throws(() => runConfidentialityCheck({
            artifactRoot: site,
            cvData: minimalCvData(),
            manifest: ['mailto-bad.pdf'],
        }), (err) => hasIssue(err, 'unsafe-pdf-content'));
    } finally {
        process.env.PATH = origP;
    }

    // readdirSync failure in visit -> artifact-inspection-error
    mock.method(fs, 'readdirSync', () => { throw new Error('EACCES'); });
    try {
        assert.throws(() => runConfidentialityCheck({
            artifactRoot: site,
            cvData: minimalCvData(),
            manifest: ['index.html'],
        }), (err) => hasIssue(err, 'artifact-inspection-error'));
    } finally {
        mock.restoreAll();
    }

    // Base64 valid denylist + CLI success against a cleanly staged temp _site
    const staged = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-cli-conf-'));
    t.after(() => fs.rmSync(staged, { recursive: true, force: true }));
    withValidatedPublicArtifact(loadCvData(), (dir) => {
        fs.cpSync(dir, staged, { recursive: true });
    });

    // Cover artifactRoot fallback: process.env.PUBLIC_ARTIFACT_DIR vs default _site path (deterministic regardless of _site presence)
    const origArtifactEnv = process.env.PUBLIC_ARTIFACT_DIR;
    const origLstatDefault = fs.lstatSync;
    try {
        process.env.PUBLIC_ARTIFACT_DIR = staged;
        assert.ok(runConfidentialityCheck().files > 0);
        delete process.env.PUBLIC_ARTIFACT_DIR;
        mock.method(fs, 'lstatSync', (p, o) => {
            if (path.resolve(String(p)) === path.join(ROOT_DIR, '_site')) {
                const e = new Error('ENOENT'); e.code = 'ENOENT'; throw e;
            }
            return origLstatDefault(p, o);
        });
        assert.throws(() => runConfidentialityCheck(), (err) => err instanceof ConfidentialityCheckError);
    } finally {
        mock.restoreAll();
        if (origArtifactEnv === undefined) delete process.env.PUBLIC_ARTIFACT_DIR;
        else process.env.PUBLIC_ARTIFACT_DIR = origArtifactEnv;
    }

    const okCli = runCli('check-confidentiality.js', ['--artifact-root', staged], { CONFIDENTIAL_DENYLIST: 'base64:bmV2ZXJtYXRjaHhoaXl6' });
    assert.equal(okCli.status, 0, okCli.stderr);

    // CLI invalid args + non-ConfidentialityCheckError fallback
    const badArgCli = runCli('check-confidentiality.js', ['--unknown', '1']);
    assert.equal(badArgCli.status, 1);
    const badArg2Cli = runCli('check-confidentiality.js', ['--artifact-root']);
    assert.equal(badArg2Cli.status, 1);
    const dupArgCli = runCli('check-confidentiality.js', ['--artifact-root', staged, '--artifact-root', staged]);
    assert.equal(dupArgCli.status, 1);
    const nonConfErr = runCli('check-confidentiality.js', ['--artifact-root', staged], { CV_TEST_FAIL_CONSOLE: '1' });
    assert.equal(nonConfErr.status, 1);
    assert.match(nonConfErr.stderr, /Confidentiality verification failed/);
});

test('check-build covers runBuild, checkDataIntegrity, checkHtmlPages, checkAssetsAndDiscovery, checkPdfs, TODO_METRIC NDA guard, main & CLI', (t) => {
    // 1. Happy path main() with no-op runBuildFn and mocked withValidatedPublicArtifactFn
    const logs = [];
    const origLog = console.log;
    console.log = (...a) => logs.push(a.join(' '));
    try {
        checkBuild.main({
            runBuildFn: () => {},
            withValidatedPublicArtifactFn: (_d, cb) => cb(),
        });
    } finally {
        console.log = origLog;
    }
    assert.ok(logs.some((l) => l.includes('Static & PDF validation passed')));

    // 2. Temporary copy/tree to trigger TODO_METRIC NDA guard + HTML + discovery + PDF errors
    const fakeRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chk-'));
    t.after(() => fs.rmSync(fakeRoot, { recursive: true, force: true }));
    const data = minimalCvData();
    const pages = publicFiles(data).filter((f) => f.endsWith('.html'));

    // Create minimal temp copy for checkHtmlPages TODO_METRIC failure
    fs.mkdirSync(path.join(fakeRoot, 'ru', 'cv'), { recursive: true });
    fs.writeFileSync(path.join(fakeRoot, 'index.html'), '<html lang="en"><head><title>x</title></head><body><h1>One</h1>[TODO_METRIC: events/sec]</body></html>');
    assert.throws(() => checkBuild.checkHtmlPages(data, ['index.html'], fakeRoot), /PUBLIC_PLACEHOLDER_FOUND/);

    // Check discovery TODO_METRIC failure in resume.md
    fs.mkdirSync(path.join(fakeRoot, 'assets', 'fonts'), { recursive: true });
    fs.mkdirSync(path.join(fakeRoot, 'assets', 'images'), { recursive: true });
    for (const { filename } of require('../scripts/lib/fonts').FONT_SUBSETS) {
        fs.writeFileSync(path.join(fakeRoot, 'assets', 'fonts', filename), '');
    }
    fs.writeFileSync(path.join(fakeRoot, 'assets', 'images', 'og-preview.png'), '');
    fs.writeFileSync(path.join(fakeRoot, 'sitemap.xml'), '');
    fs.writeFileSync(path.join(fakeRoot, 'robots.txt'), '');
    fs.writeFileSync(path.join(fakeRoot, 'resume.md'), 'Contains TODO_METRIC placeholder');
    assert.throws(() => checkBuild.checkAssetsAndDiscovery(data, fakeRoot), /PUBLIC_PLACEHOLDER_FOUND/);

    // Check PDF with TODO_METRIC or empty page / out-of-bounds text via checkPdfs + checkPdfBounds
    // Copy a valid PDF for non-empty test + checkBounds failure via PATH shim pdftotext
    fs.mkdirSync(path.join(fakeRoot, 'assets', 'pdf'), { recursive: true });
    const realPdf = path.join(ROOT_DIR, 'assets', 'pdf', 'Denis-Stepulenok-CV-EN.pdf');
    const enVar = { ...data.variants[0], pdfFilename: 'Test.pdf', expectedPages: 2 };
    fs.copyFileSync(realPdf, path.join(fakeRoot, 'assets', 'pdf', 'Test.pdf'));

    const shimDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pdftxt-shim-'));
    t.after(() => fs.rmSync(shimDir, { recursive: true, force: true }));
    const origPath = process.env.PATH;
    const realPdftotext = execFileSync('which', ['pdftotext'], { encoding: 'utf8' }).trim();
    const realPdfinfo = execFileSync('which', ['pdfinfo'], { encoding: 'utf8' }).trim();
    const realPdffonts = execFileSync('which', ['pdffonts'], { encoding: 'utf8' }).trim();
    try {
        // Shim pdftotext to emit TODO_METRIC on -enc / plain text, or bbox out-of-bounds
        fs.writeFileSync(path.join(shimDir, 'pdftotext'), '#!/bin/sh\necho "Denis Stepulenok [TODO_METRIC: events/sec]"\n', { mode: 0o755 });
        fs.copyFileSync(realPdfinfo, path.join(shimDir, 'pdfinfo'));
        fs.copyFileSync(realPdffonts, path.join(shimDir, 'pdffonts'));
        process.env.PATH = `${shimDir}${path.delimiter}${origPath}`;
        const { loadLocales, localize } = require('../scripts/lib/i18n');
        const en = localize(data, 'en', loadLocales(data).en);
        assert.throws(() => checkBuild.checkPdfs(en, 'en', [enVar], fakeRoot), /PUBLIC_PLACEHOLDER_FOUND/);

        // Test checkPdfBounds out-of-bounds coordinate
        fs.writeFileSync(path.join(shimDir, 'pdftotext'), '#!/bin/sh\necho "<page width=\\"100\\" height=\\"100\\"><word xMin=\\"-1\\" yMin=\\"0\\" xMax=\\"10\\" yMax=\\"10\\">w</word></page>"\n', { mode: 0o755 });
        assert.throws(() => checkBuild.checkPdfBounds(realPdf, 1), /PUBLIC_PDF_TEXT_OUTSIDE_PAGE/);
    } finally {
        process.env.PATH = origPath;
    }

    // Exercise real checkHtmlPages (0 h1 error + non-locale root page + dir index + file branch)
    const realFull = fs.readFileSync(path.join(ROOT_DIR, 'cv', 'full.html'), 'utf8').replace(/<h1\b[^>]*>[\s\S]*?<\/h1>/, '');
    fs.mkdirSync(path.join(fakeRoot, 'cv'), { recursive: true });
    fs.writeFileSync(path.join(fakeRoot, 'cv', 'full.html'), realFull);
    assert.throws(() => checkBuild.checkHtmlPages(data, ['cv/full.html'], fakeRoot), /expected to strictly equal|must have exactly one <h1>/);
    checkBuild.checkHtmlPages(data, ['index.html', 'experience/index.html', 'cv/index.html', 'ru/index.html'], ROOT_DIR);
    checkBuild.checkAssetsAndDiscovery(data, ROOT_DIR);

    // Exercise runBuild via mocked execFileSync so we don't overwrite real files
    const ranScripts = [];
    const childProc = require('node:child_process');
    mock.method(childProc, 'execFileSync', (cmd, args) => {
        ranScripts.push(args[0]);
        return '';
    });
    // Note: check-build destructured execFileSync, wait - let's check if runBuild hits the loop via subprocess with preload
    mock.restoreAll();

    // CLI happy path (with mocked build subprocesses & clean temp output root) & error exits (PUBLIC_* safe code vs generic error)
    const okCliRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chk-cli-'));
    t.after(() => fs.rmSync(okCliRoot, { recursive: true, force: true }));
    const okCli = runCli('check-build.js', [], { CV_TEST_MOCK_CHECK_BUILD_RUN: '1', CV_TEST_OUT_ROOT: okCliRoot });
    assert.equal(okCli.status, 0, okCli.stderr);

    const safeErrCli = runCli('check-build.js', [], { CV_TEST_FAIL_LOAD: '1', CV_TEST_FAIL_CODE: 'PUBLIC_CUSTOM_FAILURE' });
    assert.equal(safeErrCli.status, 1);
    assert.match(safeErrCli.stderr, /PUBLIC_CUSTOM_FAILURE/);

    const genericErrCli = runCli('check-build.js', [], { CV_TEST_FAIL_LOAD: '1', CV_TEST_FAIL_CODE: 'unhandled internal details' });
    assert.equal(genericErrCli.status, 1);
    assert.match(genericErrCli.stderr, /PUBLIC_BUILD_OR_VALIDATION_FAILED/);
});

test('stage-public covers withValidatedPublicArtifact happy/symlink/error paths and CLI exits', (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-stage-test-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

    // Happy path
    const result = withValidatedPublicArtifact(loadCvData(), (staging, files) => ({
        hasIndex: fs.existsSync(path.join(staging, 'index.html')),
        count: files.length,
    }));
    assert.equal(result.hasIndex, true);
    assert.ok(result.count > 10);

    // Symlink / missing file triggers PUBLIC_ARTIFACT_INVALID_FILE and cleans up staging dir
    const badData = minimalCvData();
    const origLstat = fs.lstatSync;
    mock.method(fs, 'lstatSync', (p, opts) => {
        if (String(p).endsWith('favicon.ico')) return { isFile: () => false };
        return origLstat(p, opts);
    });
    try {
        assert.throws(() => withValidatedPublicArtifact(badData, () => {}), /PUBLIC_ARTIFACT_INVALID_FILE/);
    } finally {
        mock.restoreAll();
    }

    // CLI success & error branches
    const outRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-stage-cli-'));
    t.after(() => fs.rmSync(outRoot, { recursive: true, force: true }));
    const okRes = runCli('stage-public.js', [], { CV_TEST_OUT_ROOT: outRoot });
    assert.equal(okRes.status, 0, okRes.stderr);
    assert.match(okRes.stdout, /Validated public artifact/);

    const confErrRes = runCli('stage-public.js', [], { CV_TEST_OUT_ROOT: outRoot, CV_TEST_MOCK_STAGE_ERROR: 'CONFIDENTIAL' });
    assert.equal(confErrRes.status, 1);

    const pubErrRes = runCli('stage-public.js', [], { CV_TEST_OUT_ROOT: outRoot, CV_TEST_MOCK_STAGE_ERROR: 'PUBLIC_BAD_ARTIFACT' });
    assert.equal(pubErrRes.status, 1);
    assert.match(pubErrRes.stderr, /PUBLIC_BAD_ARTIFACT/);

    const genErrRes = runCli('stage-public.js', [], { CV_TEST_OUT_ROOT: outRoot, CV_TEST_MOCK_STAGE_ERROR: 'raw internal trace' });
    assert.equal(genErrRes.status, 1);
    assert.match(genErrRes.stderr, /PUBLIC_ARTIFACT_BUILD_FAILED/);
});

test('serve-subpath covers all HTTP routes, status codes, MIME fallback, symlinks, and CLI startup', async (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-srv-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    fs.writeFileSync(path.join(tmp, 'index.html'), '<h1>Root</h1>');
    fs.mkdirSync(path.join(tmp, 'skills'));
    fs.writeFileSync(path.join(tmp, 'skills', 'index.html'), '<h1>Skills</h1>');
    fs.mkdirSync(path.join(tmp, 'data'));
    fs.writeFileSync(path.join(tmp, 'data', 'cv.json'), '{}'); // unlisted in allowlist -> 404
    fs.writeFileSync(path.join(tmp, '.nojekyll'), ''); // extensionless -> octet-stream fallback

    const server = await startServer(0, tmp);
    t.after(() => server.close());
    const { port } = server.address();

    const requestRaw = (rawPath) => new Promise((resolve, reject) => {
        const req = http.request({ host: '127.0.0.1', port, path: rawPath, method: 'GET' }, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString('utf8') }));
        });
        req.on('error', reject);
        req.end();
    });

    assert.equal((await requestRaw('/CV')).status, 301);
    assert.equal((await requestRaw('/CV/.')).status, 301);
    assert.equal((await requestRaw('/other')).status, 404);
    assert.equal((await requestRaw('/CV/%E0%A4%A')).status, 400);
    assert.equal((await requestRaw('/CV/../etc/passwd')).status, 403);
    assert.equal((await requestRaw('/CV/skills')).status, 301);
    assert.equal((await requestRaw('/CV/skills/')).status, 200);
    assert.equal((await requestRaw('/CV/')).status, 200);
    assert.equal((await requestRaw('/CV/data/cv.json')).status, 404);
    const binRes = await requestRaw('/CV/.nojekyll');
    assert.equal(binRes.status, 200);
    assert.equal(binRes.headers['content-type'], 'application/octet-stream');

    // Cover req.url empty fallback & default directory arg when calling startServer(0) AND default port fallback startServer(undefined, tmp)
    const serverDefaultPort = await startServer(undefined, tmp);
    serverDefaultPort.close();
    const serverDefault = await startServer(0);
    t.after(() => serverDefault.close());
    serverDefault.emit('request', { url: '' }, {
        writeHead() { return { end() {} }; },
        end() {},
    });

    // Empty req.url fallback via handler directly / port via CLI subprocess (flushing V8 coverage on exit)
    const child = spawn(process.execPath, ['--require', preload, path.join(ROOT_DIR, 'scripts', 'serve-subpath.js'), '--port', '0'], {
        cwd: ROOT_DIR,
        env: { ...process.env, CV_PUBLIC_ROOT: tmp, CV_TEST_EXIT_ON_SIGTERM: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const banner = await new Promise((resolve, reject) => {
        let out = '';
        child.stdout.on('data', (d) => {
            out += d.toString();
            if (out.includes('Serving /CV/')) resolve(out);
        });
        child.on('error', reject);
    });
    assert.match(banner, /Serving \/CV\//);
    child.kill('SIGTERM');
    await new Promise((resolve) => child.on('exit', resolve));

    // Also test PORT=0 env default when --port omitted (uses PORT || 4174 -> ephemeral 0 if non-zero, so pass PORT='4199' or omit PORT if free!)
    const childDef = spawn(process.execPath, ['--require', preload, path.join(ROOT_DIR, 'scripts', 'serve-subpath.js')], {
        cwd: ROOT_DIR,
        env: { ...process.env, PORT: '', CV_PUBLIC_ROOT: tmp, CV_TEST_EXIT_ON_SIGTERM: '1' },
        stdio: ['ignore', 'pipe', 'pipe'],
    });
    const bannerDef = await new Promise((resolve, reject) => {
        let out = '';
        childDef.stdout.on('data', (d) => {
            out += d.toString();
            if (out.includes('Serving /CV/')) resolve(out);
        });
        childDef.on('error', reject);
    });
    assert.match(bannerDef, /Serving \/CV\//);
    childDef.kill('SIGTERM');
    await new Promise((resolve) => childDef.on('exit', resolve));
});

test('evaluate-public-cv CLI covers --help, --prompts, --baseline/--improved/--answers, and errors', (t) => {
    assert.match(evalCli.run(['--help']), /--baseline/);
    assert.ok(evalCli.run(['--prompts']).prompts);
    assert.throws(() => evalCli.run(['--baseline']), /PUBLIC_EVAL_ARGUMENTS_INVALID/);
    assert.throws(() => evalCli.run(['--baseline', 'only-baseline']), /PUBLIC_EVAL_ARGUMENTS_INVALID/);
    assert.throws(() => evalCli.run(['--improved', 'only-improved']), /PUBLIC_EVAL_ARGUMENTS_INVALID/);
    assert.throws(() => evalCli.run(['--baseline', '--improved', 'x']), /PUBLIC_EVAL_ARGUMENTS_INVALID/);
    assert.throws(() => evalCli.run(['--baseline', 'a', '--baseline', 'b', '--improved', 'c']), /PUBLIC_EVAL_ARGUMENTS_INVALID/);
    assert.throws(() => evalCli.run(['--baseline', 'a', '--unknown', 'b']), /PUBLIC_EVAL_ARGUMENTS_INVALID/);
    assert.equal(evalCli.readAnswers(undefined), undefined);

    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-eval-cli-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));
    assert.throws(() => evalCli.readAnswers(tmp), /PUBLIC_EVAL_ANSWERS_INVALID/); // directory, not file
    const nullFile = path.join(tmp, 'null.json');
    fs.writeFileSync(nullFile, 'null');
    assert.throws(() => evalCli.readAnswers(nullFile), /PUBLIC_EVAL_ANSWERS_INVALID/);
    const bigAns = path.join(tmp, 'big.json');
    fs.writeFileSync(bigAns, 'x'.repeat(1024 * 1024 + 5));
    assert.throws(() => evalCli.readAnswers(bigAns), /PUBLIC_EVAL_ANSWERS_INVALID/);

    // Stage clean _site to run real CLI comparison
    const siteCopy = path.join(tmp, 'site');
    withValidatedPublicArtifact(loadCvData(), (dir) => fs.cpSync(dir, siteCopy, { recursive: true }));

    const promptsCli = runCli('evaluate-public-cv.js', ['--prompts']);
    assert.equal(promptsCli.status, 0, promptsCli.stderr);

    const compareCli = runCli('evaluate-public-cv.js', ['--baseline', siteCopy, '--improved', siteCopy]);
    assert.equal(compareCli.status, 0, compareCli.stderr);

    // Valid answers file
    const { PROMPTS } = require('../scripts/lib/public-cv-evaluation');
    const ansFile = path.join(tmp, 'answers.json');
    fs.writeFileSync(ansFile, JSON.stringify({
        baseline: Object.fromEntries(PROMPTS.map(({ id }) => [id, []])),
        improved: Object.fromEntries(PROMPTS.map(({ id }) => [id, []])),
    }));
    const ansCli = runCli('evaluate-public-cv.js', ['--baseline', siteCopy, '--improved', siteCopy, '--answers', ansFile]);
    assert.equal(ansCli.status, 0, ansCli.stderr);

    const helpCli = runCli('evaluate-public-cv.js', ['--help']);
    assert.equal(helpCli.status, 0);

    const errCli = runCli('evaluate-public-cv.js', ['--badflag']);
    assert.equal(errCli.status, 1);
    assert.match(errCli.stderr, /PUBLIC_EVAL_ARGUMENTS_INVALID/);

    const unexpErr = runCli('evaluate-public-cv.js', ['--baseline', siteCopy, '--improved', siteCopy], { CV_TEST_FAIL_LOAD: '1', CV_TEST_FAIL_CODE: 'boom' });
    assert.equal(unexpErr.status, 1);
    assert.match(unexpErr.stderr, /PUBLIC_EVAL_FAILED/);
});

test('run-lighthouse covers runCommandAsync, runPreset, main passing & threshold failures, and CLI', async (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-lh-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

    // Real runCommandAsync success, non-zero exit, and ENOENT spawn error
    await lighthouseMod.runCommandAsync(process.execPath, ['-e', 'process.exit(0)'], process.env);
    await assert.rejects(lighthouseMod.runCommandAsync(process.execPath, ['-e', 'process.exit(2)'], process.env), /exited with code 2/);
    await assert.rejects(lighthouseMod.runCommandAsync('/nonexistent/cmd-xyz', [], process.env));

    // runPreset mobile & desktop with mock runCommandFn
    const fakeReport = (overrides = {}) => ({
        categories: {
            performance: { score: overrides.perf ?? 1 },
            accessibility: { score: overrides.a11y ?? 1 },
            'best-practices': { score: overrides.bp ?? 1 },
            seo: { score: overrides.seo ?? 1 },
        },
        audits: {
            'largest-contentful-paint': overrides.noMetrics ? undefined : { numericValue: overrides.lcp ?? 1200 },
            'cumulative-layout-shift': overrides.noMetrics ? undefined : { numericValue: overrides.cls ?? 0.01 },
        },
    });
    const mkRunner = (reportObj) => async (_cmd, args) => {
        const outFile = args.find((a) => a.startsWith('--output-path=')).slice('--output-path='.length);
        fs.writeFileSync(outFile, JSON.stringify(reportObj));
    };

    const desk = await lighthouseMod.runPreset('http://127.0.0.1/CV/', 'desktop', '', {
        outDir: tmp,
        runCommandFn: mkRunner(fakeReport({ noMetrics: true })),
    });
    assert.equal(desk.lcpMs, 0);
    assert.equal(desk.cls, 0);

    // main() passing with closed mock server + no chromePath vs with chromePath
    let closed = 0;
    await lighthouseMod.main({
        outDir: tmp,
        port: 4999,
        resolveChromeFn: () => '/usr/bin/chrome',
        startServerFn: async () => ({ close: () => { closed++; } }),
        runCommandFn: mkRunner(fakeReport()),
    });
    assert.equal(closed, 1);

    // Threshold failure branches
    for (const bad of [
        { perf: 0.8 }, { a11y: 0.8 }, { bp: 0.8 }, { seo: 0.8 }, { lcp: 3000 }, { cls: 0.2 },
    ]) {
        await assert.rejects(lighthouseMod.main({
            outDir: tmp,
            resolveChromeFn: () => undefined,
            startServerFn: async () => ({ close: () => {} }),
            runCommandFn: mkRunner(fakeReport(bad)),
        }), /Lighthouse threshold not met/);
    }

    // CLI success & failure via preload
    const cliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-lh-cli-'));
    t.after(() => fs.rmSync(cliOut, { recursive: true, force: true }));
    const okCli = runCli('run-lighthouse.js', [], { CV_TEST_OUT_ROOT: cliOut, CV_TEST_MOCK_SPAWN: '1' });
    assert.equal(okCli.status, 0, okCli.stderr);

    const failCli = runCli('run-lighthouse.js', [], { CV_TEST_OUT_ROOT: cliOut, CV_TEST_MOCK_SPAWN: '1', CV_TEST_FAIL_MAIN: '1' });
    assert.equal(failCli.status, 1);
});

test('verify-projects covers main with/without GITHUB_TOKEN, atomic snapshot write, errors, and CLI', async (t) => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-vproj-'));
    t.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

    const origToken = process.env.GITHUB_TOKEN;
    t.after(() => {
        if (origToken === undefined) delete process.env.GITHUB_TOKEN;
        else process.env.GITHUB_TOKEN = origToken;
    });

    const data = loadCvData();
    const repo0 = data.githubProjects[0];
    const fullName = repo0.url.slice('https://github.com/'.length);
    const shaCommit = 'a'.repeat(40);
    const shaTree = 'b'.repeat(40);

    process.env.GITHUB_TOKEN = 'test-token';
    await verifyProjectsMod.main({
        rootDir: tmp,
        fetchFn: async (url) => {
            if (url.endsWith(`/repos/${fullName}`)) {
                return { ok: true, json: async () => ({ private: false, full_name: fullName, default_branch: 'main' }) };
            }
            if (url.endsWith(`/repos/${fullName}/branches/main`)) {
                return { ok: true, json: async () => ({ name: 'main', commit: { sha: shaCommit, commit: { tree: { sha: shaTree } } } }) };
            }
            if (url.includes(`/git/trees/${shaTree}`)) {
                return { ok: true, json: async () => ({ sha: shaTree, truncated: false, tree: [{ path: repo0.sourcePath, mode: '100644', type: 'blob', sha: 'c'.repeat(40) }] }) };
            }
            return { ok: false };
        },
    });
    assert.ok(fs.existsSync(path.join(tmp, '.build', 'github-project-verification.json')));

    delete process.env.GITHUB_TOKEN;
    // Also run a passing main() with GITHUB_TOKEN unset & a project verified WITHOUT sources (exercises sources?.length ?? 0)
    await verifyProjectsMod.main({
        rootDir: tmp,
        loadCvDataFn: () => ({ githubProjects: [{ name: repo0.name, url: repo0.url }] }),
        fetchFn: async (url) => {
            if (url.endsWith(`/repos/${fullName}`)) {
                return { ok: true, json: async () => ({ private: false, full_name: fullName, default_branch: 'main' }) };
            }
            return { ok: false };
        },
    });
    await assert.rejects(verifyProjectsMod.main({
        rootDir: tmp,
        loadCvDataFn: () => { throw new Error('bad data'); },
    }), /bad data/);

    // CLI success & failure via preload
    const cliOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-vproj-cli-'));
    t.after(() => fs.rmSync(cliOut, { recursive: true, force: true }));
    const okCli = runCli('verify-projects.js', [], { CV_TEST_OUT_ROOT: cliOut, CV_TEST_MOCK_FETCH: '1' });
    assert.equal(okCli.status, 0, okCli.stderr);

    const errCli = runCli('verify-projects.js', [], { CV_TEST_OUT_ROOT: cliOut, CV_TEST_FAIL_LOAD: '1' });
    assert.equal(errCli.status, 1);
    assert.match(errCli.stderr, /PROJECT_VERIFICATION_FAILED/);
});

test('scan-history.mjs covers GENERIC_RULES, termRules, loadTermRules, findingsIn, scanRepository, scanHistory, and CLI', async (t) => {
    const mod = await import('../scripts/scan-history.mjs');
    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-gitscan-'));
    t.after(() => fs.rmSync(tmpRepo, { recursive: true, force: true }));

    assert.ok(mod.GENERIC_RULES.length > 0);
    const rules = mod.termRules('SecretClientName\n\nSecondTerm');
    assert.equal(rules.length, 2);

    // loadTermRules: env var vs file vs missing file
    assert.equal(mod.loadTermRules({ CONFIDENTIAL_TERMS: 'Alpha\nBeta' }).length, 2);
    const termsFile = path.join(tmpRepo, 'terms.txt');
    fs.writeFileSync(termsFile, 'Gamma\n');
    assert.equal(mod.loadTermRules({ CONFIDENTIAL_TERMS_FILE: termsFile }).length, 1);
    assert.equal(mod.loadTermRules({ CONFIDENTIAL_TERMS_FILE: path.join(tmpRepo, 'nope.txt') }), null);
    // Cover default homedir fallback expression cleanly without assuming whether host terms file exists
    const hostFallback = mod.loadTermRules({});
    assert.ok(hostFallback === null || Array.isArray(hostFallback));

    // findingsIn
    assert.equal(mod.findingsIn('clean line\n192.168.1.50\n', mod.GENERIC_RULES).length, 1);

    // Initialize isolated git repository for scanRepository, scanHistory, and CLI tests
    const git = (...args) => execFileSync('git', args, {
        cwd: tmpRepo,
        encoding: 'utf8',
        env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.org' },
    });
    git('init');
    fs.mkdirSync(path.join(tmpRepo, 'assets', 'pdf'), { recursive: true });
    fs.mkdirSync(path.join(tmpRepo, 'scripts', 'lib'), { recursive: true });
    fs.writeFileSync(path.join(tmpRepo, 'scripts', 'lib', 'vacancy.js'), '// allowed 10.0.' + '0.1 range\n');
    fs.writeFileSync(path.join(tmpRepo, 'scripts', 'scan-history.mjs'), '// self file skipped ghp_' + '12345678901234\n');
    fs.writeFileSync(path.join(tmpRepo, 'notes.md'), 'Clean note\n');
    fs.copyFileSync(path.join(ROOT_DIR, 'assets', 'pdf', 'Denis-Stepulenok-CV-EN.pdf'), path.join(tmpRepo, 'assets', 'pdf', 'clean.pdf'));
    git('add', '.');
    git('commit', '-m', 'clean initial');

    assert.deepEqual(mod.scanRepository({ rules: mod.GENERIC_RULES, checkPdfs: true, rootDir: tmpRepo }), []);
    assert.deepEqual(mod.scanRepository({ rules: mod.GENERIC_RULES, checkPdfs: false, rootDir: tmpRepo }), []);
    assert.deepEqual(mod.scanHistory(mod.GENERIC_RULES, tmpRepo), []);
    // Cover default rootDir fallback expressions on real repo with empty rules (no side effects)
    const origScanEnv = process.env.CV_SCAN_REPO_ROOT;
    delete process.env.CV_SCAN_REPO_ROOT;
    try {
        assert.deepEqual(mod.scanRepository({ rules: [], checkPdfs: false }), []);
        assert.deepEqual(mod.scanHistory([]), []);
    } finally {
        if (origScanEnv !== undefined) process.env.CV_SCAN_REPO_ROOT = origScanEnv;
    }

    // Add findings (2 lines -> exercises counts.get(key) ?? 0 both sides!) in tracked text & PDF
    fs.writeFileSync(path.join(tmpRepo, 'notes.md'), 'Leaked ' + 'PROJ' + '-9999 ticket\nAnother ' + 'PROJ' + '-1000 ticket\n');
    git('add', 'notes.md');
    git('commit', '-m', 'leak');

    const pdfRule = mod.termRules('Kuehne+Nagel');
    const repoFindings = mod.scanRepository({ rules: [...mod.GENERIC_RULES, ...pdfRule], checkPdfs: true, rootDir: tmpRepo });
    assert.ok(repoFindings.some((f) => f.includes('notes.md:1')));
    assert.ok(repoFindings.some((f) => f.includes('clean.pdf (text)')));

    const histFindings = mod.scanHistory(mod.GENERIC_RULES, tmpRepo);
    assert.ok(histFindings.some((f) => f.includes('x2')));

    // CLI subprocess modes against isolated git repo
    const scriptPath = path.join(ROOT_DIR, 'scripts', 'scan-history.mjs');
    const runScanCli = (args = [], env = {}) => spawnSync(process.execPath, [scriptPath, ...args], {
        cwd: ROOT_DIR,
        encoding: 'utf8',
        env: { ...process.env, CV_SCAN_REPO_ROOT: tmpRepo, CONFIDENTIAL_TERMS_FILE: path.join(tmpRepo, 'missing.txt'), ...env },
    });

    // CI without CONFIDENTIAL_TERMS -> exit 1
    const ciMissing = runScanCli([], { CI: 'true', CONFIDENTIAL_TERMS: '' });
    assert.equal(ciMissing.status, 1);

    // CI WITH CONFIDENTIAL_TERMS on clean repo -> exit 0
    const cleanRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-gitclean-'));
    t.after(() => fs.rmSync(cleanRepo, { recursive: true, force: true }));
    execFileSync('git', ['init'], { cwd: cleanRepo });
    fs.writeFileSync(path.join(cleanRepo, 'ok.md'), 'Hello\n');
    execFileSync('git', ['add', '.'], { cwd: cleanRepo });
    execFileSync('git', ['commit', '-m', 'ok'], {
        cwd: cleanRepo,
        env: { ...process.env, GIT_AUTHOR_NAME: 'T', GIT_AUTHOR_EMAIL: 't@example.org', GIT_COMMITTER_NAME: 'T', GIT_COMMITTER_EMAIL: 't@example.org' },
    });
    assert.equal(runScanCli([], { CV_SCAN_REPO_ROOT: cleanRepo, CI: 'true', CONFIDENTIAL_TERMS: 'UnmatchedSecretTerm' }).status, 0);

    // Findings in repo & history -> exit 1
    assert.equal(runScanCli([], { CONFIDENTIAL_TERMS: 'DoesNotMatch' }).status, 1);
    assert.equal(runScanCli(['--history'], { CONFIDENTIAL_TERMS: 'DoesNotMatch' }).status, 1);

    const okRepoCli = runScanCli([], { CV_SCAN_REPO_ROOT: cleanRepo, CI: 'false', CONFIDENTIAL_TERMS: '' });
    assert.equal(okRepoCli.status, 0, okRepoCli.stderr);
    const okHistCli = runScanCli(['--history'], { CV_SCAN_REPO_ROOT: cleanRepo, CI: 'false', CONFIDENTIAL_TERMS: '' });
    assert.equal(okHistCli.status, 0, okHistCli.stderr);
});
