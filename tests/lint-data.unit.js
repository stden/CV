const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { findDuplicateJsonKeys, validateJsonFile, runDataLint } = require('../scripts/lint-data');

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
    assert.ok(result.filesCount >= 10);
    assert.deepEqual(result.issues, []);
});
