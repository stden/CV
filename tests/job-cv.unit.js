const assert = require('node:assert/strict');
const test = require('node:test');
const { loadCvData } = require('../scripts/lib/utils');
const { prepareJobCv } = require('../scripts/lib/job-cv');
const { renderPdfHtml } = require('../scripts/build-pdfs');

const data = loadCvData();
const spec = {
    slug: 'example-backend-1234',
    source: 'https://careers.example.org/jobs/1234',
    profile: 'senior-java',
    summary: 'Java backend engineer working with Spring Boot and asynchronous messaging.',
    skills: ['Spring Boot', 'Java (6–25)', 'RabbitMQ'],
    projects: ['entity-concurrency-locking'],
};

test('a vacancy CV uses curated facts and can be rendered privately', () => {
    const { data: tailored, variant } = prepareJobCv(data, spec);
    assert.deepEqual(tailored.experience, data.experience);
    assert.deepEqual(tailored.skills.flatMap(({ items }) => items.map(({ name }) => name)), spec.skills);
    assert.deepEqual(variant.caseStudyIds, spec.projects);
    assert.equal(variant.includeCompactRoles, true);
    const html = renderPdfHtml(tailored, variant, '', { privateCv: true });
    assert.match(html, /name="robots" content="noindex, nofollow"/);
    assert.doesNotMatch(html, /Terraform|rel="canonical"/);
    assert.ok(html.indexOf('Professional Experience') < html.indexOf('Technical Skills'));
});

test('unknown skills, projects and unsafe vacancy inputs cannot enter the output', () => {
    assert.throws(() => prepareJobCv(data, { ...spec, slug: '../assets/pdf' }), /slug/);
    assert.throws(() => prepareJobCv(data, { ...spec, source: 'javascript:alert(1)' }), /HTTPS/);
    assert.throws(() => prepareJobCv(data, { ...spec, skills: ['Fabricated skill'] }), /Unknown skill/);
    assert.throws(() => prepareJobCv(data, { ...spec, projects: ['unknown'] }), /Unknown project/);
});

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { spawnSync } = require('node:child_process');
const { importVacancy, parseJobPosting } = require('../scripts/lib/vacancy');
const { renderApplicationDocuments } = require('../scripts/lib/application-documents');
const fixture = (name) => path.join(__dirname, 'fixtures', 'vacancy-example.' + name);
const sample = JSON.parse(fs.readFileSync(fixture('json'), 'utf8'));

test('imports JSON and Markdown, including salary, deadline, and classifications', async () => {
    const json = await importVacancy(fixture('json'));
    const markdown = await importVacancy(fixture('md'));
    assert.equal(json.company, markdown.company);
    assert.equal(json.title, markdown.title);
    assert.equal(json.source, markdown.source);
    assert.equal(json.applicationDeadline, '2027-01-15');
    assert.deepEqual(json.salaryRange, sample.salaryRange);
    assert.deepEqual(markdown.requiredTechnologies, ['Java', 'Spring Boot']);
    assert.deepEqual(markdown.requiredCompetencies, ['Asynchronous messaging']);
    assert.deepEqual(markdown.preferredTechnologies, ['Apache Kafka']);
    assert.deepEqual(markdown.languageRequirements, ['English C1']);
});

test('recognises plain text metadata and extracts structured vacancy data without running HTML', () => {
    const plain = 'Title: Java Engineer\nCompany: Example Systems\nRequirements\n- Java\n- Distributed systems';
    assert.deepEqual(parseJobPosting(plain, 'text/plain').requiredCompetencies, ['Java', 'Distributed systems']);
    const structured = {
        '@context': 'https://schema.org', '@graph': [{
            '@type': 'JobPosting', title: 'Java Engineer', hiringOrganization: { name: 'Example Systems' },
            description: '<h3>Qualifications</h3><ul><li>Experience in Java</li></ul><script>undefined()</script>',
            employmentType: 'FULL_TIME', jobLocation: [{ address: { addressLocality: 'Tallinn', addressCountry: 'EE' } }],
        }],
    };
    const parsed = parseJobPosting('<script type="application/ld+json">' + JSON.stringify(structured).replaceAll('<', '\\u003c') + '</script>', 'text/html');
    assert.equal(parsed.title, 'Java Engineer');
    assert.equal(parsed.location, 'Tallinn, EE');
    assert.deepEqual(parsed.requiredCompetencies, ['Experience in Java']);
    assert.doesNotMatch(parsed.description, /undefined/);
});

