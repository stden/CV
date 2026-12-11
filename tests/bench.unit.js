const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { summarizeSamples, measure, evaluateBudgets, compareReports } = require('../scripts/lib/bench-stats');
const { optionsFrom, runBenchmarks, main } = require('../scripts/bench');

test('sample statistics and iterations include the measured calls after warmup', async () => {
    assert.equal(summarizeSamples([10, 40, 20, 30, 50]).medianMs, 30);
    assert.deepEqual(summarizeSamples([30, 10]), {
        count: 2, minMs: 10, meanMs: 20, medianMs: 20, p95Ms: 30, maxMs: 30, opsPerSec: 50,
    });
    assert.equal(summarizeSamples([0]).opsPerSec, 0);
    assert.throws(() => summarizeSamples([]));
    let calls = 0;
    assert.equal((await measure(() => calls++, { iterations: 3, warmup: 2 })).count, 3);
    assert.equal(calls, 5);
});

test('benchmark options, snapshots, deltas and build budgets', async (t) => {
    assert.match(optionsFrom(['--save']).save, /latest\.json$/);
    assert.match(optionsFrom(['--save', '--json']).save, /latest\.json$/);
    assert.throws(() => optionsFrom(['--warmup', '-1']));
    assert.throws(() => optionsFrom(['--warmup', '11']));
    assert.throws(() => optionsFrom(['--iterations', 'NaN']));
    assert.throws(() => optionsFrom(['--typo']));
    const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'bench-tests-'));
    t.after(() => fs.rmSync(temp, { recursive: true, force: true }));
    const baseline = path.join(temp, 'reports', 'baseline.json');
    let pdfCalled = false;
    const run = (options) => runBenchmarks(options, () => { pdfCalled = true; });
    const output = [];
    const log = (...args) => output.push(args);
    await main(['--iterations', '1', '--warmup', '0', '--save', baseline, '--include-pdfs', '--check-budgets', '--json'], run, log);
    const report = JSON.parse(fs.readFileSync(baseline, 'utf8'));
    assert.equal(pdfCalled, true);
    assert.equal(JSON.parse(output[0][0]).assets.largestPdfBytes, report.assets.largestPdfBytes);
    assert.ok(report.assets.indexHtmlGzipBytes > 0);
    assert.ok(report.assets.totalArtifactBytes > report.assets.largestPdfBytes);
    assert.ok(report.stages['static-build-total'].medianMs > 0);
    assert.equal(report.budgets.passed, true);

    const artifact = path.join(temp, 'public');
    fs.mkdirSync(artifact);
    await assert.rejects(main(['--artifact-root', artifact, '--save', artifact]), /inside the public artifact/);
    await assert.rejects(main(['--artifact-root', artifact, '--save', path.join(artifact, 'meta.json')]), /inside the public artifact/);
    await assert.rejects(main(['--artifact-root', artifact, '--iterations', '1', '--warmup', '0']), /Missing generated HTML/);
    const source = path.resolve(__dirname, '..');
    for (const entry of ['index.html', 'robots.txt', 'sitemap.xml', 'favicon.ico', 'assets', 'cv', 'ee', 'ru', 'tech']) {
        fs.cpSync(path.join(source, entry), path.join(artifact, entry), { recursive: true });
    }
    const denylistMarker = 'unit-test-denylist-marker';
    fs.appendFileSync(path.join(artifact, 'index.html'), '<!--' + denylistMarker + '-->');
    const staged = require('node:child_process').spawnSync(process.execPath, [
        path.join(source, 'scripts/bench.js'), '--artifact-root', artifact, '--iterations', '1', '--warmup', '0',
    ], { encoding: 'utf8', env: { ...process.env, CONFIDENTIAL_DENYLIST: denylistMarker } });
    assert.equal(staged.status, 1);
    assert.match(staged.stderr, /Confidentiality verification failed/);
    const fixture = async () => structuredClone(report);
    await main(['--artifact-root', artifact, '--compare', baseline, '--save', path.join(temp, 'second.json')], fixture, log);
    const saved = JSON.parse(fs.readFileSync(path.join(temp, 'second.json'), 'utf8'));
    assert.equal(saved.comparison.assetDeltas.totalArtifactBytes, 0);
    assert.equal(saved.comparison.stageDeltas['static-build-total'], 0);
    assert.deepEqual(compareReports({ stages: {}, assets: {} }, report), { stageDeltas: {}, assetDeltas: {} });

    const failures = evaluateBudgets({ stages: {}, assets: {} });
    assert.equal(failures.passed, false);
    assert.ok(failures.failures.some((f) => f.unit === 'bytes'));
    assert.ok(failures.failures.some((f) => f.unit === 'ms'));
    report.budgets = failures;
    await main([], fixture, log);
    await assert.rejects(main(['--check-budgets'], fixture, log), /budgets exceeded/);
});

test('benchmark and data lint CLI entry points publish their status', () => {
    const { spawnSync } = require('node:child_process');
    for (const [file, args, expected] of [
        ['lint-data.js', [], 0],
        ['bench.js', ['--warmup', '0', '--iterations', '1'], 0],
        ['bench.js', ['--iterations', '0'], 1],
    ]) {
        const run = spawnSync(process.execPath, [path.join(__dirname, '../scripts', file), ...args], { encoding: 'utf8' });
        assert.equal(run.status, expected, run.stderr);
    }
});
