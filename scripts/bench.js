const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ROOT_DIR, loadCvData } = require('./lib/utils');
const { localeCodes, loadLocales, localize } = require('./lib/i18n');
const { publicFiles, validatePublicLinks } = require('./lib/public-artifact');
const { runConfidentialityCheck } = require('./check-confidentiality');
const { normaliseVacancy } = require('./lib/vacancy');
const { matchVacancy } = require('./lib/vacancy-match');
const {
    DEFAULT_BUDGETS,
    round2,
    measureSync,
    measureAssetBudgets,
    evaluateBudgets,
    compareReports,
} = require('./lib/bench-stats');

function parseArgs(argv) {
    const args = {
        iterations: 5,
        warmup: 1,
        artifactRoot: path.join(ROOT_DIR, '_site'),
        includePdfs: false,
        checkBudgets: false,
        json: false,
        save: null,
        compare: null,
    };

    for (let i = 0; i < argv.length; i++) {
        const token = argv[i];
        if (token === '--iterations') {
            const val = Number.parseInt(argv[++i], 10);
            if (!Number.isInteger(val) || val < 1 || val > 50) {
                throw new Error('Invalid --iterations value (expected integer between 1 and 50).');
            }
            args.iterations = val;
        } else if (token === '--warmup') {
            const val = Number.parseInt(argv[++i], 10);
            if (!Number.isInteger(val) || val < 0 || val > 10) {
                throw new Error('Invalid --warmup value (expected integer between 0 and 10).');
            }
            args.warmup = val;
        } else if (token === '--artifact-root') {
            args.artifactRoot = path.resolve(argv[++i]);
        } else if (token === '--include-pdfs') {
            args.includePdfs = true;
        } else if (token === '--check-budgets') {
            args.checkBudgets = true;
        } else if (token === '--json') {
            args.json = true;
        } else if (token === '--save') {
            const next = argv[i + 1];
            if (next && !next.startsWith('--')) {
                args.save = path.resolve(next);
                i++;
            } else {
                args.save = path.join(ROOT_DIR, '.benchmarks', 'latest.json');
            }
        } else if (token === '--compare') {
            args.compare = path.resolve(argv[++i]);
        } else {
            throw new Error(`Unknown benchmark option: ${token}`);
        }
    }
    return args;
}

function runScript(scriptName) {
    execFileSync(process.execPath, [path.join(ROOT_DIR, 'scripts', scriptName)], {
        cwd: ROOT_DIR,
        stdio: 'pipe',
    });
}

function ensureArtifactExists(artifactRoot) {
    if (fs.existsSync(artifactRoot) && fs.statSync(artifactRoot).isDirectory()) return;
    if (path.resolve(artifactRoot) !== path.join(ROOT_DIR, '_site')) {
        throw new Error(`Artifact directory does not exist: ${artifactRoot}`);
    }
    runScript('stage-public.js');
}

function assertSafeSavePath(targetPath, artifactRoot) {
    const resolvedTarget = path.resolve(targetPath);
    const resolvedArtifact = path.resolve(artifactRoot);
    if (resolvedTarget === resolvedArtifact || resolvedTarget.startsWith(resolvedArtifact + path.sep)) {
        throw new Error('Refusing to write benchmark snapshot inside the public artifact directory.');
    }
}

function formatBytes(bytes) {
    return `${round2(bytes / 1024)} KiB`;
}

