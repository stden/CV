const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const childProcess = require('node:child_process');
const { execFileSync } = childProcess;
const fs = require('node:fs');
const http = require('node:http');
const Module = require('node:module');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');

const { ROOT_DIR, loadCvData } = require('../scripts/lib/utils');
const checkBuild = require('../scripts/check-build');
const checkConf = require('../scripts/check-confidentiality');
const serveSubpath = require('../scripts/serve-subpath');
const lighthouse = require('../scripts/run-lighthouse');

function httpGetRaw(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({
                status: res.statusCode,
                headers: res.headers,
                body: Buffer.concat(chunks).toString('utf8'),
            }));
        }).on('error', reject);
    });
}

function httpRawGet(host, port, requestPath) {
    return new Promise((resolve, reject) => {
        const sock = net.connect(port, host, () => {
            sock.end(`GET ${requestPath} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
        });
        const chunks = [];
        sock.on('data', (c) => chunks.push(c));
        sock.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            const status = Number(raw.split('\r\n')[0].split(' ')[1]);
            resolve({ status, raw });
        });
        sock.on('error', reject);
    });
}

test('scripts/check-build validates repo artifacts and catches malformed HTML, data, and PDFs', (t) => {
    const data = loadCvData();

    // Real repo validation via checkBuild.main with mocked runBuild exec + real checks
    const buildCalls = [];
    const logs = [];
    const fakeExec = (cmd, args) => {
        if (cmd === process.execPath) {
            buildCalls.push(path.basename(args[0]));
            return '';
        }
        return execFileSync(cmd, args, { encoding: 'utf8' });
    };
    checkBuild.main({
        rootDir: ROOT_DIR,
        exec: fakeExec,
        checkConfidentiality: ({ logger }) => logger.log('conf-ok'),
        logger: { log: (m) => logs.push(m) },
    });
    assert.deepEqual(buildCalls, ['build-project-diagrams.js', 'build-tech-pages.js', 'build-site.js']);
    assert.ok(logs.some((l) => l.includes('Static & PDF validation passed')));

    // Data integrity checks
    const badData = JSON.parse(JSON.stringify(data));
    badData.profile.availability.showOpenToWork = true;
    assert.throws(() => checkBuild.checkDataIntegrity(badData), /Open-to-work banner/);

    // Temp dir negative checks for checkHtmlPages, checkAssetsAndDiscovery, and checkPdfs
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chk-build-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    // Non-home page list triggers fallback ['index.html'] JSON-LD verification
    checkBuild.checkHtmlPages(data, ['cv/index.html'], { rootDir: ROOT_DIR });

    // Missing HTML page
    assert.throws(() => checkBuild.checkHtmlPages(data, ['index.html'], { rootDir: tmpRoot }), /Missing generated HTML/);

    fs.writeFileSync(
        path.join(tmpRoot, 'index.html'),
        `<!DOCTYPE html><html lang="en"><head><title>T</title><meta name="description" content="D"><link rel="canonical" href="${data.site.baseUrl}/"></head><body class="lang-switcher"><h1>One</h1><img src="missing.png"><a href="https://example.com">ext</a></body></html>`
    );
    assert.throws(() => checkBuild.checkHtmlPages(data, ['index.html'], { rootDir: tmpRoot }), /missing local asset/);

    fs.writeFileSync(
        path.join(tmpRoot, 'index.html'),
        `<!DOCTYPE html><html lang="en"><head><title>T</title><meta name="description" content="D"><link rel="canonical" href="${data.site.baseUrl}/"></head><body class="lang-switcher">No heading here</body></html>`
    );
    assert.throws(() => checkBuild.checkHtmlPages(data, ['index.html'], { rootDir: tmpRoot }), /exactly one <h1>/);

    fs.writeFileSync(
        path.join(tmpRoot, 'index.html'),
        `<!DOCTYPE html><html lang="en"><head><title>T</title><meta name="description" content="D"><link rel="canonical" href="${data.site.baseUrl}/"></head><body class="lang-switcher"><h1>One</h1><img src="index.html"></body></html>`
    );
    assert.throws(() => checkBuild.checkHtmlPages(data, ['index.html'], { rootDir: tmpRoot }), /JSON-LD/);

    fs.writeFileSync(
        path.join(tmpRoot, 'index.html'),
        `<!DOCTYPE html><html lang="en"><head><title>T</title><meta name="description" content="D"><link rel="canonical" href="${data.site.baseUrl}/"><script type="application/ld+json">{}</script></head><body class="lang-switcher"><h1>One</h1></body></html>`
    );
    assert.throws(() => checkBuild.checkHtmlPages(data, ['index.html'], { rootDir: tmpRoot }), /Person and ProfilePage/);

    // checkAssetsAndDiscovery passes on tmpRoot once required files exist, fails otherwise
    assert.throws(() => checkBuild.checkAssetsAndDiscovery(data, { rootDir: tmpRoot }), /Inter font missing/);
    fs.mkdirSync(path.join(tmpRoot, 'assets', 'fonts'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'assets', 'images', 'projects'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'assets', 'pdf'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'assets', 'fonts', 'inter-latin-wght-normal.woff2'), 'woff2');
    fs.writeFileSync(path.join(tmpRoot, 'assets', 'fonts', 'inter-latin-ext-wght-normal.woff2'), 'woff2');
    fs.writeFileSync(path.join(tmpRoot, 'assets', 'fonts', 'inter-cyrillic-wght-normal.woff2'), 'woff2');
    fs.writeFileSync(path.join(tmpRoot, 'assets', 'images', 'og-preview.png'), 'png');
    fs.writeFileSync(path.join(tmpRoot, 'sitemap.xml'), `<urlset>${data.site.baseUrl}/cv/wise.html ${data.site.baseUrl}/ee/ ${data.site.baseUrl}/ru/</urlset>`);
    fs.writeFileSync(path.join(tmpRoot, 'robots.txt'), 'User-agent: *\n');
    for (const d of data.architectureDiagrams) {
        fs.writeFileSync(path.join(tmpRoot, 'assets', 'images', 'projects', `${d.slug}.svg`), '<svg><title>x</title></svg>');
    }
    checkBuild.checkAssetsAndDiscovery(data, { rootDir: tmpRoot });

    // PDF validation positive & negative cases using mocked exec
    for (const v of data.variants) {
        fs.writeFileSync(path.join(tmpRoot, 'assets', 'pdf', v.pdfFilename), '%PDF-1.4\n');
    }
    const pdfExecPass = (cmd) => (cmd === 'pdfinfo'
        ? 'Pages:          2\n'
        : 'Denis Stepulenok Kuehne+Nagel Oracle Taxify Bolt Tallinn super.denis@gmail.com');
    checkBuild.checkPdfs(data, { rootDir: tmpRoot, exec: pdfExecPass });

    assert.throws(
        () => checkBuild.checkPdfs(data, { rootDir: tmpRoot, exec: () => 'NoPageHeader\n' }),
        /Could not read page count/
    );
    assert.throws(
        () => checkBuild.checkPdfs(data, { rootDir: tmpRoot, exec: () => 'Pages:          99\n' }),
        /expected <=/
    );
    assert.throws(
        () => checkBuild.checkPdfs(data, {
            rootDir: tmpRoot,
            exec: (cmd) => (cmd === 'pdfinfo' ? 'Pages:          2\n' : 'Incomplete'),
        }),
        /extracted text missing/
    );
    assert.throws(
        () => checkBuild.checkPdfs(data, {
            rootDir: tmpRoot,
            exec: (cmd) => (cmd === 'pdfinfo'
                ? 'Pages:          2\n'
                : 'Denis Stepulenok Kuehne+Nagel Oracle Taxify Bolt Tallinn super.denis@gmail.com TODO_METRIC'),
        }),
        /TODO_METRIC/
    );
});

test('scripts/check-confidentiality validates denylists, URLs, patterns, EXIF markers, and SVG metadata', (t) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-chk-conf-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));

    // Denylist loaders: empty, plain env, base64 env, local .confidential-denylist file
    assert.deepEqual(checkConf.loadPrivateDenylist({ rootDir: tmpRoot, env: {} }), []);
    assert.deepEqual(
        checkConf.loadPrivateDenylist({ rootDir: tmpRoot, env: { CONFIDENTIAL_DENYLIST: 'alpha, beta\n\n' } }),
        ['alpha', 'beta']
    );
    const b64 = Buffer.from('gamma\ndelta', 'utf8').toString('base64');
    assert.deepEqual(
        checkConf.loadPrivateDenylist({ rootDir: tmpRoot, env: { CONFIDENTIAL_DENYLIST: `base64:${b64}` } }),
        ['gamma', 'delta']
    );
    fs.writeFileSync(path.join(tmpRoot, '.confidential-denylist'), '# comment\n\nepsilon\n');
    assert.deepEqual(checkConf.loadPrivateDenylist({ rootDir: tmpRoot, env: {} }), ['epsilon']);

    // collectPublicTextFiles ignores non-text extensions and missing dirs, traverses nested subdirs
    fs.mkdirSync(path.join(tmpRoot, 'assets', 'images', 'nested'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'index.html'), '<h1>ok</h1>');
    fs.writeFileSync(path.join(tmpRoot, 'assets', 'images', 'nested', 'icon.svg'), '<svg></svg>');
    fs.writeFileSync(path.join(tmpRoot, 'assets', 'images', 'nested', 'skip.png'), 'png');
    const collected = checkConf.collectPublicTextFiles(tmpRoot);
    assert.deepEqual(collected, ['assets/images/nested/icon.svg', 'index.html']);

    // scanText triggers all pattern categories (constructed dynamically!)
    const dynIp = ['10', '0', '1', '2'].join('.');
    const dynHost = ['api', 'internal'].join('.');
    const dynTok = 'ghp_' + 'x'.repeat(24);
    const dynPhone = ['+372', '5555', '1234'].join(' ');
    const dynTicket = ['ABCD', '1234'].join('-');
    const dynUrl = 'https://' + ['evil', 'example', 'org'].join('.') + '/path';
    const failures = [];
    checkConf.scanText(
        'test.txt',
        `${dynIp} ${dynHost} ${dynTok} ${dynPhone} ${dynTicket} UTF-8 ${dynUrl} https://github.com/stden secretterm`,
        ['secretterm'],
        failures
    );
    assert.ok(failures.some((f) => f.includes('private-ip')));
    assert.ok(failures.some((f) => f.includes('internal-hostname')));
    assert.ok(failures.some((f) => f.includes('credential-or-connection-string')));
    assert.ok(failures.some((f) => f.includes('phone-number')));
    assert.ok(failures.some((f) => f.includes('ticket-like')));
    assert.ok(failures.some((f) => f.includes('unapproved external host')));
    assert.ok(failures.some((f) => f.includes('private denylist rule #1')));

    // checkJpegHasNoExif: missing, bad header, clean JPEG, EXIF 0xE1 JPEG, comment 0xFE JPEG
    const imgFailures = [];
    checkConf.checkJpegHasNoExif('none.jpg', imgFailures, tmpRoot);
    fs.writeFileSync(path.join(tmpRoot, 'bad.jpg'), Buffer.from([0x00, 0x01]));
    checkConf.checkJpegHasNoExif('bad.jpg', imgFailures, tmpRoot);
    // Clean minimal JPEG: SOI (FF D8) + APP0 (FF E0, len 4, 2 bytes) + SOS (FF DA) + EOI (FF D9)
    fs.writeFileSync(path.join(tmpRoot, 'clean.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x00, 0x00, 0xff, 0xda, 0xff, 0xd9]));
    checkConf.checkJpegHasNoExif('clean.jpg', imgFailures, tmpRoot);
    // EXIF APP1 (FF E1) + COM (FF FE) + EOI (FF D9)
    fs.writeFileSync(path.join(tmpRoot, 'exif.jpg'), Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x02, 0xff, 0xfe, 0x00, 0x02, 0xff, 0xd9]));
    checkConf.checkJpegHasNoExif('exif.jpg', imgFailures, tmpRoot);
    assert.ok(imgFailures.some((f) => f.includes('Missing image')));
    assert.ok(imgFailures.some((f) => f.includes('not a valid JPEG')));
    assert.ok(imgFailures.some((f) => f.includes('0xe1')));
    assert.ok(imgFailures.some((f) => f.includes('0xfe')));
    assert.equal(imgFailures.some((f) => f.includes('clean.jpg')), false);

    // Full runConfidentialityCheck failure branches in isolated tmpRoot
    const realData = loadCvData();
    const badCv = JSON.parse(JSON.stringify(realData));
    badCv.profile.availability.showOpenToWork = true;
    badCv.caseStudies[0].origin = 'employer';
    badCv.architectureDiagrams[0].originLabel = '';
    badCv.profile.photo = 'exif.jpg';
    badCv.variants = [{ slug: 'v', pdfFilename: 'v.pdf' }];
    fs.mkdirSync(path.join(tmpRoot, 'data'), { recursive: true });
    fs.mkdirSync(path.join(tmpRoot, 'assets', 'pdf'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'data', 'cv.json'), JSON.stringify(badCv));
    fs.writeFileSync(path.join(tmpRoot, 'assets', 'images', 'nested', 'icon.svg'), '<svg><metadata>x</metadata></svg>');
    fs.writeFileSync(path.join(tmpRoot, 'assets', 'pdf', 'v.pdf'), '%PDF-1.4\n');
    fs.rmSync(path.join(tmpRoot, '.confidential-denylist'));

    assert.throws(
        () => checkConf.runConfidentialityCheck({
            rootDir: tmpRoot,
            env: {},
            exec: () => dynIp,
            logger: { log: () => {} },
        }),
        /Confidentiality verification failed:/
    );

    // Real repo passes
    const okLogs = [];
    checkConf.runConfidentialityCheck({ rootDir: ROOT_DIR, logger: { log: (m) => okLogs.push(m) } });
    assert.equal(okLogs.length, 1);
});

test('scripts/serve-subpath serves mounted /CV/ routes, redirects, traversal guard, unknown MIME, and CLI', async (t) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-subpath-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    fs.mkdirSync(path.join(tmpRoot, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'index.html'), '<h1>Home</h1>');
    fs.writeFileSync(path.join(tmpRoot, 'sub', 'index.html'), '<h1>Sub</h1>');
    fs.writeFileSync(path.join(tmpRoot, 'style.css'), 'body{}');
    fs.writeFileSync(path.join(tmpRoot, 'blob.bin'), 'bin');

    const srv = await serveSubpath.startServer(0, { rootDir: tmpRoot });
    t.after(() => srv.close());
    const { port } = srv.address();

    const r301 = await httpGetRaw(`http://127.0.0.1:${port}/CV`);
    assert.equal(r301.status, 301);
    assert.equal(r301.headers.location, '/CV/');

    const rRoot404 = await httpGetRaw(`http://127.0.0.1:${port}/other`);
    assert.equal(rRoot404.status, 404);

    const rHome = await httpGetRaw(`http://127.0.0.1:${port}/CV/`);
    assert.equal(rHome.status, 200);
    assert.equal(rHome.headers['content-type'], 'text/html; charset=utf-8');

    const rSub = await httpGetRaw(`http://127.0.0.1:${port}/CV/sub`);
    assert.equal(rSub.status, 200);
    assert.match(rSub.body, /Sub/);

    const rCss = await httpGetRaw(`http://127.0.0.1:${port}/CV/style.css`);
    assert.equal(rCss.headers['content-type'], 'text/css; charset=utf-8');

    const rBin = await httpGetRaw(`http://127.0.0.1:${port}/CV/blob.bin`);
    assert.equal(rBin.status, 200);
    assert.equal(rBin.headers['content-type'], 'application/octet-stream');

    const r404 = await httpGetRaw(`http://127.0.0.1:${port}/CV/nope.html`);
    assert.equal(r404.status, 404);

    const r403 = await httpRawGet('127.0.0.1', port, '/CV/%2e%2e/secret');
    assert.equal(r403.status, 403);

    // Exercise req.url || '/' fallback and default port from process.env.PORT
    let fallbackStatus = 0;
    srv.emit('request', { url: '' }, {
        writeHead(code) { fallbackStatus = code; },
        end() {},
    });
    assert.equal(fallbackStatus, 404);

    const probePort = await new Promise((resolve) => {
        const probe = net.createServer();
        probe.listen(0, '127.0.0.1', () => {
            const p = probe.address().port;
            probe.close(() => resolve(p));
        });
    });
    const prevPort = process.env.PORT;
    try {
        process.env.PORT = String(probePort);
        const envSrv = await serveSubpath.startServer(undefined, { rootDir: tmpRoot });
        assert.equal(envSrv.address().port, probePort);
        await new Promise((resolve) => envSrv.close(resolve));
        delete process.env.PORT;
        const origCreateSrv = http.createServer;
        let requestedDefaultPort = null;
        t.mock.method(http, 'createServer', (...args) => {
            const s = origCreateSrv.apply(http, args);
            const origListen = s.listen.bind(s);
            s.listen = (p, host, cb) => {
                requestedDefaultPort = p;
                return origListen(0, host, cb);
            };
            return s;
        });
        const defaultSrv = await serveSubpath.startServer(undefined, { rootDir: tmpRoot });
        assert.equal(requestedDefaultPort, 4174);
        await new Promise((resolve) => defaultSrv.close(resolve));
    } finally {
        if (prevPort === undefined) delete process.env.PORT;
        else process.env.PORT = prevPort;
    }

    const cliCalls = [];
    const fakeStart = async (p) => {
        cliCalls.push(p);
        return { close() {} };
    };
    await serveSubpath.runCli({ argv: ['node', 'serve.js', '--port', '4999'], logger: { log: () => {} }, start: fakeStart });
    await serveSubpath.runCli({ argv: ['node', 'serve.js'], logger: { log: () => {} }, start: fakeStart });
    assert.deepEqual(cliCalls, [4999, 4174]);
});

test('scripts/run-lighthouse runs commands, parses mobile/desktop reports, enforces thresholds, and closes server', async (t) => {
    // runCommandAsync exit 0, exit 1, and spawn error
    await lighthouse.runCommandAsync('npx', ['--version'], {}, {
        spawnFn: () => {
            const ee = new EventEmitter();
            process.nextTick(() => ee.emit('exit', 0));
            return ee;
        },
    });
    await assert.rejects(
        lighthouse.runCommandAsync('npx', ['bad'], {}, {
            spawnFn: () => {
                const ee = new EventEmitter();
                process.nextTick(() => ee.emit('exit', 2));
                return ee;
            },
        }),
        /exited with code 2/
    );
    await assert.rejects(
        lighthouse.runCommandAsync('npx', ['err'], {}, {
            spawnFn: () => {
                const ee = new EventEmitter();
                process.nextTick(() => ee.emit('error', new Error('spawn ENOENT')));
                return ee;
            },
        }),
        /spawn ENOENT/
    );

    // runPreset writes/reads JSON report for desktop (with chromePath) and mobile (without chromePath/missing metrics)
    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-lh-'));
    t.after(() => fs.rmSync(tmpOut, { recursive: true, force: true }));

    const desktopRes = await lighthouse.runPreset('http://127.0.0.1:4174/CV/', 'desktop', '/usr/bin/chrome', {
        outDir: tmpOut,
        runCmd: async (cmd, args, env) => {
            assert.equal(env.CHROME_PATH, '/usr/bin/chrome');
            assert.ok(args.includes('--preset=desktop'));
            fs.writeFileSync(path.join(tmpOut, 'lighthouse-desktop.json'), JSON.stringify({
                categories: {
                    performance: { score: 0.99 },
                    accessibility: { score: 1 },
                    'best-practices': { score: 1 },
                    seo: { score: 1 },
                },
                audits: {
                    'largest-contentful-paint': { numericValue: 900.4 },
                    'cumulative-layout-shift': { numericValue: 0.0012 },
                },
            }));
        },
    });
    assert.equal(desktopRes.performance, 99);
    assert.equal(desktopRes.lcpMs, 900);

    const mobileRes = await lighthouse.runPreset('http://127.0.0.1:4174/CV/', 'mobile', undefined, {
        outDir: tmpOut,
        runCmd: async () => {
            fs.writeFileSync(path.join(tmpOut, 'lighthouse-mobile.json'), JSON.stringify({
                categories: {
                    performance: { score: 0.98 },
                    accessibility: { score: 1 },
                    'best-practices': { score: 1 },
                    seo: { score: 1 },
                },
                audits: {},
            }));
        },
    });
    assert.equal(mobileRes.lcpMs, 0);
    assert.equal(mobileRes.cls, 0);

    // main passing and threshold-failing runs both close server
    let closedCount = 0;
    const logs = [];
    await lighthouse.main({
        outDir: tmpOut,
        port: 4174,
        resolveChrome: () => '/usr/bin/chrome',
        startSrv: async () => ({ close: () => { closedCount += 1; } }),
        runPresetFn: async (_url, preset) => ({
            preset,
            performance: 99,
            accessibility: 100,
            bestPractices: 100,
            seo: 100,
            lcpMs: 800,
            cls: 0,
        }),
        logger: { log: (m) => logs.push(m) },
    });
    assert.equal(closedCount, 1);
    assert.ok(logs.some((l) => l.includes('LIGHTHOUSE RESULTS')));

    await assert.rejects(
        lighthouse.main({
            outDir: tmpOut,
            port: 4174,
            resolveChrome: () => undefined,
            startSrv: async () => ({ close: () => { closedCount += 1; } }),
            runPresetFn: async (_url, preset) => ({
                preset,
                performance: preset === 'mobile' ? 90 : 99,
                accessibility: 100,
                bestPractices: 100,
                seo: 100,
                lcpMs: 800,
                cls: 0,
            }),
            logger: { log: () => {} },
        }),
        /Lighthouse threshold not met/
    );
    assert.equal(closedCount, 2);

    // runCliMain resolves and rejects via logger.error + exit(1)
    const lhErrors = [];
    const lhExits = [];
    await lighthouse.runCliMain({
        run: async () => {},
        logger: { error: (e) => lhErrors.push(e) },
        exit: (c) => lhExits.push(c),
    });
    assert.deepEqual(lhExits, []);
    await lighthouse.runCliMain({
        run: async () => { throw new Error('lh-fail'); },
        logger: { error: (e) => lhErrors.push(e) },
        exit: (c) => lhExits.push(c),
    });
    assert.equal(lhErrors.length, 1);
    assert.deepEqual(lhExits, [1]);
});

test('scripts/scan-history.mjs scans repos, commit history, PDFs, range-list exclusions, and CLI paths', async (t) => {
    const cleanRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-scan-clean-'));
    t.after(() => fs.rmSync(cleanRepo, { recursive: true, force: true }));
    execFileSync('git', ['init'], { cwd: cleanRepo });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: cleanRepo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: cleanRepo });
    fs.writeFileSync(path.join(cleanRepo, 'ok.md'), 'Clean text\n');
    execFileSync('git', ['add', '.'], { cwd: cleanRepo });
    execFileSync('git', ['commit', '-m', 'Clean'], { cwd: cleanRepo });

    // Import first while argv[1] points at scan-history.mjs so its ESM entrypoint guard executes cleanly
    const origArgv1 = process.argv[1];
    const origScanRootInit = process.env.CV_SCAN_REPO_ROOT;
    const origTermsInit = process.env.CONFIDENTIAL_TERMS;
    const logMockInit = t.mock.method(console, 'log', () => {});
    let scanMod;
    try {
        process.argv[1] = path.resolve(ROOT_DIR, 'scripts', 'scan-history.mjs');
        process.env.CV_SCAN_REPO_ROOT = cleanRepo;
        process.env.CONFIDENTIAL_TERMS = 'unmatchedterm';
        scanMod = await import('../scripts/scan-history.mjs');
    } finally {
        logMockInit.mock.restore();
        process.argv[1] = origArgv1;
        if (origScanRootInit === undefined) delete process.env.CV_SCAN_REPO_ROOT;
        else process.env.CV_SCAN_REPO_ROOT = origScanRootInit;
        if (origTermsInit === undefined) delete process.env.CONFIDENTIAL_TERMS;
        else process.env.CONFIDENTIAL_TERMS = origTermsInit;
    }

    const tmpRepo = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-scan-'));
    t.after(() => fs.rmSync(tmpRepo, { recursive: true, force: true }));

    // termRules & loadTermRules
    const termsFile = path.join(tmpRepo, 'terms.txt');
    fs.writeFileSync(termsFile, 'alpha.*\n\nbeta\n');
    const loadedFromFile = scanMod.loadTermRules({ CONFIDENTIAL_TERMS_FILE: termsFile });
    assert.equal(loadedFromFile.length, 2);
    assert.equal(scanMod.loadTermRules({ CONFIDENTIAL_TERMS: 'one\ntwo\n' }).length, 2);
    assert.equal(scanMod.loadTermRules({ CONFIDENTIAL_TERMS_FILE: path.join(tmpRepo, 'missing.txt') }), null);

    // findingsIn safe vs unsafe lines (dynamically constructed literals)
    const badToken = 'ghp_' + 'z'.repeat(16);
    const matches = scanMod.findingsIn(`UTF-8 safe\n${badToken}\n`, scanMod.GENERIC_RULES);
    assert.equal(matches.length, 1);
    assert.equal(matches[0].line, 2);

    // Initialize isolated git repository
    execFileSync('git', ['init'], { cwd: tmpRepo });
    execFileSync('git', ['config', 'user.name', 'Test User'], { cwd: tmpRepo });
    execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: tmpRepo });

    fs.writeFileSync(path.join(tmpRepo, 'clean.txt'), 'Public engineering note UTF-8.\n');
    execFileSync('git', ['add', '.'], { cwd: tmpRepo });
    execFileSync('git', ['commit', '-m', 'Clean initial commit'], { cwd: tmpRepo });

    assert.deepEqual(scanMod.scanRepository({ rules: scanMod.GENERIC_RULES, rootDir: tmpRepo }), []);
    assert.deepEqual(scanMod.scanHistory(scanMod.GENERIC_RULES, tmpRepo), []);

    // Add file with finding, scripts/lib/vacancy.js (private IP allowed, ticket NOT allowed), SELF skipped, and PDF
    const dynIp = ['10', '1', '2', '3'].join('.');
    const dynTicket = ['WXYZ', '9876'].join('-');
    fs.mkdirSync(path.join(tmpRepo, 'scripts', 'lib'), { recursive: true });
    fs.mkdirSync(path.join(tmpRepo, 'assets', 'pdf'), { recursive: true });
    fs.writeFileSync(path.join(tmpRepo, 'notes.md'), `Line ${dynTicket}\n`);
    fs.writeFileSync(path.join(tmpRepo, 'scripts', 'lib', 'vacancy.js'), `const range = "${dynIp}"; const ref = "${dynTicket}";\n`);
    fs.writeFileSync(path.join(tmpRepo, 'scripts', 'scan-history.mjs'), `// self skip ${dynIp}\n`);
    const samplePdf = fs.readdirSync(path.join(ROOT_DIR, 'assets', 'pdf')).find((f) => f.endsWith('.pdf'));
    fs.copyFileSync(path.join(ROOT_DIR, 'assets', 'pdf', samplePdf), path.join(tmpRepo, 'assets', 'pdf', samplePdf));
    execFileSync('git', ['add', '.'], { cwd: tmpRepo });
    execFileSync('git', ['commit', '-m', 'Add findings and PDF'], { cwd: tmpRepo });

    const repoProblems = scanMod.scanRepository({ rules: scanMod.GENERIC_RULES, checkPdfs: true, rootDir: tmpRepo });
    assert.equal(repoProblems.some((p) => p.includes('notes.md:1 [ticket identifier]')), true);
    assert.equal(repoProblems.some((p) => p.includes('vacancy.js:1 [private IPv4 address]')), false);
    assert.equal(repoProblems.some((p) => p.includes('vacancy.js:1 [ticket identifier]')), true);
    assert.equal(repoProblems.some((p) => p.includes('scan-history.mjs')), false);

    // PDF text finding branch
    const pdfMatchRules = scanMod.termRules('Stepulenok');
    const pdfProblems = scanMod.scanRepository({ rules: pdfMatchRules, checkPdfs: true, rootDir: tmpRepo });
    assert.equal(pdfProblems.some((p) => p.includes('(text) [confidential term #1]')), true);

    const histProblems = scanMod.scanHistory(scanMod.GENERIC_RULES, tmpRepo);
    assert.ok(histProblems.some((h) => h.includes('[ticket identifier] x2')));

    // main CLI branches: CI missing rules, non-CI missing rules + findings, clean repo, clean history
    const logs = [];
    const errors = [];
    const exitCodes = [];
    const fakeLogger = { log: (m) => logs.push(m), error: (m) => errors.push(m) };

    scanMod.main({
        argv: ['node', 'scan-history.mjs'],
        env: { CI: 'true', CONFIDENTIAL_TERMS_FILE: path.join(tmpRepo, 'missing.txt') },
        exit: (c) => exitCodes.push(c),
        logger: fakeLogger,
        rootDir: tmpRepo,
    });
    assert.deepEqual(exitCodes, [1]);
    assert.ok(errors.some((e) => e.includes('CONFIDENTIAL_TERMS is not set')));

    scanMod.main({
        argv: ['node', 'scan-history.mjs'],
        env: { CONFIDENTIAL_TERMS_FILE: path.join(tmpRepo, 'missing.txt') },
        exit: (c) => exitCodes.push(c),
        logger: fakeLogger,
        rootDir: tmpRepo,
    });
    assert.deepEqual(exitCodes, [1, 1]);
    assert.ok(logs.some((l) => l.includes('No confidential terms list found')));

    // Clean repo CLI main branches
    scanMod.main({
        argv: ['node', 'scan-history.mjs'],
        env: { CONFIDENTIAL_TERMS: 'unmatchedterm' },
        exit: (c) => exitCodes.push(c),
        logger: fakeLogger,
        rootDir: cleanRepo,
    });
    scanMod.main({
        argv: ['node', 'scan-history.mjs', '--history'],
        env: { CONFIDENTIAL_TERMS: 'unmatchedterm' },
        exit: (c) => exitCodes.push(c),
        logger: fakeLogger,
        rootDir: cleanRepo,
    });
    assert.ok(logs.includes('No confidentiality findings.'));
    assert.ok(logs.includes('No findings in the commit history.'));

    // Default rootDir resolution (env.CV_SCAN_REPO_ROOT and fallback defaultRepoRoot)
    const prevScanRoot = process.env.CV_SCAN_REPO_ROOT;
    try {
        process.env.CV_SCAN_REPO_ROOT = cleanRepo;
        assert.deepEqual(scanMod.scanRepository({ rules: scanMod.GENERIC_RULES, checkPdfs: false }), []);
        assert.deepEqual(scanMod.scanHistory(scanMod.GENERIC_RULES), []);
        delete process.env.CV_SCAN_REPO_ROOT;
        assert.deepEqual(scanMod.scanRepository({ rules: scanMod.GENERIC_RULES, checkPdfs: false }), []);
        assert.deepEqual(scanMod.scanHistory([]), []);
    } finally {
        if (prevScanRoot === undefined) delete process.env.CV_SCAN_REPO_ROOT;
        else process.env.CV_SCAN_REPO_ROOT = prevScanRoot;
    }
});

