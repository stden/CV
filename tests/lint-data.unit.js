const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { findDuplicateJsonKeys, validateJsonFile, runDataLint, main } = require('../scripts/lint-data');

test('findDuplicateJsonKeys detects repeated object keys even inside nested structures', () => {
    assert.deepEqual(findDuplicateJsonKeys('{"a": 1, "b": {"c": 2}}'), []);
    assert.deepEqual(findDuplicateJsonKeys('{"a": 1, "a": 2}'), ['$/a']);
    assert.deepEqual(findDuplicateJsonKeys('{"outer": [{"k": 1, "k": 2}]}'), ['$/outer[0]/k']);
});

test('validateJsonFile catches invalid syntax, duplicate keys, CRLF endings, and trailing whitespace', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-data-test-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));

    fs.writeFileSync(path.join(dir, 'clean.json'), '{\n  "ok": true\n}\n');
    assert.deepEqual(validateJsonFile(dir, 'clean.json').issues, []);

    fs.writeFileSync(path.join(dir, 'dup.json'), '{\n  "x": 1,\n  "x": 2  \r\n}\r\n');
    const issues = validateJsonFile(dir, 'dup.json').issues;
    assert.ok(issues.some((msg) => msg.includes('duplicate object key')));
    assert.ok(issues.some((msg) => msg.includes('CRLF')));
    assert.ok(issues.some((msg) => msg.includes('trailing whitespace')));
});

test('repository JSON data passes full data and locale lint', () => {
    const result = runDataLint();
    assert.ok(result.filesCount >= 6);
    assert.deepEqual(result.issues, []);
});

test('localized data lint reports malformed files and stale locale identifiers', (t) => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lint-data-overlay-'));
    t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
    const root = path.resolve(__dirname, '..');
    for (const entry of ['package.json', 'package-lock.json', '.htmlvalidate.json', 'data']) {
        fs.cpSync(path.join(root, entry), path.join(dir, entry), { recursive: true });
    }
    const overlayFile = path.join(dir, 'data/i18n/ee.json');
    const overlay = JSON.parse(fs.readFileSync(overlayFile, 'utf8'));
    delete overlay.variants;
    overlay.expertise[0].id = 'misspelled';
    overlay.experience[0].id = 'unrecognized';
    fs.writeFileSync(overlayFile, JSON.stringify(overlay));
    assert.deepEqual(runDataLint(dir).issues.map((s) => s.split(' ')[1]), ['expertise', 'experience', 'variants']);
    fs.writeFileSync(overlayFile, Buffer.from([255]));
    assert.equal(runDataLint(dir).issues.length, 1);
    assert.throws(() => main(dir), /ee.json/);
});
