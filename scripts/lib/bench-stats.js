const fs = require('node:fs');
const path = require('node:path');
const zlib = require('node:zlib');

const DEFAULT_BUDGETS = Object.freeze({
    assets: {
        indexHtmlRawBytes: 40 * 1024,
        indexHtmlGzipBytes: 14 * 1024,
        styleCssRawBytes: 44 * 1024,
        styleCssGzipBytes: 12 * 1024,
        mainJsRawBytes: 20 * 1024,
        mainJsGzipBytes: 8 * 1024,
        fontsTotalBytes: 220 * 1024,
        photoBytes: 128 * 1024,
        enPdfBytes: 350 * 1024,
        machineReadableTotalBytes: 150 * 1024,
        totalArtifactBytes: 7 * 1024 * 1024,
    },
    timingsMs: {
        'load-data-and-locales': 500,
        'static-build-total': 15000,
        'confidentiality-scan': 8000,
        'public-link-validation': 3000,
        'vacancy-matching': 500,
    },
});

function round2(value) {
    return Math.round(value * 100) / 100;
}

function summarizeSamples(samplesMs, innerOps = 1) {
    if (!Array.isArray(samplesMs) || samplesMs.length === 0) {
        throw new Error('At least one benchmark sample is required');
    }
    const sorted = [...samplesMs].sort((a, b) => a - b);
    const count = sorted.length;
    const sum = sorted.reduce((acc, v) => acc + v, 0);
    const meanMs = sum / count;
    const mid = Math.floor(count / 2);
    const medianMs = count % 2 === 1
        ? sorted[mid]
        : (sorted[mid - 1] + sorted[mid]) / 2;
    const p95Index = Math.min(count - 1, Math.ceil(count * 0.95) - 1);
    const opsPerSec = medianMs > 0 ? (innerOps * 1000) / medianMs : 0;

    return {
        count,
        minMs: round2(sorted[0]),
        medianMs: round2(medianMs),
        meanMs: round2(meanMs),
        p95Ms: round2(sorted[p95Index]),
        maxMs: round2(sorted[count - 1]),
        opsPerSec: round2(opsPerSec),
    };
}

function measureSync(fn, { warmup = 1, iterations = 5, innerOps = 1 } = {}) {
    for (let i = 0; i < warmup; i++) fn();
    const samples = [];
    for (let i = 0; i < iterations; i++) {
        const start = process.hrtime.bigint();
        fn();
        const elapsedNs = Number(process.hrtime.bigint() - start);
        samples.push(elapsedNs / 1e6);
    }
    return summarizeSamples(samples, innerOps);
}

async function measureAsync(fn, { warmup = 1, iterations = 5, innerOps = 1 } = {}) {
    for (let i = 0; i < warmup; i++) await fn();
    const samples = [];
    for (let i = 0; i < iterations; i++) {
        const start = process.hrtime.bigint();
        await fn();
        const elapsedNs = Number(process.hrtime.bigint() - start);
        samples.push(elapsedNs / 1e6);
    }
    return summarizeSamples(samples, innerOps);
}

function walkFiles(rootDir) {
    const collected = [];
    const walk = (dir) => {
        for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
            const full = path.join(dir, entry.name);
            if (entry.isDirectory()) walk(full);
            else if (entry.isFile()) collected.push(full);
        }
    };
    walk(rootDir);
    return collected;
}

function readSizeMetrics(filePath) {
    if (!fs.existsSync(filePath)) return { rawBytes: 0, gzipBytes: 0 };
    const buf = fs.readFileSync(filePath);
    return {
        rawBytes: buf.length,
        gzipBytes: zlib.gzipSync(buf).length,
    };
}

