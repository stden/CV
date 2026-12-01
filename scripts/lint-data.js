const fs = require('node:fs');
const path = require('node:path');
const { ROOT_DIR, loadCvData } = require('./lib/utils');
const { loadLocales } = require('./lib/i18n');

const UTF8 = new TextDecoder('utf8', { fatal: true });

function findDuplicateJsonKeys(text) {
    const duplicates = [];
    let index = 0;
    const len = text.length;

    function skipWhitespace() {
        while (index < len && /\s/.test(text[index])) index++;
    }

    function readString() {
        index++; // opening quote
        let raw = '';
        while (index < len) {
            const ch = text[index++];
            if (ch === '\\') {
                const next = text[index++];
                if (next === 'u') {
                    const hex = text.slice(index, index + 4);
                    raw += String.fromCharCode(Number.parseInt(hex, 16));
                    index += 4;
                } else {
                    const escapes = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
                    raw += escapes[next] ?? next;
                }
            } else if (ch === '"') {
                return raw;
            } else {
                raw += ch;
            }
        }
        throw new Error('Unterminated string literal in JSON');
    }

    function parseValue(pointer) {
        skipWhitespace();
        if (index >= len) return;
        const ch = text[index];
        if (ch === '{') {
            index++;
            const seen = new Set();
            skipWhitespace();
            if (text[index] === '}') {
                index++;
                return;
            }
            while (index < len) {
                skipWhitespace();
                if (text[index] !== '"') break;
                const key = readString();
                if (seen.has(key)) {
                    duplicates.push(`${pointer}/${key}`);
                } else {
                    seen.add(key);
                }
                skipWhitespace();
                if (text[index] === ':') index++;
                parseValue(`${pointer}/${key}`);
                skipWhitespace();
                if (text[index] === ',') {
                    index++;
                } else if (text[index] === '}') {
                    index++;
                    break;
                } else {
                    break;
                }
            }
            return;
        }
        if (ch === '[') {
            index++;
            skipWhitespace();
            if (text[index] === ']') {
                index++;
                return;
            }
            let itemIndex = 0;
            while (index < len) {
                parseValue(`${pointer}[${itemIndex++}]`);
                skipWhitespace();
                if (text[index] === ',') {
                    index++;
                } else if (text[index] === ']') {
                    index++;
                    break;
                } else {
                    break;
                }
            }
            return;
        }
        if (ch === '"') {
            readString();
            return;
        }
        while (index < len && !/[\s,}\]]/.test(text[index])) index++;
    }

    parseValue('$');
    return duplicates;
}

function collectJsonFiles(rootDir) {
    const targets = [];
    const fixed = ['package.json', '.htmlvalidate.json', 'candidate.json', 'skills-evidence.json', 'role-alignment.json'];
    for (const rel of fixed) {
        const full = path.join(rootDir, rel);
        if (fs.existsSync(full)) targets.push(rel);
    }
    for (const dir of ['data', 'data/locales', 'tests/fixtures']) {
        const abs = path.join(rootDir, dir);
        if (!fs.existsSync(abs)) continue;
        for (const entry of fs.readdirSync(abs, { withFileTypes: true })) {
            if (entry.isFile() && entry.name.endsWith('.json')) {
                targets.push(path.posix.join(dir, entry.name));
            }
        }
    }
    return [...new Set(targets)].sort();
}

function validateJsonFile(rootDir, relativePath) {
    const fullPath = path.join(rootDir, relativePath);
    const bytes = fs.readFileSync(fullPath);
    const text = UTF8.decode(bytes);
    const issues = [];

    if (text.includes('\0')) issues.push(`${relativePath}: contains NUL byte`);
    if (text.includes('\r\n')) issues.push(`${relativePath}: uses CRLF line endings instead of LF`);
    if (/[ \t]+$/m.test(text)) issues.push(`${relativePath}: contains trailing whitespace`);

    let parsed;
    try {
        parsed = JSON.parse(text);
    } catch (error) {
        issues.push(`${relativePath}: invalid JSON (${error.message})`);
        return { issues, parsed: null };
    }

    for (const dup of findDuplicateJsonKeys(text)) {
        issues.push(`${relativePath}: duplicate object key at ${dup}`);
    }

    return { issues, parsed };
}

function validatePublicExportMetadata(relativePath, parsed) {
    const issues = [];
    if (!parsed || typeof parsed !== 'object') return issues;
    for (const key of ['schemaVersion', 'canonicalProfileUrl', 'contentRevisionDate']) {
        if (typeof parsed[key] !== 'string' || !parsed[key].trim()) {
            issues.push(`${relativePath}: missing or empty "${key}"`);
        }
    }
    return issues;
}

function runDataLint(rootDir = ROOT_DIR) {
    const files = collectJsonFiles(rootDir);
    const issues = [];

    for (const rel of files) {
        const { issues: fileIssues, parsed } = validateJsonFile(rootDir, rel);
        issues.push(...fileIssues);
        if (['candidate.json', 'skills-evidence.json', 'role-alignment.json'].includes(rel)) {
            issues.push(...validatePublicExportMetadata(rel, parsed));
        }
    }

    if (rootDir === ROOT_DIR) {
        const data = loadCvData();
        loadLocales(data);
    }

    return { filesCount: files.length, issues };
}

if (require.main === module) {
    try {
        const result = runDataLint();
        if (result.issues.length > 0) {
            for (const issue of result.issues) console.error(issue);
            process.exitCode = 1;
        } else {
            console.log(`Data lint passed across ${result.filesCount} JSON files (syntax, duplicate keys, LF/whitespace, and locale parity).`);
        }
    } catch (error) {
        console.error(`Data lint failed: ${error.message}`);
        process.exitCode = 1;
    }
}

module.exports = {
    findDuplicateJsonKeys,
    validateJsonFile,
    runDataLint,
};
