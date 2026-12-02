const assert = require('node:assert/strict');
const { test } = require('node:test');
const data = require('../data/cv.json');
const { PROFILE_FORMATS, createPublicProfile } = require('../scripts/lib/public-profile');
const { publicFiles, availableLanguages } = require('../scripts/lib/public-artifact');
const { renderResume, renderLlms } = require('../scripts/build-profile');

test('profile exports project a fixed set of public facts from the canonical CV', () => {
    const cv = structuredClone(data);
    const ignored = 'Fictional private field';
    cv.profile.contact.phone = ignored;
    cv.profile.availability.privateNote = ignored;
    cv.experience[0].privateProject = ignored;
    cv.privateApplications = [ignored];
    const bundle = createPublicProfile(cv);
    assert.ok(!JSON.stringify(bundle).includes(ignored));
    assert.equal(bundle.candidate.professionalTitle, cv.profile.title);
    assert.equal(bundle.candidate.contentRevisionDate, cv.publicProfile.contentRevisionDate);
    assert.deepEqual(bundle.candidate.employment.map(({ id, employer, title, period }) => [id, employer, title, period]),
        cv.experience.map(({ id, company, role, period }) => [id, company, role, period]));
    assert.equal(bundle.candidate.employment[0].startDate, '2018-05');
    assert.equal(bundle.candidate.employment[0].endDate, null);
    assert.equal(bundle.candidate.employment[1].endDate, '2018-05');
    for (const markdown of [true, false]) {
        const text = renderResume(bundle, markdown);
        assert.ok(text.includes(cv.profile.name));
        assert.ok(text.includes(cv.experience[0].period));
        assert.ok(text.includes(bundle.candidate.cv.pdf));
        assert.ok(text.includes(cv.publicProfile.contentRevisionDate));
    }
    for (const file of ['resume.md', 'resume.txt', 'candidate.json', 'skills-evidence.json', 'role-alignment.json']) {
        assert.ok(renderLlms(bundle.candidate).includes(bundle.candidate.canonicalProfileUrl + file));
    }
});

test('source and role evidence preserve the difference between employer claims and public references', () => {
    const generated = createPublicProfile(data);
    const skills = generated.skillsEvidence.skills;
    const kafka = skills.find(({ id }) => id === 'apache-kafka');
    assert.equal(kafka.category, 'primary-professional');
    assert.ok(kafka.evidence.every(({ type, verificationStatus, lastVerifiedDate }) =>
        type === 'employment' && verificationStatus === 'candidate-reported' && lastVerifiedDate === null));
    assert.ok(generated.candidate.projects.every(({ sources, lastVerifiedDate, ci }) =>
        sources.length === 1 && lastVerifiedDate === null && ci.status === 'Not verified'));
    const evidence = skills.flatMap((skill) => skill.evidence.map(({ id }) => id));
    assert.equal(evidence.length, new Set(evidence).size);
    assert.equal(generated.roleAlignment.roles.length, 7);
    for (const role of generated.roleAlignment.roles) {
        assert.ok(role.evidenceIds.every((id) => evidence.includes(id)));
        assert.ok(role.limitations.length);
        assert.ok(role.requiresConfirmation.length);
    }
});

test('each output is explicitly staged and equivalent-language metadata avoids unbuilt article routes', () => {
    const files = publicFiles(data);
    assert.ok(Object.keys(PROFILE_FORMATS).every((name) => files.includes(name)));
    assert.ok(files.includes('role-alignment/index.html'));
    assert.ok(files.includes('articles/index.html'));
    assert.ok(!files.includes('data/cv.json'));
    assert.ok(!files.includes('ru/articles/index.html'));
    assert.deepEqual(availableLanguages('role-alignment/'), ['en']);
    assert.deepEqual(availableLanguages('articles/'), ['en']);
});