function measureAssetBudgets(artifactRoot) {
    const absRoot = path.resolve(artifactRoot);
    if (!fs.existsSync(absRoot) || !fs.statSync(absRoot).isDirectory()) {
        throw new Error(`Artifact directory not found: ${artifactRoot}`);
    }

    const allFiles = walkFiles(absRoot);
    const totalArtifactBytes = allFiles.reduce((sum, file) => sum + fs.statSync(file).size, 0);
    const fontsTotalBytes = allFiles
        .filter((file) => file.endsWith('.woff2'))
        .reduce((sum, file) => sum + fs.statSync(file).size, 0);

    const machineFiles = [
        'candidate.json',
        'skills-evidence.json',
        'role-alignment.json',
        'llms.txt',
        'resume.md',
        'resume.txt',
    ];
    const machineReadableTotalBytes = machineFiles.reduce(
        (sum, rel) => sum + readSizeMetrics(path.join(absRoot, rel)).rawBytes,
        0
    );

    const indexHtml = readSizeMetrics(path.join(absRoot, 'index.html'));
    const styleCss = readSizeMetrics(path.join(absRoot, 'assets', 'css', 'style.css'));
    const mainJs = readSizeMetrics(path.join(absRoot, 'assets', 'js', 'main.js'));
    const photo = readSizeMetrics(path.join(absRoot, 'assets', 'images', 'photo.jpg'));
    const enPdf = readSizeMetrics(path.join(absRoot, 'assets', 'pdf', 'Denis-Stepulenok-CV-EN.pdf'));

    return {
        fileCount: allFiles.length,
        totalArtifactBytes,
        indexHtmlRawBytes: indexHtml.rawBytes,
        indexHtmlGzipBytes: indexHtml.gzipBytes,
        styleCssRawBytes: styleCss.rawBytes,
        styleCssGzipBytes: styleCss.gzipBytes,
        mainJsRawBytes: mainJs.rawBytes,
        mainJsGzipBytes: mainJs.gzipBytes,
        fontsTotalBytes,
        photoBytes: photo.rawBytes,
        enPdfBytes: enPdf.rawBytes,
        machineReadableTotalBytes,
    };
}

function evaluateBudgets(report, budgets = DEFAULT_BUDGETS) {
    const failures = [];
    for (const [metric, limit] of Object.entries(budgets.assets || {})) {
        const actual = report.assets?.[metric];
        if (typeof actual !== 'number') {
            failures.push({ category: 'asset', name: metric, actual: null, limit, unit: 'bytes' });
        } else if (actual > limit) {
            failures.push({ category: 'asset', name: metric, actual, limit, unit: 'bytes' });
        }
    }

    for (const [stage, limit] of Object.entries(budgets.timingsMs || {})) {
        const timing = report.stages?.[stage];
        if (!timing || typeof timing.medianMs !== 'number') continue;
        if (timing.medianMs > limit) {
            failures.push({ category: 'timing', name: stage, actual: timing.medianMs, limit, unit: 'ms' });
        }
    }

    return { passed: failures.length === 0, failures };
}

function compareReports(baseline, current) {
    const stageDeltas = {};
    for (const [name, cur] of Object.entries(current.stages || {})) {
        const prev = baseline.stages?.[name];
        if (!prev || !prev.medianMs) continue;
        const deltaMs = round2(cur.medianMs - prev.medianMs);
        const deltaPct = round2((deltaMs / prev.medianMs) * 100);
        stageDeltas[name] = {
            baselineMedianMs: prev.medianMs,
            currentMedianMs: cur.medianMs,
            deltaMs,
            deltaPct,
        };
    }

    const assetDeltas = {};
    for (const [name, curVal] of Object.entries(current.assets || {})) {
        const prevVal = baseline.assets?.[name];
        if (typeof prevVal !== 'number' || typeof curVal !== 'number' || prevVal === 0) continue;
        const deltaBytes = curVal - prevVal;
        const deltaPct = round2((deltaBytes / prevVal) * 100);
        assetDeltas[name] = {
            baseline: prevVal,
            current: curVal,
            delta: deltaBytes,
            deltaPct,
        };
    }

    return { stageDeltas, assetDeltas };
}

module.exports = {
    DEFAULT_BUDGETS,
    round2,
    summarizeSamples,
    measureSync,
    measureAsync,
    measureAssetBudgets,
    evaluateBudgets,
    compareReports,
};
