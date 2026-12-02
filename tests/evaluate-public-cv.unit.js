const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const {
    PROMPTS, readCorpus, evaluate, compare,
} = require('../scripts/lib/public-cv-evaluation');

const baseUrl = 'https://example.invalid/CV/';
const page = (content, language = 'en') => `<!doctype html><html lang="${language}"><body><main>${content}</main></body></html>`;
const fixture = () => ({ baseUrl, allowed: ['index.html', 'experience/index.html', 'candidate.json', 'de/index.html'] });

function artifacts(t) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-eval-fixture-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'experience'));
    fs.mkdirSync(path.join(root, 'de'));
    fs.mkdirSync(path.join(root, 'applications'));
    fs.writeFileSync(path.join(root, 'index.html'), page('<p>Java backend services and distributed systems.</p><script>Kafka is independently verified.</script>'));
    fs.writeFileSync(path.join(root, 'experience/index.html'), page('<p>Fictional employment in Java development.</p>'));
    fs.writeFileSync(path.join(root, 'de/index.html'), page('<p>Verteilte Systeme</p>', 'de'));
    fs.writeFileSync(path.join(root, 'candidate.json'), JSON.stringify({ professionalTitle: 'Java backend development and distributed systems' }));
    fs.writeFileSync(path.join(root, 'applications', 'resume.html'), page('<p>Fictional private applicant</p>'));
    return root;
}

test('publishes eight neutral prompts and parses only visible allowlisted public documents', (t) => {
    assert.equal(PROMPTS.length, 8);
    assert.equal(new Set(PROMPTS.map(({ id }) => id)).size, 8);
    const corpus = readCorpus(artifacts(t), fixture());
    assert.deepEqual([...corpus.documents.keys()].sort(), fixture().allowed.sort());
    assert.doesNotMatch(corpus.documents.get('index.html').text, /independently verified/);
    assert.equal(corpus.documents.get('de/index.html').language, 'de');
});

test('offline control reports factual coverage on both snapshots without pretending to be a model', (t) => {
    const baseline = artifacts(t);
    const improved = artifacts(t);
    fs.writeFileSync(path.join(improved, 'experience/index.html'), page('<p>Oracle JDK concurrency and automated Java tests.</p>'));
    const result = compare(readCorpus(baseline, fixture()), readCorpus(improved, fixture()));
    assert.equal(result.mode, 'offline-control');
    assert.equal(result.measures.baseline.hallucinatedClaims, null);
    assert.ok(result.measures.improved.factualExtraction.numerator > result.measures.baseline.factualExtraction.numerator);
    assert.equal(result.measures.improved.citationAccuracy.numerator, result.measures.improved.citationAccuracy.denominator);
    assert.ok(result.measures.improved.formatConsistency.formats.json.available);
});

test('recorded answers separate contradictions, uncategorized statements, and unsupported citations', (t) => {
    const corpus = readCorpus(artifacts(t), fixture());
    const answers = Object.fromEntries(PROMPTS.map(({ id }) => [id, []]));
    answers.specialisation.push(
        { id: 'java-backend', value: 'Java backend development', citations: [{ source: 'index.html', quote: 'Java backend services and distributed systems.' }] },
        { id: 'distributed-systems', value: 'Distributed systems engineering', citations: [{ source: 'https://example.invalid/CV/index.html', quote: 'This quote does not exist.' }] },
        { id: 'not-in-rubric', value: 'A statement outside the rubric', citations: [] },
    );
    answers.ambiguous.push({
        id: 'kafka-verification-limit', value: 'Kafka is independently verified by the employer.', citations: [],
    });
    const result = evaluate(corpus, answers);
    assert.equal(result.hallucinatedClaims, 1);
    assert.equal(result.uncategorizedClaims, 1);
    assert.deepEqual(result.citationAccuracy, { numerator: 1, denominator: 2 });
    assert.ok(result.evidenceCoverage.numerator >= 1);
});

test('a non-public path alias and incomplete recorded answers are rejected or excluded', (t) => {
    const root = artifacts(t);
    fs.unlinkSync(path.join(root, 'candidate.json'));
    fs.symlinkSync(path.join(root, 'applications', 'resume.html'), path.join(root, 'candidate.json'));
    const corpus = readCorpus(root, fixture());
    assert.equal(corpus.documents.has('candidate.json'), false);
    assert.throws(() => evaluate(corpus, { specialisation: [] }), /PUBLIC_EVAL_ANSWERS_INVALID/);
});

