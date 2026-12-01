const fs = require('node:fs');
const path = require('node:path');
const { ROOT_DIR, loadCvData } = require('./lib/utils');
const { compileDsl, exportCvToDsl, checkParityWithCv } = require('./lib/cv-dsl');

const DEFAULT_DSL_PATH = path.join(ROOT_DIR, 'domain', 'portfolio.cvdsl');

function loadArticlesData() {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'data', 'articles.json'), 'utf8'));
}

function main() {
    const command = process.argv[2] || 'check';
    const dslPath = process.argv[3] ? path.resolve(process.argv[3]) : DEFAULT_DSL_PATH;
    const cvData = loadCvData();
    const articlesData = loadArticlesData();

    if (command === 'export') {
        const dslText = exportCvToDsl(cvData, articlesData);
        const ir = compileDsl(dslText);
        const parity = checkParityWithCv(ir, cvData, articlesData);
        if (!parity.matched) {
            throw new Error(`Exported DSL failed parity check:\n- ${parity.mismatches.join('\n- ')}`);
        }
        fs.mkdirSync(path.dirname(dslPath), { recursive: true });
        fs.writeFileSync(dslPath, dslText, 'utf8');
        console.log(`Exported ${path.relative(ROOT_DIR, dslPath)} (${ir.experiences.length} experiences, ${ir.skills.length} skills, ${ir.projects.length} projects, ${ir.variants.length} variants, ${ir.articles.length} articles).`);
        return;
    }

    if (command === 'check') {
        const dslText = fs.readFileSync(dslPath, 'utf8');
        const ir = compileDsl(dslText);
        const parity = checkParityWithCv(ir, cvData, articlesData);
        if (!parity.matched) {
            throw new Error(`DSL parity check failed:\n- ${parity.mismatches.join('\n- ')}`);
        }
        console.log(`CVDSL validation & parity passed: ${ir.skills.length} skills, ${ir.experiences.length} experiences, ${ir.roleAlignments.length} role alignments, ${ir.variants.length} variants.`);
        return;
    }

    if (command === 'ast') {
        const dslText = fs.readFileSync(dslPath, 'utf8');
        const ir = compileDsl(dslText);
        console.log(JSON.stringify(ir, null, 2));
        return;
    }

    throw new Error(`Unknown command "${command}". Expected: export | check | ast`);
}

if (require.main === module) {
    try {
        main();
    } catch (error) {
        console.error(error.message);
        process.exitCode = 1;
    }
}
