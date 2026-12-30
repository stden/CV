const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const DEFAULT_BUDGETS = {
    assets: {
        indexHtmlRawBytes: 128 * 1024, indexHtmlGzipBytes: 24 * 1024,
        styleCssRawBytes: 44 * 1024, styleCssGzipBytes: 12 * 1024,
        mainJsRawBytes: 20 * 1024, mainJsGzipBytes: 8 * 1024,
        fontsTotalBytes: 220 * 1024, photoBytes: 128 * 1024,
        largestPdfBytes: 350 * 1024, totalArtifactBytes: 7 * 1024 * 1024,
    },
    timingsMs: { 'load-data-and-locales': 500, 'static-build-total': 15000, 'confidentiality-scan': 8000, 'public-link-validation': 3000 },
};

function summarizeSamples(samples) {
    if (!samples.length) throw new Error('At least one benchmark sample is required');
    const sorted = [...samples].sort((a, b) => a - b);
    const n = sorted.length;
    const medianMs = (sorted[Math.floor((n - 1) / 2)] + sorted[Math.floor(n / 2)]) / 2;
    return {
        count: n, minMs: sorted[0], medianMs,
        meanMs: sorted.reduce((sum, value) => sum + value, 0) / n,
        p95Ms: sorted[Math.ceil(n * 0.95) - 1], maxMs: sorted[n - 1],
        opsPerSec: medianMs > 0 ? 1000 / medianMs : 0,
    };
}

async function measure(operation, { warmup, iterations }) {
    for (let i = 0; i < warmup; i++) await operation();
    const samples = [];
    for (let i = 0; i < iterations; i++) {
        const start = performance.now();
        await operation();
        samples.push(performance.now() - start);
    }
    return summarizeSamples(samples);
}

function measureAssetBudgets(rootDir, data) {
    const files = fs.readdirSync(rootDir, { recursive: true, withFileTypes: true })
        .filter((entry) => entry.isFile())
        .map((entry) => path.join(entry.parentPath, entry.name));
    const size = (file) => fs.statSync(file).size;
    const assets = {
        fileCount: files.length,
        totalArtifactBytes: files.reduce((total, file) => total + size(file), 0),
        fontsTotalBytes: files.filter((file) => file.endsWith('.woff2')).reduce((total, file) => total + size(file), 0),
        photoBytes: size(path.join(rootDir, data.profile.photo)),
        largestPdfBytes: Math.max(...data.variants.map((v) => size(path.join(rootDir, 'assets/pdf', v.pdfFilename)))),
    };
    for (const [prefix, file] of Object.entries({
        indexHtml: 'index.html', styleCss: 'assets/css/style.css', mainJs: 'assets/js/main.js',
    })) {
        const bytes = fs.readFileSync(path.join(rootDir, file));
        assets[prefix + 'RawBytes'] = bytes.length;
        assets[prefix + 'GzipBytes'] = zlib.gzipSync(bytes).length;
    }
    return assets;
}

function evaluateBudgets(report, budgets = DEFAULT_BUDGETS) {
    const failures = [];
    for (const [name, limit] of Object.entries(budgets.assets)) {
        if (!(report.assets[name] <= limit)) failures.push({ name, limit, unit: 'bytes', actual: report.assets[name] });
    }
    for (const [name, limit] of Object.entries(budgets.timingsMs)) {
        const actual = report.stages[name]?.medianMs;
        if (!(actual <= limit)) failures.push({ name, limit, unit: 'ms', actual });
    }
    return { passed: failures.length === 0, failures };
}

function compareReports(baseline, current) {
    const stageDeltas = {};
    const assetDeltas = {};
    for (const [name, stats] of Object.entries(current.stages)) {
        if (baseline.stages[name]) stageDeltas[name] = stats.medianMs - baseline.stages[name].medianMs;
    }
    for (const [name, bytes] of Object.entries(current.assets)) {
        if (name in baseline.assets) assetDeltas[name] = bytes - baseline.assets[name];
    }
    return { stageDeltas, assetDeltas };
}

module.exports = { DEFAULT_BUDGETS, summarizeSamples, measure, measureAssetBudgets, evaluateBudgets, compareReports };
