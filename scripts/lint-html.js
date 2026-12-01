const fs = require('node:fs');
const path = require('node:path');
const { HtmlValidate, FileSystemConfigLoader } = require('html-validate');
const { ROOT_DIR, loadCvData } = require('./lib/utils');
const { publicFiles } = require('./lib/public-artifact');

async function findHtmlTargets(artifactRoot) {
    const resolvedRoot = path.resolve(artifactRoot);
    if (fs.existsSync(resolvedRoot) && fs.statSync(resolvedRoot).isDirectory()) {
        const files = [];
        const walk = (dir) => {
            for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
                const full = path.join(dir, entry.name);
                if (entry.isDirectory()) walk(full);
                else if (entry.isFile() && entry.name.endsWith('.html')) files.push(full);
            }
        };
        walk(resolvedRoot);
        return files.sort();
    }

    const data = loadCvData();
    return publicFiles(data)
        .filter((file) => file.endsWith('.html'))
        .map((file) => path.join(ROOT_DIR, file))
        .filter((full) => fs.existsSync(full));
}

async function main() {
    const args = process.argv.slice(2);
    const rootArgIdx = args.indexOf('--artifact-root');
    const artifactRoot = rootArgIdx !== -1 && args[rootArgIdx + 1]
        ? args[rootArgIdx + 1]
        : path.join(ROOT_DIR, '_site');

    const targets = await findHtmlTargets(artifactRoot);
    if (targets.length === 0) {
        throw new Error('No HTML files found to validate.');
    }

    const loader = new FileSystemConfigLoader();
    const htmlvalidate = new HtmlValidate(loader);

    let errors = 0;
    let checked = 0;
    for (const file of targets) {
        const report = await htmlvalidate.validateFile(file);
        checked++;
        if (!report.valid) {
            errors += report.errorCount;
            const rel = path.relative(ROOT_DIR, file);
            for (const result of report.results) {
                for (const msg of result.messages) {
                    if (msg.severity === 2) {
                        console.error(`${rel}:${msg.line}:${msg.column} [${msg.ruleId}] ${msg.message}`);
                    }
                }
            }
        }
    }

    if (errors > 0) {
        console.error(`HTML validation failed with ${errors} error(s) across ${checked} files.`);
        process.exitCode = 1;
        return;
    }

    console.log(`HTML validation passed across ${checked} file(s).`);
}

main().catch((error) => {
    console.error(error.message);
    process.exitCode = 1;
});
