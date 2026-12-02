const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');

const repoRoot = path.resolve(__dirname, '..', '..');
const outRoot = process.env.CV_TEST_OUT_ROOT ? path.resolve(process.env.CV_TEST_OUT_ROOT) : null;

function mapWrite(p) {
    if (!outRoot || typeof p !== 'string') return p;
    const abs = path.resolve(p);
    if (abs === repoRoot || abs.startsWith(repoRoot + path.sep)) {
        return path.join(outRoot, path.relative(repoRoot, abs));
    }
    return p;
}

function mapRead(p) {
    if (!outRoot || typeof p !== 'string') return p;
    const abs = path.resolve(p);
    if (abs === repoRoot) return p;
    const mapped = mapWrite(p);
    if (mapped !== p && fs.existsSync(mapped)) return mapped;
    return p;
}

if (process.env.CV_TEST_EXIT_ON_SIGTERM === '1') {
    process.on('SIGTERM', () => process.exit(0));
}

if (process.env.CV_TEST_FAIL_CONSOLE === '1') {
    console.log = () => {
        throw new Error('MOCK_STDOUT_ERROR');
    };
}

if (outRoot) {
    const orig = {
        mkdirSync: fs.mkdirSync,
        mkdtempSync: fs.mkdtempSync,
        writeFileSync: fs.writeFileSync,
        copyFileSync: fs.copyFileSync,
        renameSync: fs.renameSync,
        rmSync: fs.rmSync,
        readdirSync: fs.readdirSync,
        readFileSync: fs.readFileSync,
        existsSync: fs.existsSync,
        lstatSync: fs.lstatSync,
        statSync: fs.statSync,
        realpathSync: fs.realpathSync,
        promisesMkdir: fs.promises.mkdir,
        promisesMkdtemp: fs.promises.mkdtemp,
        promisesWriteFile: fs.promises.writeFile,
        promisesRename: fs.promises.rename,
        promisesRm: fs.promises.rm,
        promisesChmod: fs.promises.chmod,
        promisesLstat: fs.promises.lstat,
    };

    fs.mkdirSync = (p, opts) => orig.mkdirSync(mapWrite(p), opts);
    fs.mkdtempSync = (prefix, opts) => orig.mkdtempSync(mapWrite(prefix), opts);
    fs.writeFileSync = (p, data, opts) => orig.writeFileSync(mapWrite(p), data, opts);
    fs.copyFileSync = (src, dst, mode) => orig.copyFileSync(mapRead(src), mapWrite(dst), mode);
    fs.renameSync = (oldP, newP) => orig.renameSync(mapWrite(oldP), mapWrite(newP));
    fs.rmSync = (p, opts) => orig.rmSync(mapWrite(p), opts);
    fs.readdirSync = (p, opts) => orig.readdirSync(mapRead(p), opts);
    fs.readFileSync = (p, opts) => orig.readFileSync(mapRead(p), opts);
    fs.existsSync = (p) => orig.existsSync(mapRead(p));
    fs.lstatSync = (p, opts) => orig.lstatSync(mapRead(p), opts);
    fs.statSync = (p, opts) => orig.statSync(mapRead(p), opts);
    fs.realpathSync = (p, opts) => {
        const resolved = mapRead(p);
        return orig.realpathSync(resolved, opts);
    };

    fs.promises.mkdir = (p, opts) => orig.promisesMkdir(mapWrite(p), opts);
    fs.promises.mkdtemp = (prefix) => orig.promisesMkdtemp(mapWrite(prefix));
    fs.promises.writeFile = (p, d, opts) => orig.promisesWriteFile(mapWrite(p), d, opts);
    fs.promises.rename = (o, n) => orig.promisesRename(mapWrite(o), mapWrite(n));
    fs.promises.rm = (p, opts) => orig.promisesRm(mapWrite(p), opts);
    fs.promises.chmod = (p, m) => orig.promisesChmod(mapWrite(p), m);
    fs.promises.lstat = (p, opts) => orig.promisesLstat(mapRead(p), opts);
}

if (process.env.CV_TEST_MOCK_BROWSER) {
    const browserLib = require('../../scripts/lib/browser');
    browserLib.resolveChromeExecutable = () => '/mock/chrome';
    browserLib.launchChromium = async () => {
        if (process.env.CV_TEST_FAIL_MAIN === '1') {
            throw new Error('MOCK_BROWSER_FAILED');
        }
        const page = {
            setContent: async () => {},
            evaluate: async (fn) => (String(fn).includes('fonts') ? undefined : undefined),
            pdf: async ({ path: dest }) => {
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                fs.writeFileSync(dest, '%PDF-1.4\n%mock\n');
            },
            setViewportSize: async () => {},
            screenshot: async ({ path: dest }) => {
                fs.mkdirSync(path.dirname(dest), { recursive: true });
                fs.writeFileSync(dest, Buffer.from([0x89, 0x50, 0x4e, 0x47]));
            },
            route: async (_pat, cb) => cb({ abort: () => {} }),
        };
        return {
            newContext: async () => ({ newPage: async () => page }),
            newPage: async () => page,
            close: async () => {},
        };
    };
}

if (process.env.CV_TEST_MOCK_FETCH) {
    globalThis.fetch = async () => {
        if (process.env.CV_TEST_FAIL_MAIN === '1') {
            throw new Error('MOCK_FETCH_ERROR');
        }
        return { ok: false };
    };
}

if (process.env.CV_TEST_FAIL_LOAD === '1') {
    const utils = require('../../scripts/lib/utils');
    utils.loadCvData = () => {
        throw new Error(process.env.CV_TEST_FAIL_CODE || 'MOCK_LOAD_ERROR');
    };
}

if (process.env.CV_TEST_MOCK_STAGE_ERROR) {
    const val = process.env.CV_TEST_MOCK_STAGE_ERROR;
    if (val === 'CONFIDENTIAL') {
        const conf = require('../../scripts/check-confidentiality');
        conf.runConfidentialityCheck = () => {
            throw new conf.ConfidentialityCheckError(new Map([['mock-issue', 1]]));
        };
    } else {
        const utils = require('../../scripts/lib/utils');
        utils.loadCvData = () => {
            throw new Error(val);
        };
    }
}

if (process.env.CV_TEST_MOCK_CHECK_BUILD_RUN) {
    const childProc = require('node:child_process');
    const origExecFileSync = childProc.execFileSync;
    childProc.execFileSync = (file, args, opts) => {
        if (file === process.execPath && Array.isArray(args) && args.some((a) => String(a).includes('build-'))) {
            return '';
        }
        return origExecFileSync(file, args, opts);
    };
}

if (process.env.CV_TEST_MOCK_SPAWN) {
    const childProc = require('node:child_process');
    childProc.spawn = (cmd, args) => {
        const ee = new EventEmitter();
        queueMicrotask(() => {
            const outArg = args.find((a) => a.startsWith('--output-path='));
            if (outArg) {
                const file = outArg.slice('--output-path='.length);
                const score = process.env.CV_TEST_FAIL_MAIN === '1' ? 0.5 : 1;
                fs.mkdirSync(path.dirname(file), { recursive: true });
                fs.writeFileSync(file, JSON.stringify({
                    categories: {
                        performance: { score },
                        accessibility: { score },
                        'best-practices': { score },
                        seo: { score },
                    },
                    audits: {
                        'largest-contentful-paint': { numericValue: 1000 },
                        'cumulative-layout-shift': { numericValue: 0 },
                    },
                }));
            }
            ee.emit('exit', 0);
        });
        return ee;
    };
}
