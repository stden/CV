const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const path = require('node:path');
const test = require('node:test');

const chapters = require('../academy/data/chapters');
const engine = require('../academy/engine');
const { createAcademyServer } = require('../academy/server');

const ACADEMY_DIR = path.resolve(__dirname, '..', 'academy');

function walkFiles(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
        const full = path.join(dir, entry.name);
        if (entry.isDirectory()) out.push(...walkFiles(full));
        else if (entry.isFile()) out.push(full);
    }
    return out;
}

test('academy curriculum contains 10 complete chapters, 40 quizzes, and 20 interview prompts', () => {
    assert.equal(chapters.length, 10);
    const ids = new Set();
    const qIds = new Set();
    const pIds = new Set();

    chapters.forEach((chapter, index) => {
        assert.equal(chapter.number, index + 1);
        assert.ok(!ids.has(chapter.id));
        ids.add(chapter.id);
        assert.ok(chapter.title && chapter.topic && chapter.summary);
        assert.ok(chapter.sections.length >= 3);
        const totalCode = chapter.sections.reduce((sum, sec) => sum + (sec.codeExamples?.length || 0), 0);
        assert.ok(totalCode >= 1, `${chapter.id} must have at least one code example`);
        for (const section of chapter.sections) {
            assert.ok(section.heading && section.paragraphs.length >= 1);
        }

        assert.equal(chapter.quiz.length, 4, `${chapter.id} must have 4 quiz questions`);
        for (const q of chapter.quiz) {
            assert.ok(!qIds.has(q.id));
            qIds.add(q.id);
            assert.equal(q.options.length, 4);
            assert.ok(Number.isInteger(q.correctIndex) && q.correctIndex >= 0 && q.correctIndex < 4);
            assert.ok(q.explanation.length > 10);
        }

        assert.equal(chapter.interviewPrompts.length, 2, `${chapter.id} must have 2 interview prompts`);
        for (const prompt of chapter.interviewPrompts) {
            assert.ok(!pIds.has(prompt.id));
            pIds.add(prompt.id);
            assert.ok(['technical', 'live-coding', 'system-design', 'security', 'banking'].includes(prompt.type));
            assert.equal(prompt.rubricPoints.length, 4);
            assert.ok(prompt.seniorExpectations.length > 10 && prompt.sampleAnswer.length > 20);
        }
    });

    assert.equal(qIds.size, 40);
    assert.equal(pIds.size, 20);
});