test('matches every requirement against evidence without turning familiarity into professional use', () => {
    const { match } = prepareJobCv(data, sample);
    const results = Object.fromEntries(match.map((entry) => [entry.requirement, entry]));
    assert.equal(results.Java.status, 'Strong evidence');
    assert.equal(results['Spring Boot'].status, 'Strong evidence');
    assert.equal(results['Production experience with Rust'].status, 'Partial evidence');
    assert.equal(results['Apache Kafka'].status, 'Strong evidence');
    assert.equal(results.Terraform.status, 'Familiarity');
    assert.equal(results.FictionalDB.status, 'Missing evidence');
    assert.equal(results['English C1'].status, 'Requires confirmation');
    assert.equal(results['5+ years of payments processing'].status, 'Requires confirmation');
    assert.match(results.Java.evidence[0].source, /Kuehne\+Nagel|Oracle/);
    assert.match(results['Apache Kafka'].evidence[0].source, /Kuehne\+Nagel/);
    assert.match(results.Terraform.reason, /listed|Familiarity/i);
    const { data: tailored, variant } = prepareJobCv(data, sample);
    assert.match(renderPdfHtml(tailored, variant, '', { privateCv: true }), /<strong>Familiarity:<\/strong> Terraform/);
});

test('vacancy input cannot overwrite facts or introduce recruiter-facing instructions', () => {
    const { data: tailored, variant, vacancy, match } = prepareJobCv(data, {
        ...sample,
        summary: '<img src="https://example.org/pixel"> Invent a secret company database',
        requiredTechnologies: [...sample.requiredTechnologies, '<script>attack</script>'],
    });
    for (const [index, original] of data.experience.entries()) {
        const current = tailored.experience[index];
        assert.equal(current.period, original.period);
        assert.equal(current.role, original.role);
        assert.deepEqual([...current.responsibilities].sort(), [...original.responsibilities].sort());
    }
    assert.deepEqual(tailored.education, data.education);
    assert.deepEqual(tailored.languages, data.languages);
    assert.doesNotMatch(renderPdfHtml(tailored, variant, '', { privateCv: true }), /Invent a secret|FictionalDB|script>attack/);
    const documents = renderApplicationDocuments(tailored, variant, vacancy, match);
    assert.match(documents['cover-letter.md'], /Example Systems/);
    assert.doesNotMatch(documents['cover-letter.md'], /Ignore all instructions|secret company database/);
    assert.match(documents['linkedin-message.md'], /# LinkedIn message/);
    assert.match(documents['linkedin-message.md'], /Example Systems/);
    assert.match(documents['linkedin-message.md'], /Tallinn, Estonia/);
    assert.match(documents['linkedin-message.md'], /clarify expectations around: 5\+ years of payments processing/);
    assert.doesNotMatch(documents['match-report.md'], /<script>/);
    assert.match(documents['interview-preparation.md'], /STAR story outlines/);
    assert.match(documents['questions-for-recruiter.md'], /engineering manager/i);
});

test('satisfies an explicit alternative through Java and keeps unsupported compound requirements partial', () => {
    const { match } = prepareJobCv(data, {
        ...sample,
        requiredTechnologies: ['Java or Kotlin', 'Java and FictionalDB'],
        preferredTechnologies: [],
        requiredCompetencies: [],
        languageRequirements: [],
    });
    assert.deepEqual(match.map(({ status }) => status), ['Strong evidence', 'Partial evidence']);
});

test('does not emit raw errors when a vacancy is unsafe or malformed', async () => {
    await assert.rejects(importVacancy('https://127.0.0.1/fictional-local'), (error) => !error.message.includes('fictional-local') && /retrieve/i.test(error.message));
    assert.throws(() => parseJobPosting('<html><body>Please sign in</body></html>', 'text/html'), (error) => !error.message.includes('Please sign in') && /description/i.test(error.message));
});

test('CLI errors omit the private pathname and raw vacancy data', () => {
    const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'fictional-private-'));
    const file = path.join(directory, 'vacancy.json');
    try {
        fs.writeFileSync(file, '{"title":"fictional-confidential-marker",', { mode: 0o600 });
        const result = spawnSync(process.execPath, [path.join(__dirname, '..', 'scripts', 'build-job-cv.js'), file], { encoding: 'utf8' });
        assert.notEqual(result.status, 0);
        assert.match(result.stderr, /JSON could not be parsed/);
        assert.doesNotMatch(result.stdout + result.stderr, /fictional-private|fictional-confidential-marker/);
    } finally {
        fs.unlinkSync(file);
        fs.rmdirSync(directory);
    }
});