test('ops and validation CLI entrypoints execute cleanly as main in-process', async (t) => {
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

    // 1. check-confidentiality.js
    const confLog = t.mock.method(console, 'log', () => {});
    try {
        runAsMain(require.resolve('../scripts/check-confidentiality.js'));
        assert.equal(confLog.mock.callCount(), 1);
    } finally {
        confLog.mock.restore();
    }

    // 2. check-build.js
    const origExec = childProcess.execFileSync;
    const execMock = t.mock.method(childProcess, 'execFileSync', (cmd, args, opts) => {
        if (cmd === process.execPath) return '';
        return origExec(cmd, args, opts);
    });
    const cbLog = t.mock.method(console, 'log', () => {});
    try {
        runAsMain(require.resolve('../scripts/check-build.js'));
        assert.equal(execMock.mock.calls.filter((c) => c.arguments[0] === process.execPath).length, 3);
    } finally {
        execMock.mock.restore();
        cbLog.mock.restore();
    }

    // 3. serve-subpath.js
    const origArgv = process.argv;
    const origCreateServer = http.createServer;
    let subSrv = null;
    const subLog = t.mock.method(console, 'log', () => {});
    try {
        process.argv = ['node', 'serve-subpath.js', '--port', '0'];
        http.createServer = (...args) => {
            subSrv = origCreateServer.apply(http, args);
            return subSrv;
        };
        runAsMain(require.resolve('../scripts/serve-subpath.js'));
        if (subSrv && !subSrv.listening) {
            await new Promise((resolve) => subSrv.once('listening', resolve));
        }
        assert.ok(subSrv && subSrv.address().port > 0);
    } finally {
        if (subSrv) {
            await new Promise((resolve) => subSrv.close(resolve));
        }
        http.createServer = origCreateServer;
        process.argv = origArgv;
        subLog.mock.restore();
    }

    // 4. run-lighthouse.js async main entrypoint
    const browserMod = require('../scripts/lib/browser');
    const origReadFile = fs.readFileSync;
    let resolveLh;
    const lhDone = new Promise((resolve) => {
        resolveLh = resolve;
    });
    const chromeMock = t.mock.method(browserMod, 'resolveChromeExecutable', () => '/usr/bin/chrome');
    const srvMock = t.mock.method(serveSubpath, 'startServer', async () => ({
        close() {
            resolveLh();
        },
    }));
    const spawnMock = t.mock.method(childProcess, 'spawn', () => {
        const ee = new EventEmitter();
        process.nextTick(() => ee.emit('exit', 0));
        return ee;
    });
    const mkdirMock = t.mock.method(fs, 'mkdirSync', () => {});
    const readMock = t.mock.method(fs, 'readFileSync', (filePath, opts) => {
        if (String(filePath).includes('lighthouse-')) {
            return JSON.stringify({
                categories: {
                    performance: { score: 1 },
                    accessibility: { score: 1 },
                    'best-practices': { score: 1 },
                    seo: { score: 1 },
                },
                audits: {
                    'largest-contentful-paint': { numericValue: 700 },
                    'cumulative-layout-shift': { numericValue: 0 },
                },
            });
        }
        return origReadFile(filePath, opts);
    });
    const lhLog = t.mock.method(console, 'log', () => {});
    try {
        runAsMain(require.resolve('../scripts/run-lighthouse.js'));
        await lhDone;
        assert.equal(spawnMock.mock.callCount(), 2);
    } finally {
        chromeMock.mock.restore();
        srvMock.mock.restore();
        spawnMock.mock.restore();
        mkdirMock.mock.restore();
        readMock.mock.restore();
        lhLog.mock.restore();
    }
});