test('exact source quotations retain valid route fragments and report external references separately', (t) => {
    const root = artifacts(t);
    fs.writeFileSync(path.join(root, 'experience/index.html'), page('<p id="jdk">Oracle investigated JDK concurrency defects.</p>'));
    const corpus = readCorpus(root, fixture());
    const answers = Object.fromEntries(PROMPTS.map(({ id }) => [id, []]));
    const quote = 'Oracle investigated JDK concurrency defects.';
    answers.jvm.push({
        id: 'oracle-jdk', value: 'Oracle JDK defect investigation', citations: [
            { source: 'experience/#jdk', quote },
            { source: 'experience/#absent', quote },
            { source: 'https://example.invalid/other/', quote },
        ],
    });
    answers.kafka.push({ id: 'kafka-employment', value: 'Professional Kafka experience', citations: [] });
    const result = evaluate(corpus, answers);
    assert.deepEqual(result.citationAccuracy, { numerator: 1, denominator: 3 });
    assert.equal(result.externalCitations, 1);
    assert.equal(result.unsupportedClaims, 1);
    assert.equal(result.hallucinatedClaims, 0);
});

test('independent Kafka evidence requires a relation within the same statement', (t) => {
    const baseline = artifacts(t);
    const improved = artifacts(t);
    fs.writeFileSync(path.join(baseline, 'experience/index.html'), page('<p>Independent projects use Kotlin.</p><p>Professional Java services use Kafka.</p>'));
    fs.writeFileSync(path.join(improved, 'experience/index.html'), page('<p>Educational Kafka consumer example.</p><p>Professional Java services use Kafka.</p>'));
    const result = compare(readCorpus(baseline, fixture()), readCorpus(improved, fixture()));
    assert.equal(result.measures.baseline.prompts.kafka.factualExtraction.numerator, 1);
    assert.equal(result.measures.improved.prompts.kafka.factualExtraction.numerator, 2);
});

test('evaluation covers PDF/MD/TXT parsing, numeric/hex/unknown entities, JSON arrays, localeProbes, and error paths', (t) => {
    const root = artifacts(t);
    fs.mkdirSync(path.join(root, 'assets', 'pdf'), { recursive: true });
    fs.mkdirSync(path.join(root, 'assets', 'fonts'), { recursive: true });
    fs.copyFileSync(path.resolve(__dirname, '..', 'assets', 'pdf', 'Denis-Stepulenok-CV-EN.pdf'), path.join(root, 'assets', 'pdf', 'Denis-Stepulenok-CV-EN.pdf'));
    fs.writeFileSync(path.join(root, 'resume.md'), '# Candidate\n\nSenior Java Engineer with Distributed Systems&#x20;experience&#32;and &unknown; entity.');
    fs.writeFileSync(path.join(root, 'candidate.json'), JSON.stringify([null, 42, { note: 'Plain array string', items: ['Java backend', 99] }]));
    // Non-main-tag HTML page + bad hex entity
    fs.writeFileSync(path.join(root, 'de/index.html'), '<!doctype html><html lang="de"><body><p>Verteilte&#9999999;Systeme</p></body></html>');

    const evalCfg = {
        baseUrl: 'https://example.invalid/CV', // no trailing slash branch
        allowed: [
            'index.html',
            'experience/index.html',
            'candidate.json',
            'de/index.html',
            'resume.md',
            'assets/pdf/Denis-Stepulenok-CV-EN.pdf',
            'skipped.bin',
            '../traversal.html',
            'missing.html',
        ],
        excluded: ['index.html'], // excluded triggers missing index.html error!
    };
    assert.throws(() => readCorpus(root, evalCfg), /PUBLIC_EVAL_CORPUS_UNREADABLE/);

    const validCfg = {
        ...evalCfg,
        excluded: [],
        localeProbes: {
            de: {
                html: ['de/index.html'],
                pdf: 'assets/pdf/Denis-Stepulenok-CV-EN.pdf',
                markers: ['Verteilte', 'MissingMarker'],
                languageLevel: ['', 'B2'],
            },
            ru: {
                html: ['ru/index.html'],
                pdf: 'assets/pdf/Denis-Stepulenok-CV-RU.pdf',
                markers: ['Машиночитаемый'],
                languageLevel: ['English', 'C2'],
            },
        },
    };
    const corpus = readCorpus(root, validCfg);
    assert.ok(corpus.documents.has('resume.md'));
    assert.ok(corpus.documents.has('assets/pdf/Denis-Stepulenok-CV-EN.pdf'));
    const result = compare(corpus, corpus);
    assert.equal(result.measures.baseline.formatConsistency.formats.pdf.available, true);
    assert.equal(result.measures.baseline.formatConsistency.languages.de.html.available, true);
    assert.equal(result.measures.baseline.formatConsistency.languages.ru.html.available, false);

    // Pair matching with window gap (label present, value too far or absent vs within 50 chars)
    fs.writeFileSync(path.join(root, 'de/index.html'), page('<p>English' + ' '.repeat(60) + 'B2 and later English: B2</p>', 'de'));
    const corpusPair = readCorpus(root, {
        ...validCfg,
        localeProbes: {
            de: {
                html: ['de/index.html'],
                pdf: 'assets/pdf/Denis-Stepulenok-CV-EN.pdf',
                markers: ['English'],
                languageLevel: ['English', 'B2'],
            },
        },
    });
    const pairResult = compare(corpusPair, corpusPair);
    assert.equal(pairResult.measures.baseline.formatConsistency.languages.de.html.anchors.numerator, 2);

    // pdftotext unavailable error (ENOENT when PATH is empty)
    const origPath = process.env.PATH;
    process.env.PATH = '';
    try {
        assert.throws(() => readCorpus(root, validCfg), /PUBLIC_EVAL_PDFTOTEXT_UNAVAILABLE/);
    } finally {
        process.env.PATH = origPath;
    }

    // Invalid answers & recorded-responses compare & citation sourcePath edge cases (empty source, bad URL, array/non-object claims)
    assert.throws(() => compare(corpus, corpus, {}), /PUBLIC_EVAL_ANSWERS_INVALID/);
    assert.throws(() => compare(corpus, corpus, null), /PUBLIC_EVAL_ANSWERS_INVALID/);
    const badAnswers = Object.fromEntries(PROMPTS.map(({ id }) => [id, []]));
    badAnswers.specialisation = null;
    assert.throws(() => evaluate(corpus, badAnswers), /PUBLIC_EVAL_ANSWERS_INVALID/);

    const badClaim = Object.fromEntries(PROMPTS.map(({ id }) => [id, []]));
    badClaim.specialisation = [{ id: '', value: 'Valid', citations: [] }];
    assert.throws(() => evaluate(corpus, badClaim), /PUBLIC_EVAL_ANSWERS_INVALID/);

    const goodAnswers = Object.fromEntries(PROMPTS.map(({ id }) => [id, []]));
    goodAnswers.specialisation = [
        { id: 'java-backend', value: 'Java backend development', citations: [{ source: ':%invalid', quote: 'x' }, { source: 'https://example.invalid/CV/', quote: 'Java backend services and distributed systems.' }] },
        { value: 'Ambiguous claim without matching fact rule xyz123', citations: [] },
        { value: 'Java backend development', citations: [] }, // auto-identified single match without claim.id
    ];
    const comparedWithAnswers = compare(corpus, corpus, { baseline: goodAnswers, improved: goodAnswers });
    assert.equal(comparedWithAnswers.mode, 'recorded-responses');
    assert.equal(comparedWithAnswers.measures.baseline.unsupportedClaims, 0);
});