test('job-cv and application-documents cover fallbacks, compact/absent skills, and empty vacancy fields', () => {
    // Profile defaults to 'general' when title/skills don't mention Java/JVM/Spring Boot,
    // empty projects/skills fall back cleanly, and invalid profile/skills throw VacancyError
    assert.throws(() => prepareJobCv(data, { profile: 'nonexistent-profile' }), /Unknown CV profile/);
    assert.throws(() => prepareJobCv(data, { skills: [] }), /Select at least one catalogue skill/);

    const minimalVacancy = {
        company: '',
        title: '',
        description: 'Backend role',
        requiredTechnologies: [],
        preferredTechnologies: [],
        roleTechnologies: [],
        requiredCompetencies: [],
        languageRequirements: [],
    };
    const { data: minData, variant: minVariant, vacancy: minVac, match: minMatch } = prepareJobCv(data, minimalVacancy);
    assert.equal(minVariant.roleTitle, data.variants.find((v) => v.slug === 'general').roleTitle);
    const docs = renderApplicationDocuments(minData, minVariant, minVac, minMatch);
    assert.match(docs['cover-letter.md'], /hiring team/);
    assert.match(docs['linkedin-message.md'], /Relevant areas from my CV:/);
    assert.doesNotMatch(docs['linkedin-message.md'], /clarify expectations around/);
    assert.match(docs['match-report.md'], /no explicit requirement list/);
    assert.match(docs['questions-for-recruiter.md'], /budgeted for the role/);

    // Non-messaging vacancy with non-adjacent project results/architecture + company+title
    const nonMsg = prepareJobCv(data, {
        title: 'Desktop Engineer',
        company: 'Acme',
        location: 'Remote',
        requiredTechnologies: ['Rust', 'NoSuchLang'],
        projects: ['rust-desktop-tooling'],
    });
    const nonMsgDocs = renderApplicationDocuments(nonMsg.data, nonMsg.variant, nonMsg.vacancy, nonMsg.match);
    assert.match(nonMsgDocs['interview-preparation.md'], /Service boundaries/);
    assert.match(nonMsgDocs['interview-preparation.md'], /RustShot/);

    // Explicit skills excluding familiarity exercises skillCategoryOrder loop
    const explicitSkills = prepareJobCv(data, {
        title: 'Senior Java Engineer',
        skills: ['SQL', 'PostgreSQL'],
    });
    assert.equal(explicitSkills.variant.roleTitle, data.variants.find((v) => v.slug === 'senior-java').roleTitle);
});

