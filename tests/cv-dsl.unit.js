const assert = require('node:assert/strict');
const fs = require('node:fs');
const Module = require('node:module');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { ROOT_DIR, loadCvData } = require('../scripts/lib/utils');
const { tokenize, parseDsl, compileDsl, exportCvToDsl, checkParityWithCv, CvdslSyntaxError, CvdslValidationError } = require('../scripts/lib/cv-dsl');
const { main } = require('../scripts/dsl');

test('CVDSL parser reads escaped strings, explicit dimensions, lists, and nested declarations', () => {
    const [instance] = parseDsl(`# A comment
candidate "Example" {
  label "A \\"quoted\\" value"
  photo_size 320x240
  options [true, false, -2, word]
  contact {
    value "label"
  }
}`);
    assert.deepEqual(instance.body.map((prop) => prop.args), [
        ['A "quoted" value'], [{ width: 320, height: 240 }], [[true, false, -2, 'word']], [],
    ]);
    assert.equal(instance.body[3].body[0].args[0], 'label');
    assert.throws(() => tokenize(42), TypeError);
    for (const invalid of ['p "open', 'p "\\x"', 'p [', 'p [a b]', 'p [a,]', 'p }', 'p x,', 'p {']) {
        assert.throws(() => parseDsl(invalid), (error) => error instanceof CvdslSyntaxError && error.line === 1 && error.col >= 1);
    }
});

test('the checked-in specification matches every projected property in the current canonical data', () => {
    const data = loadCvData();
    const source = fs.readFileSync(path.join(ROOT_DIR, 'domain', 'portfolio.cvdsl'), 'utf8');
    assert.equal(exportCvToDsl(data), source);
    const model = compileDsl(source);
    assert.ok(checkParityWithCv(model, data));
    const variant = model.find((entry) => entry.kind === 'variant');
    assert.equal(variant.properties.pdf, data.variants[0].pdfFilename);
    variant.properties.role_title += ' edited';
    assert.equal(checkParityWithCv(model, data), false);
});

test('variant visibility matches the site and each document has its own output path', () => {
    const data = loadCvData();
    const model = compileDsl(exportCvToDsl(data));
    const wise = data.variants.find((variant) => variant.slug === 'wise');
    assert.equal(model.find((entry) => entry.kind === 'variant' && entry.id === wise.slug).properties.unlisted, true);
    assert.equal(model.find((entry) => entry.kind === 'variant' && entry.id === 'full').properties.unlisted, false);
    wise.unlisted = false;
    assert.equal(checkParityWithCv(model, data), false);
    wise.slug = 'index';
    assert.throws(() => compileDsl(exportCvToDsl(data)), /variant slug "index" is reserved/);
    wise.slug = 'wise';
    wise.pdfFilename = data.variants[0].pdfFilename;
    assert.throws(() => compileDsl(exportCvToDsl(data)), /duplicate PDF filename/);
});

test('CVDSL reports invalid declarations, fields, values and unresolved links', () => {
    const cases = [
        ['unexpected id {}', /unknown declaration/],
        ['technology id', /invalid technology declaration/],
        ['technology [] {}', /invalid technology declaration/],
        ['technology "../a" {}', /invalid route slug/],
        ['skill a {}', /invalid skill declaration/],
        ['skill a of g {}', /invalid skill declaration/],
        ['skill a in 4 {}', /invalid skill declaration/],
        ['technology t { title "one"\n title "two" }\ntechnology t {}', /duplicate technology/],
        ['technology t { title {} }', /invalid or duplicate property/],
        ['technology t { title }', /invalid or duplicate property/],
        ['technology t { typo value }', /invalid or duplicate property/],
        ['technology t { title "" }', /invalid or duplicate property/],
        ['skill a in g { tech_slug? not-valid }', /invalid or duplicate property/],
        ['skill a in g { tier invalid }', /unknown skill_group/],
        ['skill a in g { tier core\n tech_slug missing }', /unknown technology/],
        ['case_study c { origin employer }', /invalid or duplicate property "origin"/],
        ['case_study c { scope_type employer }', /invalid or duplicate property "scope_type"/],
        ['case_study c { diagram missing }', /unknown diagram/],
        ['variant v { categories ["absent"] }', /unknown skill_group/],
        ['variant v { cases ["absent"] }', /unknown case_study/],
        ['variant v { projects ["absent"] }', /unknown project/],
        ['variant v { expected_pages -1 }', /invalid or duplicate property "expected_pages"/],
        ['variant v { pdf "../bad.pdf" }', /invalid or duplicate property "pdf"/],
        ['variant v { pdf 1 }', /invalid or duplicate property "pdf"/],
        ['portfolio p { locales [en] }', /invalid or duplicate property "locales"/],
        ['portfolio p { base_url 42 }', /invalid or duplicate property "base_url"/],
        ['portfolio p { base_url "bad" }', /invalid or duplicate property "base_url"/],
        ['portfolio p { base_url "http://example.org" }', /invalid or duplicate property "base_url"/],
        ['candidate p { photo_size false }', /invalid or duplicate property "photo_size"/],
        ['candidate p { photo_size 0x100 }', /invalid or duplicate property "photo_size"/],
        ['candidate p { photo_size 100x0 }', /invalid or duplicate property "photo_size"/],
        ['candidate p { core_badges [] }', /missing title/],
        ['candidate p { core_badges false }', /invalid or duplicate property "core_badges"/],
        ['', /Expected exactly one portfolio/],
    ];
    for (const [source, message] of cases) {
        assert.throws(() => compileDsl(source), (error) => error instanceof CvdslValidationError && message.test(error.message), source);
    }
});

test('CVDSL CLI sync, validate, check and ast use the same domain model', (t) => {
    const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-dsl-'));
    t.after(() => fs.rmSync(folder, { recursive: true, force: true }));
    const filename = path.join(folder, 'nested', 'portfolio.cvdsl');
    const logger = t.mock.method(console, 'log', () => {});
    main(['sync', filename]);
    const source = fs.readFileSync(filename, 'utf8');
    main(['export', filename]);
    assert.equal(fs.readFileSync(filename, 'utf8'), source);
    main(['validate', filename]);
    main(['check', filename]);
    main(['ast', filename]);
    assert.deepEqual(JSON.parse(logger.mock.calls.at(-1).arguments[0]), compileDsl(source));
    fs.writeFileSync(filename, source.replace('role_title "', 'role_title "Changed '));
    main(['validate', filename]);
    assert.throws(() => main(['check', filename]), /differs/);
    assert.throws(() => main(['bogus']), /Unknown command/);

    const cli = require.resolve('../scripts/dsl');
    const original = require.cache[cli];
    const argv = process.argv;
    try {
        process.argv = [process.execPath, cli];
        delete require.cache[cli];
        Module._load(cli, null, true);
    } finally {
        require.cache[cli] = original;
        process.argv = argv;
    }
});