function formatTextReport(report, comparison) {
    const lines = [
        `stden/CV Benchmarks & Asset Budgets (iterations=${report.meta.iterations}, node=${report.meta.nodeVersion})`,
        '==============================================================================',
        '',
        'Pipeline Timings:',
    ];
    for (const [name, stats] of Object.entries(report.stages)) {
        const deltaInfo = comparison?.stageDeltas?.[name]
            ? ` (delta: ${comparison.stageDeltas[name].deltaMs >= 0 ? '+' : ''}${comparison.stageDeltas[name].deltaMs} ms / ${comparison.stageDeltas[name].deltaPct >= 0 ? '+' : ''}${comparison.stageDeltas[name].deltaPct}%)`
            : '';
        lines.push(`  * ${name}: median ${stats.medianMs} ms | p95 ${stats.p95Ms} ms | mean ${stats.meanMs} ms | ${stats.opsPerSec} ops/s${deltaInfo}`);
    }

    lines.push('', 'Public Artifact Sizes:');
    const assetRows = [
        ['index.html (raw / gzip)', `${formatBytes(report.assets.indexHtmlRawBytes)} / ${formatBytes(report.assets.indexHtmlGzipBytes)}`, `<= ${formatBytes(DEFAULT_BUDGETS.assets.indexHtmlRawBytes)} / ${formatBytes(DEFAULT_BUDGETS.assets.indexHtmlGzipBytes)}`],
        ['style.css (raw / gzip)', `${formatBytes(report.assets.styleCssRawBytes)} / ${formatBytes(report.assets.styleCssGzipBytes)}`, `<= ${formatBytes(DEFAULT_BUDGETS.assets.styleCssRawBytes)} / ${formatBytes(DEFAULT_BUDGETS.assets.styleCssGzipBytes)}`],
        ['main.js (raw / gzip)', `${formatBytes(report.assets.mainJsRawBytes)} / ${formatBytes(report.assets.mainJsGzipBytes)}`, `<= ${formatBytes(DEFAULT_BUDGETS.assets.mainJsRawBytes)} / ${formatBytes(DEFAULT_BUDGETS.assets.mainJsGzipBytes)}`],
        ['fonts (*.woff2 total)', formatBytes(report.assets.fontsTotalBytes), `<= ${formatBytes(DEFAULT_BUDGETS.assets.fontsTotalBytes)}`],
        ['photo.jpg', formatBytes(report.assets.photoBytes), `<= ${formatBytes(DEFAULT_BUDGETS.assets.photoBytes)}`],
        ['Denis-Stepulenok-CV-EN.pdf', formatBytes(report.assets.enPdfBytes), `<= ${formatBytes(DEFAULT_BUDGETS.assets.enPdfBytes)}`],
        ['machine-readable exports', formatBytes(report.assets.machineReadableTotalBytes), `<= ${formatBytes(DEFAULT_BUDGETS.assets.machineReadableTotalBytes)}`],
        ['total _site/ bundle', `${formatBytes(report.assets.totalArtifactBytes)} (${report.assets.fileCount} files)`, `<= ${formatBytes(DEFAULT_BUDGETS.assets.totalArtifactBytes)}`],
    ];
    for (const [label, value, limit] of assetRows) {
        lines.push(`  * ${label}: ${value} (budget ${limit})`);
    }

    lines.push('', `Budgets: ${report.budgets.passed ? 'PASSED' : 'FAILED'}`);
    for (const failure of report.budgets.failures) {
        lines.push(`  ! ${failure.category} ${failure.name}: ${failure.actual} ${failure.unit} exceeds limit ${failure.limit} ${failure.unit}`);
    }
    return lines.join('\n');
}