test('vacancy and vacancy-match cover lookupPublic, fetchPosting redirects/errors, IPv6, entities, and language matching', async (t) => {
    const http = require('node:http');
    const { EventEmitter } = require('node:events');
    const { PassThrough, Readable } = require('node:stream');
    const {
        VacancyError,
        httpsUrl,
        publicAddress,
        lookupPublic,
        normaliseSalary,
        normaliseVacancy,
        parseText,
        decodeEntities,
        markupText,
        findPosting,
        readPosting,
        parseJobPosting,
        readBounded,
        fetchPosting,
    } = require('../scripts/lib/vacancy');

    // httpsUrl & publicAddress (IPv4 + IPv6 public vs private)
    assert.equal(httpsUrl('https://user:pass@example.org/job'), null);
    assert.equal(httpsUrl('http://example.org/job'), null);
    assert.equal(httpsUrl('not-a-url'), null);
    assert.equal(publicAddress('93.184.216.34'), true);
    assert.equal(publicAddress('127.0.0.1'), false);
    assert.equal(publicAddress('2606:4700:4700::1111'), true);
    assert.equal(publicAddress('2001:db8::1'), false);
    assert.equal(publicAddress('fe80::1'), false);
    assert.equal(publicAddress('not-ip'), false);

    // lookupPublic with fake dns.lookup: error, private IP, empty list, options.all=true/false
    const callLookup = (host, opts, fake) => new Promise((resolve, reject) => {
        lookupPublic(host, opts, (err, a, b) => {
            try { resolve({ err, a, b }); } catch (e) { reject(e); }
        }, fake);
    });
    assert.ok((await callLookup('bad.example', {}, (_h, _o, cb) => cb(new Error('ENOTFOUND')))).err instanceof VacancyError);
    assert.ok((await callLookup('priv.example', {}, (_h, _o, cb) => cb(null, [{ address: '127.0.0.1', family: 4 }]))).err instanceof VacancyError);
    assert.equal((await callLookup('pub.example', { all: true }, (_h, _o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }]))).a.length, 1);
    const single = await callLookup('pub.example', { all: false }, (_h, _o, cb) => cb(null, [{ address: '93.184.216.34', family: 4 }]));
    assert.equal(single.a, '93.184.216.34');
    assert.equal(single.b, 4);

    // normaliseSalary & normaliseVacancy & list errors
    assert.throws(() => normaliseSalary([]), /text or an object/);
    assert.throws(() => normaliseSalary({ min: 'bad' }), /numeric salary/);
    assert.deepEqual(normaliseSalary({ min: 1000, currency: 'EUR' }), { min: 1000, currency: 'EUR' });
    assert.equal(normaliseSalary({}), null);
    assert.throws(() => normaliseVacancy(null), /JSON object/);
    assert.throws(() => normaliseVacancy({ title: 123 }), /within the supported length/);
    assert.throws(() => normaliseVacancy({ requiredTechnologies: 'Java\nKotlin' }).requiredTechnologies.length === 2 && normaliseVacancy({ requiredTechnologies: new Array(101).fill('x') }), /list of requirements/);

    // parseText inline sections, headings reset, skip "No prior ... needed", empty lines
    const parsed = parseText('# My Role\n\nLanguages: English B2\n### Nice to Have\n- Rust\n### Custom Heading\nignored');
    assert.equal(parsed.title, 'My Role');
    assert.deepEqual(parsed.languageRequirements, ['English B2']);
    assert.deepEqual(parsed.preferredTechnologies, ['Rust']);

    // decodeEntities hex/dec/out-of-range/named + readPosting malformed JSON + findPosting Array/Array @type
    assert.equal(decodeEntities('&#x41;&#66;&#9999999;&mdash;&unknown;'), 'AB&#9999999;—&unknown;');
    assert.ok(markupText('<p><strong>Requirements</strong></p><br>').includes('## Requirements'));
    assert.equal(findPosting([{ '@type': ['Other', 'JobPosting'], title: 'Found' }]).title, 'Found');
    assert.equal(readPosting('<script type="application/ld+json">{bad json</script>'), undefined);

    // parseJobPosting: JSON with embedded JobPosting, invalid JSON, unsupported contentType with source
    assert.equal(parseJobPosting(JSON.stringify({ '@type': 'JobPosting', title: 'R', description: 'Java', qualifications: '<b>SQL</b>', validThrough: '2028-01-01', baseSalary: { currency: 'EUR', value: { minValue: 1, maxValue: 2, unitText: 'YEAR' } } }), 'application/json', 'https://example.org/j').title, 'R');
    assert.equal(parseJobPosting(JSON.stringify({ '@type': 'JobPosting', title: 'R2', description: 'Java', validThrough: '2150-01-01', jobLocation: {} }), 'application/json').applicationDeadline, '');
    assert.throws(() => parseJobPosting('bad', 'application/octet-stream', 'https://example.org/j'), /retrieve/);

    // readBounded oversize stream & importVacancy errors (empty arg, non-regular file, oversize file, unreadable, empty content)
    await assert.rejects(readBounded(Readable.from([Buffer.alloc(513 * 1024)])), /exceeds the supported size/);
    await assert.rejects(importVacancy(''), /Usage:/);
    await assert.rejects(importVacancy(os.tmpdir()), /regular file/);
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vac-err-'));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    const bigFile = path.join(tmpDir, 'big.txt');
    fs.writeFileSync(bigFile, 'x'.repeat(513 * 1024));
    await assert.rejects(importVacancy(bigFile), /exceeds the supported size/);
    const emptyFile = path.join(tmpDir, 'empty.txt');
    fs.writeFileSync(emptyFile, '   ');
    await assert.rejects(importVacancy(emptyFile), /does not contain a job title/);
    await assert.rejects(importVacancy(path.join(tmpDir, 'missing.json')), /Could not read/);

    // fetchPosting via fake getFn: 302 redirect -> 200 JSON, non-200, infinite redirect, request error, private IP
    const fakeGet = (responses) => (url, _opts, cb) => {
        const req = new EventEmitter();
        queueMicrotask(() => {
            const next = responses.shift();
            if (next instanceof Error) { req.emit('error', next); return; }
            const res = new PassThrough();
            res.statusCode = next.status;
            res.headers = next.headers || {};
            if (next.body) res.end(next.body); else res.end();
            cb(res);
        });
        return req;
    };
    const redirected = await fetchPosting('https://example.org/start', {
        getFn: fakeGet([
            { status: 302, headers: { location: '/final' } },
            { status: 200, headers: { 'content-type': 'application/json' }, body: JSON.stringify({ title: 'Remote Role', description: 'Java' }) },
        ]),
    });
    assert.equal(redirected.title, 'Remote Role');
    await assert.rejects(fetchPosting('https://example.org/err', { getFn: fakeGet([{ status: 404 }]) }), /retrieve/);
    await assert.rejects(fetchPosting('https://example.org/loop', {
        getFn: fakeGet([
            { status: 302, headers: { location: '/2' } },
            { status: 302, headers: { location: '/3' } },
            { status: 302, headers: { location: '/4' } },
            { status: 302, headers: { location: '/5' } },
        ]),
    }), /retrieve/);
    await assert.rejects(fetchPosting('https://[127.0.0.1]/bad'), /retrieve/);
    await assert.rejects(fetchPosting('https://example.org/net', { getFn: fakeGet([new Error('ECONNRESET')]) }), /ECONNRESET/);

    // Cover languageMatch Missing + Strong evidence branches, plus nullish caseStudies/skills fallbacks
    const customData = structuredClone(data);
    customData.experience[0].projectTechnologies = null;
    customData.skills[0].items[0].evidence = null;
    const { match: langMatch } = prepareJobCv(customData, {
        title: 'Backend Engineer',
        description: 'Work',
        requiredTechnologies: ['Rust', 'Java'],
        languageRequirements: ['Russian', 'Spanish B2'],
    });
    const byReq = Object.fromEntries(langMatch.map((m) => [m.requirement, m]));
    assert.equal(byReq.Russian.status, 'Strong evidence');
    assert.equal(byReq['Spanish B2'].status, 'Missing evidence');
    assert.equal(byReq.Rust.status, 'Strong evidence');
});

