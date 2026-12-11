const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { parseArgs } = require('node:util');
const { ROOT_DIR, loadCvData } = require('./lib/utils');
const { SUPPORTED_LANGS, loadLocalizedCvData } = require('./lib/i18n');
const { collectHtmlPages, checkHtmlPages } = require('./check-build');
const { runConfidentialityCheck, loadPrivateDenylist } = require('./check-confidentiality');
const { measure, measureAssetBudgets, evaluateBudgets, compareReports } = require('./lib/bench-stats');
const diagrams = require('./build-project-diagrams');
const tech = require('./build-tech-pages');
const site = require('./build-site');
const pdfs = require('./build-pdfs');

function optionsFrom(argv) {
    const args = [...argv];
    const save = args.indexOf('--save');
    if (save >= 0 && (!args[save + 1] || args[save + 1].startsWith('--'))) {
        args.splice(save + 1, 0, path.join(ROOT_DIR, '.benchmarks/latest.json'));
    }
    const { values } = parseArgs({ args, options: {
        iterations: { type: 'string', default: '5' }, warmup: { type: 'string', default: '1' },
        'artifact-root': { type: 'string' }, 'check-budgets': { type: 'boolean' },
        'include-pdfs': { type: 'boolean' }, json: { type: 'boolean' },
        save: { type: 'string' }, compare: { type: 'string' },
    } });
    for (const [key, min, max] of [['iterations', 1, 50], ['warmup', 0, 10]]) {
        const value = Number(values[key]);
        if (!Number.isInteger(value) || value < min || value > max) throw new Error('Invalid --' + key);
        values[key] = value;
    }
    return values;
}

async function runBenchmarks(options, buildPdfs = pdfs.main) {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-bench-'));
    const quiet = { log() {} };
    try {
        // Match the Pages workflow's public bundle. Generators only write into the temporary copy.
        for (const entry of ['index.html', 'robots.txt', 'sitemap.xml', 'favicon.ico', 'assets', 'cv', 'ee', 'ru', 'tech']) {
            fs.cpSync(path.join(ROOT_DIR, entry), path.join(scratch, entry), { recursive: true });
        }
        const data = loadCvData();
        const build = { rootDir: scratch, data, logger: quiet };
        const stages = {};
        stages['load-data-and-locales'] = await measure(() => {
            const base = loadCvData();
            for (const lang of SUPPORTED_LANGS) loadLocalizedCvData(lang, ROOT_DIR, base);
        }, options);
        const generators = { 'build-diagrams': diagrams.main, 'build-tech-pages': tech.main, 'build-site': site.main };
        for (const [name, generate] of Object.entries(generators)) {
            stages[name] = await measure(() => generate(build), options);
        }
        stages['static-build-total'] = await measure(() => {
            for (const generate of Object.values(generators)) generate(build);
        }, options);
        if (options['include-pdfs']) stages['build-pdfs'] = await measure(() => buildPdfs(build), {
            warmup: 0, iterations: Math.min(2, options.iterations),
        });
        const artifact = options['artifact-root'] || scratch;
        stages['public-link-validation'] = await measure(() => checkHtmlPages(data, collectHtmlPages(data), { rootDir: artifact }), options);
        const privateTerms = loadPrivateDenylist();
        stages['confidentiality-scan'] = await measure(() => runConfidentialityCheck({
            rootDir: artifact, data, privateTerms, logger: quiet,
        }), options);
        const report = {
            meta: { timestamp: new Date().toISOString(), nodeVersion: process.version, iterations: options.iterations },
            stages, assets: measureAssetBudgets(artifact, data),
        };
        report.budgets = evaluateBudgets(report);
        return report;
    } finally {
        fs.rmSync(scratch, { recursive: true, force: true });
    }
}

async function main(argv, run = runBenchmarks, log = console.log) {
    const options = optionsFrom(argv);
    if (options.save) {
        const relative = path.relative(path.resolve(options['artifact-root'] || '_site'), path.resolve(options.save));
        if (relative === '' || !(relative === '..' || relative.startsWith('..' + path.sep))) {
            throw new Error('Cannot save a benchmark report inside the public artifact');
        }
    }
    const report = await run(options);
    if (options.compare) report.comparison = compareReports(JSON.parse(fs.readFileSync(options.compare, 'utf8')), report);
    if (options.save) {
        fs.mkdirSync(path.dirname(options.save), { recursive: true });
        fs.writeFileSync(options.save, JSON.stringify(report, null, 2) + '\n');
    }
    if (options.json) {
        log(JSON.stringify(report, null, 2));
    } else {
        for (const [stage, stats] of Object.entries(report.stages)) {
            log(stage + ': median ' + stats.medianMs.toFixed(2) + ' ms, p95 ' + stats.p95Ms.toFixed(2) + ' ms');
        }
        log('Public artifact:', report.assets);
        if (report.comparison) log('Change from baseline (ms and bytes):', report.comparison);
        log('Budgets:', report.budgets);
    }
    if (options['check-budgets'] && !report.budgets.passed) throw new Error('Benchmark budgets exceeded');
}

if (require.main === module) {
    main(process.argv.slice(2)).catch((error) => {
        console.error(error.message);
        process.exitCode = 1;
    });
}

module.exports = { optionsFrom, runBenchmarks, main };
