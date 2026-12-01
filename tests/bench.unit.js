const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
    DEFAULT_BUDGETS,
    summarizeSamples,
    measureSync,
    measureAssetBudgets,
    evaluateBudgets,
    compareReports,
} = require('../scripts/lib/bench-stats');
const { parseArgs, assertSafeSavePath } = require('../scripts/bench');

test('summarizeSamples computes min, median, mean, p95, max, and opsPerSec', () => {
    const summary = summarizeSamples([10, 40, 20, 30, 50], 10);
    assert.equal(summary.count, 5);
    assert.equal(summary.minMs, 10);
    assert.equal(summary.medianMs, 30);
    assert.equal(summary.meanMs, 30);
    assert.equal(summary.p95Ms, 50);
    assert.equal(summary.maxMs, 50);
    assert.equal(summary.opsPerSec, 333.33);

    const even = summarizeSamples([10, 20, 30, 40]);
    assert.equal(even.medianMs, 25);
});

test('measureSync measures configured iterations after warmup', () => {
    let calls = 0;
    const stats = measureSync(() => {
        calls++;
    }, { warmup: 2, iterations: 4 });
    assert.equal(calls, 6);
    assert.equal(stats.count, 4);
    assert.ok(stats.medianMs >= 0);
});

test('measureAssetBudgets and evaluateBudgets enforce asset and timing limits', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-budget-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    fs.mkdirSync(path.join(dir, 'assets', 'css'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'assets', 'js'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'assets', 'fonts'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'assets', 'images'), { recursive: true });
    fs.mkdirSync(path.join(dir, 'assets', 'pdf'), { recursive: true });

    fs.writeFileSync(path.join(dir, 'index.html'), '<!DOCTYPE html><html><title>Test</title><h1>Hi</h1></html>');
    fs.writeFileSync(path.join(dir, 'assets', 'css', 'style.css'), 'body { color: #000; }');
    fs.writeFileSync(path.join(dir, 'assets', 'js', 'main.js'), 'console.log(1);');
    fs.writeFileSync(path.join(dir, 'assets', 'fonts', 'sample.woff2'), Buffer.alloc(64));
    fs.writeFileSync(path.join(dir, 'assets', 'images', 'photo.jpg'), Buffer.alloc(128));
    fs.writeFileSync(path.join(dir, 'assets', 'pdf', 'Denis-Stepulenok-CV-EN.pdf'), Buffer.alloc(256));
    fs.writeFileSync(path.join(dir, 'candidate.json'), '{}');

    const assets = measureAssetBudgets(dir);
    assert.equal(assets.fileCount, 7);
    assert.ok(assets.indexHtmlGzipBytes > 0);

    const passingReport = {
        assets,
        stages: {
            'static-build-total': { medianMs: 1200 },
            'confidentiality-scan': { medianMs: 800 },
        },
    };
    assert.equal(evaluateBudgets(passingReport, DEFAULT_BUDGETS).passed, true);

    const failingReport = {
        assets: { ...assets, indexHtmlRawBytes: DEFAULT_BUDGETS.assets.indexHtmlRawBytes + 1 },
        stages: { 'static-build-total': { medianMs: DEFAULT_BUDGETS.timingsMs['static-build-total'] + 50 } },
    };
    const evaluated = evaluateBudgets(failingReport, DEFAULT_BUDGETS);
    assert.equal(evaluated.passed, false);
    assert.equal(evaluated.failures.length, 2);
});

test('compareReports computes timing and asset deltas', () => {
    const delta = compareReports(
        { stages: { build: { medianMs: 100 } }, assets: { indexHtmlRawBytes: 1000 } },
        { stages: { build: { medianMs: 80 } }, assets: { indexHtmlRawBytes: 1100 } }
    );
    assert.equal(delta.stageDeltas.build.deltaMs, -20);
    assert.equal(delta.stageDeltas.build.deltaPct, -20);
    assert.equal(delta.assetDeltas.indexHtmlRawBytes.delta, 100);
    assert.equal(delta.assetDeltas.indexHtmlRawBytes.deltaPct, 10);
});

test('benchmark CLI rejects writing snapshots inside the public artifact directory', () => {
    const parsed = parseArgs(['--iterations', '2', '--check-budgets']);
    assert.equal(parsed.iterations, 2);
    assert.equal(parsed.checkBudgets, true);

    const publicRoot = path.resolve('_site');
    assert.throws(() => assertSafeSavePath(path.join(publicRoot, 'bench.json'), publicRoot), /Refusing/);
});