test('playwright.config.js configures local and CI options with and without resolved Chrome executable', () => {
    const browser = require('../scripts/lib/browser');
    const configPath = require.resolve('../playwright.config.js');
    const hadCi = Object.prototype.hasOwnProperty.call(process.env, 'CI');
    const origCi = process.env.CI;
    const origResolve = browser.resolveChromeExecutable;
    const origCached = require.cache[configPath];

    try {
        delete process.env.CI;
        browser.resolveChromeExecutable = () => '/usr/bin/chromium';
        delete require.cache[configPath];
        const localCfg = require('../playwright.config.js');
        assert.equal(localCfg.testMatch, '*.spec.js');
        assert.equal(localCfg.workers, 3);
        assert.equal(localCfg.forbidOnly, false);
        assert.equal(localCfg.reporter, 'list');
        assert.equal(localCfg.webServer.reuseExistingServer, true);
        assert.equal(localCfg.use.launchOptions.executablePath, '/usr/bin/chromium');

        process.env.CI = 'true';
        browser.resolveChromeExecutable = () => null;
        delete require.cache[configPath];
        const ciCfg = require('../playwright.config.js');
        assert.equal(ciCfg.workers, 2);
        assert.equal(ciCfg.forbidOnly, true);
        assert.equal(Array.isArray(ciCfg.reporter), true);
        assert.equal(ciCfg.webServer.reuseExistingServer, false);
        assert.equal(ciCfg.use.launchOptions, undefined);
    } finally {
        browser.resolveChromeExecutable = origResolve;
        if (hadCi) process.env.CI = origCi;
        else delete process.env.CI;
        if (origCached) require.cache[configPath] = origCached;
        else delete require.cache[configPath];
    }
});