test('public profile validation rejects malformed selections, dates, skills, URLs, and includes verified metadata when present', () => {
    const cvNoProfile = structuredClone(data);
    delete cvNoProfile.publicProfile;
    assert.throws(() => createPublicProfile(cvNoProfile), /PUBLIC_PROFILE_REVISION_INVALID/);

    const cvBadDate = structuredClone(data);
    cvBadDate.publicProfile.contentRevisionDate = 'not-a-date';
    assert.throws(() => createPublicProfile(cvBadDate), /PUBLIC_PROFILE_REVISION_INVALID/);

    const cvBadSelect = structuredClone(data);
    cvBadSelect.publicProfile.employmentIds = ['nonexistent'];
    assert.throws(() => createPublicProfile(cvBadSelect), /PUBLIC_PROFILE_SELECTION_INVALID/);

    const cvDupSelect = structuredClone(data);
    cvDupSelect.publicProfile.employmentIds = [data.experience[0].id, data.experience[0].id];
    assert.throws(() => createPublicProfile(cvDupSelect), /PUBLIC_PROFILE_SELECTION_INVALID/);

    const cvBadPeriod = structuredClone(data);
    cvBadPeriod.experience[0].period = 'Invalid Period';
    assert.throws(() => createPublicProfile(cvBadPeriod), /PUBLIC_EMPLOYMENT_PERIOD_INVALID/);

    const cvBadMonth = structuredClone(data);
    cvBadMonth.experience[0].period = 'Smarch 2020 – Present';
    assert.throws(() => createPublicProfile(cvBadMonth), /PUBLIC_EMPLOYMENT_PERIOD_INVALID/);

    const cvEndBeforeStart = structuredClone(data);
    cvEndBeforeStart.experience[1].period = 'May 2018 – May 2017';
    assert.throws(() => createPublicProfile(cvEndBeforeStart), /PUBLIC_EMPLOYMENT_PERIOD_INVALID/);

    const cvBadSkill = structuredClone(data);
    cvBadSkill.skills[0].items[0].tier = 'invalid-tier';
    assert.throws(() => createPublicProfile(cvBadSkill), /PUBLIC_SKILL_INVALID/);

    const cvBadProjectUrl = structuredClone(data);
    cvBadProjectUrl.githubProjects[0].url = 'https://evil.invalid/repo';
    assert.throws(() => createPublicProfile(cvBadProjectUrl), /PUBLIC_PROFILE_SOURCE_INVALID/);

    const cvBadRole = structuredClone(data);
    cvBadRole.publicProfile.roleAlignment[0].competencyIds.push('nonexistent-skill-id');
    assert.throws(() => createPublicProfile(cvBadRole), /PUBLIC_ROLE_ALIGNMENT_INVALID/);

    // Cover verified snapshot sources, CI url, missing evidence refs, and empty evidence fallback
    const cvVerified = structuredClone(data);
    const project0 = cvVerified.githubProjects[0];
    cvVerified.githubProjectVerification = {
        [project0.name]: {
            verifiedAt: '2026-12-01',
            ciStatus: 'Passing',
            ciUrl: `${project0.url}/actions/runs/1`,
            sources: [
                { kind: 'source', url: `${project0.url}/blob/abc/src/lib.rs` },
                { kind: 'invalid-kind', url: `${project0.url}/blob/abc/other` },
            ],
        },
        [cvVerified.githubProjects[1].name]: {
            verifiedAt: 'bad-date',
        },
    };
    cvVerified.skills[0].items[0].evidence = [
        { kind: 'employment', ref: 'nonexistent-role' },
        { kind: 'independent', ref: 'nonexistent-case' },
        { kind: 'public-repository', ref: project0.url },
    ];
    cvVerified.skills[0].items[1].evidence = [];
    const verifiedBundle = createPublicProfile(cvVerified);
    const verifiedProj = verifiedBundle.candidate.projects.find((p) => p.name === project0.name);
    assert.equal(verifiedProj.ci.status, 'Passing');
    assert.equal(verifiedProj.lastVerifiedDate, '2026-12-01');
    assert.equal(verifiedProj.sources.length, 2);
});

test('public profile covers independent caseStudy without backing project', () => {
    const cvCaseOnly = structuredClone(data);
    cvCaseOnly.skills[0].items[0].evidence = [{ kind: 'independent', ref: cvCaseOnly.caseStudies[0].id }];
    cvCaseOnly.publicProfile.caseRepositoryNames = {};
    const bundle = createPublicProfile(cvCaseOnly);
    const skill = bundle.skillsEvidence.skills.find((s) => s.id === cvCaseOnly.skills[0].items[0].id);
    assert.equal(skill.evidence[0].verificationStatus, 'candidate-described');
});
