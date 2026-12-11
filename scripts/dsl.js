const fs = require('node:fs');
const path = require('node:path');
const { ROOT_DIR, loadCvData } = require('./lib/utils');
const { compileDsl, exportCvToDsl, checkParityWithCv } = require('./lib/cv-dsl');

function main([command = 'check', filename = path.join(ROOT_DIR, 'domain', 'portfolio.cvdsl')] = process.argv.slice(2)) {
    if (command === 'export' || command === 'sync') {
        const source = exportCvToDsl(loadCvData());
        compileDsl(source);
        fs.mkdirSync(path.dirname(filename), { recursive: true });
        fs.writeFileSync(filename, source);
        console.log(`Wrote ${filename}`);
        return;
    }
    if (!['ast', 'validate', 'check'].includes(command)) {
        throw new Error(`Unknown command "${command}". Use check, validate, sync, export or ast.`);
    }
    const model = compileDsl(fs.readFileSync(filename, 'utf8'));
    if (command === 'check' && !checkParityWithCv(model, loadCvData())) {
        throw new Error('Specification differs from the current CV. Run npm run dsl:sync.');
    }
    console.log(command === 'ast' ? JSON.stringify(model, null, 2) : `CVDSL ${command} passed (${model.length} declarations).`);
}

if (require.main === module) main();
module.exports = { main };