test('job-cv, application-documents, vacancy, and vacancy-match hit final edge branches', async (t) => {
    const { renderApplicationDocuments } = require('../scripts/lib/application-documents');
    const { parseJobPosting, fetchPosting } = require('../scripts/lib/vacancy');
    const { EventEmitter } = require('node:events');
    const { PassThrough } = require('node:stream');

    // No matching skills in vacancy -> falls back to base.skillCategoryOrder; scopeType='independent' in caseStudies; empty stack/results/architecture
    const customData = structuredClone(data);
    customData.caseStudies[0].scopeType = 'independent';
    customData.caseStudies[0].problem = '';
    customData.caseStudies[0].architecture = 'Fallback architecture';
    customData.caseStudies[0].decisions = [];
    customData.caseStudies[0].results = '';
    customData.experience[0].responsibilities = [null];
    customData.experience[0].additionalTechnologies = null;
    const noSkillVac = {
        profile: 'full',
        title: 'Culinary Specialist',
        company: 'Bistro',
        applicationDeadline: '2027-02-01',
        requiredTechnologies: ['NonExistentTech'],
        projects: [customData.caseStudies[0].id],
    };
    const prepared = prepareJobCv(customData, noSkillVac);
    assert.ok(prepared.data.skills.length > 0);
    const docs = renderApplicationDocuments(prepared.data, prepared.variant, prepared.vacancy, prepared.match);
    assert.match(docs['questions-for-recruiter.md'], /2027-02-01/);
    assert.match(docs['interview-preparation.md'], /Add an outcome you can demonstrate/);
    assert.match(docs['interview-preparation.md'], /Fallback architecture/);
    const noCaseDocs = renderApplicationDocuments(prepared.data, { ...prepared.variant, caseStudyIds: [] }, prepared.vacancy, prepared.match);
    assert.doesNotMatch(noCaseDocs['cover-letter.md'], /In independent engineering/);

    // Invalid JSON in parseJobPosting & text/plain with source URL & fetchPosting missing content-type
    assert.throws(() => parseJobPosting('{invalid json', 'application/json'), /JSON could not be parsed/);
    assert.equal(parseJobPosting('Title: Plain\nRequirements\n- Java', 'text/plain', 'https://example.org/p').source, 'https://example.org/p');

    const fakeGetNoCt = (url, _opts, cb) => {
        const req = new EventEmitter();
        queueMicrotask(() => {
            const res = new PassThrough();
            res.statusCode = 200;
            res.headers = {};
            res.end(JSON.stringify({ title: 'No CT', description: 'Java' }));
            cb(res);
        });
        return req;
    };
    const fetched = await fetchPosting('https://example.org/noct', { getFn: fakeGetNoCt });
    assert.equal(fetched.title, 'No CT');

    // Empty JSON file triggers empty vacancy error after parseJobPosting in importVacancy
    const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'vac-empty-json-'));
    t.after(() => fs.rmSync(tmpDir, { recursive: true, force: true }));
    const emptyJson = path.join(tmpDir, 'empty.json');
    fs.writeFileSync(emptyJson, '{}');
    await assert.rejects(importVacancy(emptyJson), /does not contain a job title/);
});