function runBenchmarks(options) {
    ensureArtifactExists(options.artifactRoot);
    const data = loadCvData();
    const dictionaries = loadLocales(data);
    const files = publicFiles(data);
    const vacancyFixture = normaliseVacancy(
        JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'tests', 'fixtures', 'vacancy-example.json'), 'utf8'))
    );

    const buildOpts = { warmup: Math.min(1, options.warmup), iterations: options.iterations };
    const stages = {};

    stages['load-data-and-locales'] = measureSync(() => {
        const loaded = loadCvData();
        const locs = loadLocales(loaded);
        for (const code of localeCodes) localize(loaded, code, locs[code]);
    }, { warmup: options.warmup, iterations: options.iterations });

    stages['build-diagrams'] = measureSync(() => runScript('build-project-diagrams.js'), buildOpts);
    stages['build-tech-pages'] = measureSync(() => runScript('build-tech-pages.js'), buildOpts);
    stages['build-site'] = measureSync(() => runScript('build-site.js'), buildOpts);
    stages['build-profile'] = measureSync(() => runScript('build-profile.js'), buildOpts);
    stages['build-articles'] = measureSync(() => runScript('build-articles.js'), buildOpts);

    const staticTotalMedian = round2(
        stages['build-diagrams'].medianMs
        + stages['build-tech-pages'].medianMs
        + stages['build-site'].medianMs
        + stages['build-profile'].medianMs
        + stages['build-articles'].medianMs
    );
    stages['static-build-total'] = {
        count: options.iterations,
        minMs: round2(stages['build-diagrams'].minMs + stages['build-tech-pages'].minMs + stages['build-site'].minMs + stages['build-profile'].minMs + stages['build-articles'].minMs),
        medianMs: staticTotalMedian,
        meanMs: round2(stages['build-diagrams'].meanMs + stages['build-tech-pages'].meanMs + stages['build-site'].meanMs + stages['build-profile'].meanMs + stages['build-articles'].meanMs),
        p95Ms: round2(stages['build-diagrams'].p95Ms + stages['build-tech-pages'].p95Ms + stages['build-site'].p95Ms + stages['build-profile'].p95Ms + stages['build-articles'].p95Ms),
        maxMs: round2(stages['build-diagrams'].maxMs + stages['build-tech-pages'].maxMs + stages['build-site'].maxMs + stages['build-profile'].maxMs + stages['build-articles'].maxMs),
        opsPerSec: staticTotalMedian > 0 ? round2(1000 / staticTotalMedian) : 0,
    };

    if (options.includePdfs) {
        stages['build-pdfs'] = measureSync(() => runScript('build-pdfs.js'), {
            warmup: 0,
            iterations: Math.min(2, options.iterations),
        });
    }

    // Re-stage after rebuilding generated files so asset measurements match fresh build output
    if (path.resolve(options.artifactRoot) === path.join(ROOT_DIR, '_site')) {
        runScript('stage-public.js');
    }

    stages['confidentiality-scan'] = measureSync(() => {
        runConfidentialityCheck({ artifactRoot: options.artifactRoot, cvData: data });
    }, { warmup: options.warmup, iterations: options.iterations });

    stages['public-link-validation'] = measureSync(() => {
        validatePublicLinks(options.artifactRoot, data.site.baseUrl, files);
    }, { warmup: options.warmup, iterations: options.iterations });

    const vacancyInnerOps = 200;
    stages['vacancy-matching'] = measureSync(() => {
        for (let i = 0; i < vacancyInnerOps; i++) {
            matchVacancy(data, vacancyFixture);
        }
    }, { warmup: options.warmup, iterations: options.iterations, innerOps: vacancyInnerOps });

    // Reference dictionaries to ensure loaded object isn't unused
    void dictionaries;

    const assets = measureAssetBudgets(options.artifactRoot);
    const report = {
        meta: {
            timestamp: new Date().toISOString(),
            nodeVersion: process.version,
            iterations: options.iterations,
            includePdfs: options.includePdfs,
        },
        stages,
        assets,
    };
    report.budgets = evaluateBudgets(report, DEFAULT_BUDGETS);
    return report;
}

function main() {
    const options = parseArgs(process.argv.slice(2));
    if (options.save) assertSafeSavePath(options.save, options.artifactRoot);

    const report = runBenchmarks(options);
    const comparison = options.compare && fs.existsSync(options.compare)
        ? compareReports(JSON.parse(fs.readFileSync(options.compare, 'utf8')), report)
        : null;

    if (options.save) {
        fs.mkdirSync(path.dirname(options.save), { recursive: true });
        fs.writeFileSync(options.save, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    }

    if (options.json) {
        console.log(JSON.stringify({ ...report, ...(comparison ? { comparison } : {}) }, null, 2));
    } else {
        console.log(formatTextReport(report, comparison));
    }

    if (options.checkBudgets && !report.budgets.passed) {
        process.exitCode = 1;
    }
}

if (require.main === module) {
    try {
        main();
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}

module.exports = {
    parseArgs,
    assertSafeSavePath,
    runBenchmarks,
};
