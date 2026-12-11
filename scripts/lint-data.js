const fs = require('node:fs');
const path = require('node:path');
const { visit } = require('jsonc-parser');
const { SUPPORTED_LANGS } = require('./lib/i18n');
const { ROOT_DIR } = require('./lib/utils');

function findDuplicateJsonKeys(text) {
    const duplicates = [];
    const objects = [];
    visit(text, {
        onObjectBegin() { objects.push(new Set()); },
        onObjectEnd() { objects.pop(); },
        onObjectProperty(key, _offset, _length, _line, _column, getPath) {
            const keys = objects.at(-1);
            if (keys.has(key)) {
                const location = [...getPath(), key].map((p) => typeof p === 'number' ? '[' + p + ']' : '/' + p);
                duplicates.push('$' + location.join(''));
            }
            keys.add(key);
        },
    });
    return duplicates;
}

function validateJsonFile(rootDir, file) {
    const issues = [];
    let parsed;
    try {
        const text = new TextDecoder('utf-8', { fatal: true }).decode(fs.readFileSync(path.join(rootDir, file)));
        if (text.includes('\r\n')) issues.push(file + ': CRLF line endings');
        if (/[ \t]+$/m.test(text)) issues.push(file + ': trailing whitespace');
        parsed = JSON.parse(text);
        for (const key of findDuplicateJsonKeys(text)) issues.push(file + ': duplicate object key at ' + key);
    } catch (error) {
        issues.push(file + ': ' + error.message);
    }
    return { issues, parsed };
}

function runDataLint(rootDir = ROOT_DIR) {
    const locales = SUPPORTED_LANGS.filter((lang) => lang !== 'en').map((lang) => 'data/i18n/' + lang + '.json');
    const files = ['package.json', 'package-lock.json', '.htmlvalidate.json', 'data/cv.json', ...locales];
    const results = Object.fromEntries(files.map((file) => [file, validateJsonFile(rootDir, file)]));
    const issues = files.flatMap((file) => results[file].issues);
    if (!issues.length) {
        const base = results['data/cv.json'].parsed;
        for (const file of locales) {
            const overlay = results[file].parsed;
            for (const [collection, key] of Object.entries({
                expertise: 'id', experience: 'id', caseStudies: 'id', githubProjects: 'name', architectureDiagrams: 'slug', skills: 'id', variants: 'slug',
            })) {
                const original = base[collection].map((item) => item[key]).sort();
                const translated = overlay[collection]?.map((item) => item[key]).sort();
                if (JSON.stringify(original) !== JSON.stringify(translated)) {
                    issues.push(file + ': ' + collection + ' identifiers differ from data/cv.json');
                }
            }
        }
    }
    return { filesCount: files.length, issues };
}

function main(rootDir) {
    const { issues, filesCount } = runDataLint(rootDir);
    if (issues.length) throw new Error(issues.join('\n'));
    console.log('Validated ' + filesCount + ' JSON files and localized identifiers.');
}

if (require.main === module) main();

module.exports = { findDuplicateJsonKeys, validateJsonFile, runDataLint, main };