test('academy engine tracks knowledge ratings, Leitner error progression, and state serialization', () => {
    const t0 = Date.UTC(2026, 11, 3, 10, 0, 0);
    const day = 86_400_000;
    let state = engine.createInitialState();

    // Unassessed baseline
    let summary = engine.computeOverallSummary(chapters, state, t0);
    assert.equal(summary.overallRating, 0);
    assert.equal(summary.assessedChapters, 0);
    assert.equal(summary.ratings[0].level, 'Unassessed');

    // Wrong quiz enters Box 1 and is immediately due
    state = engine.recordQuizAnswer(state, {
        chapterId: chapters[0].id,
        questionId: chapters[0].quiz[0].id,
        selectedIndex: 2,
        correctIndex: chapters[0].quiz[0].correctIndex,
        now: t0,
    });
    let due = engine.getDueErrors(state, { now: t0 });
    assert.equal(due.length, 1);
    assert.equal(due[0].box, 1);
    assert.equal(due[0].wrongCount, 1);

    // Correct answer promotes Box 1 -> Box 2 (+1 day scheduled)
    state = engine.recordQuizAnswer(state, {
        chapterId: chapters[0].id,
        questionId: chapters[0].quiz[0].id,
        selectedIndex: chapters[0].quiz[0].correctIndex,
        correctIndex: chapters[0].quiz[0].correctIndex,
        now: t0 + 1000,
    });
    assert.equal(engine.getDueErrors(state, { now: t0 + 1000 }).length, 0);
    assert.equal(engine.getDueErrors(state, { now: t0 + 1000, includeFuture: true })[0].box, 2);

    // Review on day+1 -> Box 3 (+3 days), day+4 -> Box 4 (mastered)
    state = engine.recordQuizAnswer(state, {
        chapterId: chapters[0].id,
        questionId: chapters[0].quiz[0].id,
        selectedIndex: chapters[0].quiz[0].correctIndex,
        correctIndex: chapters[0].quiz[0].correctIndex,
        now: t0 + 1000 + day,
    });
    assert.equal(engine.getDueErrors(state, { now: t0 + 1000 + day, includeFuture: true })[0].box, 3);

    state = engine.recordQuizAnswer(state, {
        chapterId: chapters[0].id,
        questionId: chapters[0].quiz[0].id,
        selectedIndex: chapters[0].quiz[0].correctIndex,
        correctIndex: chapters[0].quiz[0].correctIndex,
        now: t0 + 1000 + 4 * day,
    });
    assert.equal(engine.getDueErrors(state, { now: t0 + 1000 + 10 * day, includeFuture: true }).length, 0);

    // Repeat mistake resets back to Box 1
    state = engine.recordQuizAnswer(state, {
        chapterId: chapters[0].id,
        questionId: chapters[0].quiz[0].id,
        selectedIndex: 3,
        correctIndex: chapters[0].quiz[0].correctIndex,
        now: t0 + 5 * day,
    });
    assert.equal(engine.getDueErrors(state, { now: t0 + 5 * day })[0].wrongCount, 2);

    // Interview attempt scoring (<4 enters error queue, >=4 clears/promotes)
    state = engine.recordInterviewAttempt(state, {
        chapterId: chapters[1].id,
        promptId: chapters[1].interviewPrompts[0].id,
        rubricChecks: 2,
        totalRubricPoints: 4,
        userNotes: 'Partial draft',
        now: t0,
    });
    assert.equal(state.interviewScores[chapters[1].interviewPrompts[0].id].score, 2.5);
    assert.ok(engine.getDueErrors(state, { now: t0 }).some((e) => e.itemId === chapters[1].interviewPrompts[0].id));

    state = engine.recordInterviewAttempt(state, {
        chapterId: chapters[1].id,
        promptId: chapters[1].interviewPrompts[0].id,
        rubricChecks: 4,
        totalRubricPoints: 4,
        userNotes: 'Complete draft',
        now: t0 + 500,
    });
    assert.equal(engine.getDueErrors(state, { now: t0 + 500, includeFuture: true }).find((e) => e.itemId === chapters[1].interviewPrompts[0].id).box, 2);

    // Export / import & error guards
    const json = engine.exportState(state);
    const restored = engine.importState(json);
    assert.deepEqual(restored.errorQueue, state.errorQueue);
    assert.throws(() => engine.importState('{bad'), /INVALID_ACADEMY_STATE_JSON/);
    assert.throws(() => engine.importState('{"version":2}'), /INVALID_ACADEMY_STATE_SCHEMA/);
    assert.throws(() => engine.recordQuizAnswer(state, { chapterId: '' }), /INVALID_QUIZ_ATTEMPT/);
    assert.throws(() => engine.recordInterviewAttempt(state, { chapterId: 'x', promptId: 'y', rubricChecks: NaN }), /INVALID_INTERVIEW_ATTEMPT/);

    summary = engine.computeOverallSummary(chapters, restored, t0 + 5 * day);
    assert.ok(summary.overallRating >= 0 && summary.assessedChapters === 2);
});

test('academy module contains zero personal, CV, employer, or recruiter data and passes confidentiality checks', async (t) => {
    const { GENERIC_RULES, loadTermRules, findingsIn } = await import('../scripts/scan-history.mjs');
    const allRules = [...GENERIC_RULES, ...(loadTermRules() ?? [])];
    const forbidden = /\b(?:denis|stepulenok|stden|kuehne|nagel|taxify|bolt|innowise|darya|shostak|wise|swedbank|tallinn|super\.denis)\b/i;

    const files = walkFiles(ACADEMY_DIR);
    assert.ok(files.some((f) => f.endsWith('index.html')));

    for (const file of files) {
        const content = fs.readFileSync(file, 'utf8');
        const rel = path.relative(ACADEMY_DIR, file);
        assert.equal(forbidden.test(content), false, `Forbidden personal/employer reference in academy/${rel}`);
        const generic = findingsIn(content, allRules);
        assert.deepEqual(generic, [], `Confidentiality rule matched in academy/${rel}: ${JSON.stringify(generic)}`);
    }

    const html = fs.readFileSync(path.join(ACADEMY_DIR, 'index.html'), 'utf8');
    assert.match(html, /src="data\/chapters\.js"/);
    assert.match(html, /src="engine\.js"/);
    assert.match(html, /src="app\.js"/);

    // Lightweight server smoke test
    const server = createAcademyServer();
    await new Promise((resolve) => server.listen(0, 'localhost', resolve));
    t.after(() => server.close());
    const { port } = server.address();

    const ok = await new Promise((resolve, reject) => {
        http.get(`http://localhost:${port}/`, (res) => {
            res.resume();
            resolve(res.statusCode);
        }).on('error', reject);
    });
    assert.equal(ok, 200);

    const missing = await new Promise((resolve, reject) => {
        http.get(`http://localhost:${port}/does-not-exist`, (res) => {
            res.resume();
            resolve(res.statusCode);
        }).on('error', reject);
    });
    assert.equal(missing, 404);
});