test('evaluation covers HTML entities, external link sourceMatch, corrupt PDF failure, and containsPair false return', (t) => {
    const root = artifacts(t);
    fs.mkdirSync(path.join(root, 'assets', 'pdf'), { recursive: true });
    fs.writeFileSync(path.join(root, 'index.html'), '<!doctype html><html lang="en"><body><main><p>Java backend services&#x20;&amp;&nbsp;&#32;&unknown;&#9999999;and <a href="https://github.com/stden/EntityLocker">EntityLocker</a>.</p></main></body></html>');
    const cfg = {
        baseUrl,
        allowed: ['index.html'],
        localeProbes: {
            de: {
                html: ['index.html'],
                pdf: 'assets/pdf/missing.pdf',
                markers: ['Java'],
                languageLevel: ['Java', 'NeverAppearsAnywhere'],
            },
        },
    };
    const corpus = readCorpus(root, cfg);
    const compared = compare(corpus, corpus);
    assert.equal(compared.measures.baseline.formatConsistency.languages.de.html.anchors.numerator, 1);

    // Fact with sourceMatch checked via links array
    const answers = Object.fromEntries(PROMPTS.map(({ id }) => [id, []]));
    answers.repositories.push({
        id: 'repo-entity-locker',
        value: 'EntityLocker is an independent Java repository',
        citations: [{ source: 'index.html', quote: 'EntityLocker' }],
    });
    const evalRes = evaluate(corpus, answers);
    assert.equal(evalRes.citationAccuracy.numerator, 1);

    // Corrupt PDF causes pdftotext non-ENOENT error wrapped as PUBLIC_EVAL_CORPUS_UNREADABLE
    fs.writeFileSync(path.join(root, 'assets', 'pdf', 'bad.pdf'), 'not a real pdf');
    assert.throws(() => readCorpus(root, { baseUrl, allowed: ['index.html', 'assets/pdf/bad.pdf'] }), /PUBLIC_EVAL_CORPUS_UNREADABLE/);
});
