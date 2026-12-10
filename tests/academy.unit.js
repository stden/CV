const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const Module = require('node:module');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { Writable } = require('node:stream');
const test = require('node:test');
const vm = require('node:vm');

const chapters = require('../academy/data/chapters');
const engine = require('../academy/engine');
const { createAcademyServer, startAcademyCli } = require('../academy/server');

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

function httpGet(url) {
    return new Promise((resolve, reject) => {
        http.get(url, (res) => {
            const chunks = [];
            res.on('data', (c) => chunks.push(c));
            res.on('end', () => resolve({
                status: res.statusCode,
                headers: res.headers,
                body: Buffer.concat(chunks).toString('utf8'),
            }));
        }).on('error', reject);
    });
}

function httpRawRequest(host, port, requestPath) {
    return new Promise((resolve, reject) => {
        const sock = net.connect(port, host, () => {
            sock.end(`GET ${requestPath} HTTP/1.1\r\nHost: ${host}\r\nConnection: close\r\n\r\n`);
        });
        const chunks = [];
        sock.on('data', (c) => chunks.push(c));
        sock.on('end', () => {
            const raw = Buffer.concat(chunks).toString('utf8');
            const status = Number(raw.split('\r\n')[0].split(' ')[1]);
            resolve({ status, raw });
        });
        sock.on('error', reject);
    });
}

function createFakeAcademyEnv({ initialStorage, throwOnSet = false, chaptersOverride } = {}) {
    const ids = new Map();
    const docListeners = new Map();
    const winListeners = new Map();
    let selectorQueries = new Map();

    const makeEl = (tagName = 'div', id = '') => {
        const classes = new Set();
        const listeners = new Map();
        const el = {
            tagName: tagName.toUpperCase(),
            id,
            dataset: {},
            style: {},
            children: [],
            options: [],
            files: [],
            value: '',
            checked: false,
            textContent: '',
            innerHTML: '',
            classList: {
                toggle(name, force) {
                    const shouldAdd = force === undefined ? !classes.has(name) : Boolean(force);
                    if (shouldAdd) classes.add(name);
                    else classes.delete(name);
                },
                contains(name) {
                    return classes.has(name);
                },
            },
            appendChild(child) {
                el.children.push(child);
                if (child.tagName === 'OPTION') {
                    el.options.push(child);
                }
                return child;
            },
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, []);
                listeners.get(type).push(fn);
            },
            dispatchEvent(type, event = {}) {
                for (const fn of listeners.get(type) || []) {
                    return fn({ target: el, ...event });
                }
            },
            click() {
                el.clicked = true;
            },
            closest(selector) {
                if (selector === '.sda-code-wrap' && el._codeWrap) return el._codeWrap;
                for (const s of selector.split(',').map((x) => x.trim())) {
                    if (el._matches && el._matches.includes(s)) return el;
                }
                return null;
            },
            querySelector(selector) {
                if (selector === 'pre' && el._pre !== undefined) return el._pre;
                return null;
            },
        };
        if (id) ids.set(id, el);
        return el;
    };

    const hdrRating = makeEl('strong', 'hdr-rating');
    const hdrDue = makeEl('strong', 'hdr-due');
    const errBadge = makeEl('span', 'tab-err-badge');
    const overviewCards = makeEl('div', 'overview-cards');
    const overviewFocus = makeEl('div', 'overview-focus');
    const ratingsTable = makeEl('div', 'ratings-table');
    const chapterList = makeEl('ol', 'chapter-list');
    const chapterContent = makeEl('article', 'chapter-content');
    const errorsContainer = makeEl('div', 'errors-container');
    const interviewContainer = makeEl('div', 'interview-container');
    const rubricReveal = makeEl('div', 'rubric-reveal');
    const interviewNotes = makeEl('textarea', 'interview-notes');
    const interviewTimer = makeEl('strong', 'interview-timer');

    const chkIncludeFuture = makeEl('input', 'chk-include-future');
    const interviewFilter = makeEl('select', 'interview-filter');
    const optWeak = makeEl('option');
    optWeak.value = 'weakest';
    const optAll = makeEl('option');
    optAll.value = 'all';
    interviewFilter.appendChild(optWeak);
    interviewFilter.appendChild(optAll);
    interviewFilter.value = 'weakest';

    const inputImport = makeEl('input', 'input-import');

    const tabOverview = makeEl('button');
    tabOverview.dataset.tab = 'overview';
    const tabTextbook = makeEl('button');
    tabTextbook.dataset.tab = 'textbook';
    const panelOverview = makeEl('section', 'panel-overview');
    const panelTextbook = makeEl('section', 'panel-textbook');

    const storageMap = new Map();
    if (initialStorage !== undefined) {
        storageMap.set('sda_academy_state_v1', initialStorage);
    }

    const copiedTexts = [];
    const urlsCreated = [];
    const urlsRevoked = [];
    const anchorsCreated = [];
    let intervalCb = null;
    let clearedHandle = null;

    const document = {
        getElementById(id) {
            return ids.get(id) || null;
        },
        querySelectorAll(selector) {
            if (selector === '.sda-tab') return [tabOverview, tabTextbook];
            if (selector === '.sda-panel') return [panelOverview, panelTextbook];
            return selectorQueries.get(selector) || [];
        },
        createElement(tag) {
            const created = makeEl(tag);
            if (tag === 'a') anchorsCreated.push(created);
            return created;
        },
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
        },
    };

    const windowObj = {
        SDA_CHAPTERS: chaptersOverride !== undefined ? chaptersOverride : chapters,
        SDA_ENGINE: engine,
        localStorage: {
            getItem(k) {
                return storageMap.has(k) ? storageMap.get(k) : null;
            },
            setItem(k, v) {
                if (throwOnSet) throw new Error('QuotaExceededError');
                storageMap.set(k, String(v));
            },
        },
        setInterval(fn) {
            intervalCb = fn;
            return 42;
        },
        addEventListener(type, fn) {
            if (!winListeners.has(type)) winListeners.set(type, []);
            winListeners.get(type).push(fn);
        },
    };

    const sandbox = {
        window: windowObj,
        document,
        navigator: {
            clipboard: {
                writeText(txt) {
                    copiedTexts.push(txt);
                    return Promise.resolve();
                },
            },
        },
        Blob: function FakeBlob(parts, opts) {
            this.parts = parts;
            this.type = opts?.type;
        },
        URL: {
            createObjectURL(blob) {
                const url = `blob:mock/${urlsCreated.length}`;
                urlsCreated.push({ url, blob });
                return url;
            },
            revokeObjectURL(url) {
                urlsRevoked.push(url);
            },
        },
        clearInterval(handle) {
            clearedHandle = handle;
        },
        setTimeout,
        console,
        Map,
        Date,
        Number,
        String,
        Math,
    };

    return {
        sandbox,
        makeEl,
        ids,
        storageMap,
        copiedTexts,
        urlsCreated,
        urlsRevoked,
        anchorsCreated,
        setSelectorResult(sel, arr) {
            selectorQueries.set(sel, arr);
        },
        triggerClick(target) {
            for (const fn of docListeners.get('click') || []) {
                fn({ target });
            }
        },
        fireTimer() {
            if (intervalCb) intervalCb();
        },
        fireBeforeUnload() {
            for (const fn of winListeners.get('beforeunload') || []) {
                fn();
            }
        },
        getClearedHandle() {
            return clearedHandle;
        },
        elements: {
            hdrRating,
            hdrDue,
            errBadge,
            overviewCards,
            overviewFocus,
            ratingsTable,
            chapterList,
            chapterContent,
            errorsContainer,
            interviewContainer,
            rubricReveal,
            interviewNotes,
            interviewTimer,
            chkIncludeFuture,
            interviewFilter,
            inputImport,
        },
    };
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

test('academy data and engine execute cleanly in browser UMD globals and cover all rating/edge branches', () => {
    // Browser UMD branch with globalThis defined and shadowed
    const browserSandbox = {};
    browserSandbox.globalThis = browserSandbox;
    const chaptersPath = path.resolve(ACADEMY_DIR, 'data', 'chapters.js');
    const enginePath = path.resolve(ACADEMY_DIR, 'engine.js');
    vm.runInNewContext(fs.readFileSync(chaptersPath, 'utf8'), browserSandbox, { filename: chaptersPath });
    vm.runInNewContext(fs.readFileSync(enginePath, 'utf8'), browserSandbox, { filename: enginePath });
    assert.equal(browserSandbox.SDA_CHAPTERS.length, 10);
    assert.equal(typeof browserSandbox.SDA_ENGINE.recordQuizAnswer, 'function');

    const thisCtx = vm.createContext({});
    Object.defineProperty(thisCtx, 'globalThis', { value: undefined, writable: true, configurable: true });
    vm.runInContext(fs.readFileSync(chaptersPath, 'utf8'), thisCtx, { filename: chaptersPath });
    vm.runInContext(fs.readFileSync(enginePath, 'utf8'), thisCtx, { filename: enginePath });
    assert.equal(thisCtx.SDA_CHAPTERS.length, 10);
    assert.equal(typeof thisCtx.SDA_ENGINE.createInitialState, 'function');

    // Box edge fallbacks (box: 0 -> nextBox 2, box: -5 -> nextBox -4, empty state {}, minimal chapter)
    const boxEdgeState = engine.recordQuizAnswer({
        version: 1,
        quizAttempts: {},
        interviewScores: {},
        errorQueue: {
            [`quiz:${chapters[0].quiz[0].id}`]: { key: `quiz:${chapters[0].quiz[0].id}`, kind: 'quiz', chapterId: chapters[0].id, itemId: chapters[0].quiz[0].id, box: 0, streak: 0 },
        },
        history: [],
    }, {
        chapterId: chapters[0].id,
        questionId: chapters[0].quiz[0].id,
        selectedIndex: chapters[0].quiz[0].correctIndex,
        correctIndex: chapters[0].quiz[0].correctIndex,
        now: 1000,
    });
    assert.equal(boxEdgeState.errorQueue[`quiz:${chapters[0].quiz[0].id}`].box, 2);

    const outOfRangeBoxState = engine.recordQuizAnswer({
        version: 1,
        quizAttempts: {},
        interviewScores: {},
        errorQueue: {
            [`quiz:${chapters[0].quiz[0].id}`]: { key: `quiz:${chapters[0].quiz[0].id}`, kind: 'quiz', chapterId: chapters[0].id, itemId: chapters[0].quiz[0].id, box: -5, streak: 0 },
        },
        history: [],
    }, {
        chapterId: chapters[0].id,
        questionId: chapters[0].quiz[0].id,
        selectedIndex: chapters[0].quiz[0].correctIndex,
        correctIndex: chapters[0].quiz[0].correctIndex,
        now: 1000,
    });
    assert.equal(outOfRangeBoxState.errorQueue[`quiz:${chapters[0].quiz[0].id}`].box, -4);

    assert.equal(engine.computeTopicRatings([{ id: 'min', number: 1, topic: 'T', title: 'T' }], {})[0].level, 'Unassessed');
    assert.equal(engine.computeOverallSummary([{ id: 'min', number: 1, topic: 'T', title: 'T' }], {}).overallRating, 0);
    assert.deepEqual(engine.getDueErrors({}), []);

    const t0 = Date.UTC(2026, 11, 3, 10, 0, 0);
    let state = engine.createInitialState();

    // Passing quiz never previously missed: advanceErrorQueue returns early on (!current)
    state = engine.recordQuizAnswer(null, {
        chapterId: chapters[0].id,
        questionId: chapters[0].quiz[0].id,
        selectedIndex: chapters[0].quiz[0].correctIndex,
        correctIndex: chapters[0].quiz[0].correctIndex,
        now: '2026-12-03T10:00:00Z',
    });
    assert.deepEqual(state.errorQueue, {});

    // Combined quiz + interview assessment reaching Senior Ready (>= 85) and history > 200 pruning
    for (let i = 0; i < 4; i++) {
        state = engine.recordQuizAnswer(state, {
            chapterId: chapters[0].id,
            questionId: chapters[0].quiz[i].id,
            selectedIndex: chapters[0].quiz[i].correctIndex,
            correctIndex: chapters[0].quiz[i].correctIndex,
            now: 'not-a-valid-date',
        });
    }
    for (let i = 0; i < 2; i++) {
        state = engine.recordInterviewAttempt(state, {
            chapterId: chapters[0].id,
            promptId: chapters[0].interviewPrompts[i].id,
            rubricChecks: 99,
            now: t0,
        });
    }
    // Interview-only chapter achieving Competent (65..84) vs Developing (<65)
    state = engine.recordInterviewAttempt(state, {
        chapterId: chapters[2].id,
        promptId: chapters[2].interviewPrompts[0].id,
        rubricChecks: 3,
        totalRubricPoints: 4,
        now: t0,
    });
    state = engine.recordInterviewAttempt(state, {
        chapterId: chapters[2].id,
        promptId: chapters[2].interviewPrompts[1].id,
        rubricChecks: 3,
        totalRubricPoints: 4,
        now: t0,
    });
    state = engine.recordInterviewAttempt(state, {
        chapterId: chapters[3].id,
        promptId: chapters[3].interviewPrompts[0].id,
        rubricChecks: -2,
        userNotes: '',
    });

    // Overflow history (> 200) for both quiz and interview
    state.history = Array.from({ length: 205 }, (_, i) => ({ type: 'quiz', at: i }));
    state = engine.recordQuizAnswer(state, {
        chapterId: chapters[4].id,
        questionId: chapters[4].quiz[0].id,
        selectedIndex: 0,
        correctIndex: 1,
        now: t0,
    });
    assert.equal(state.history.length, 200);
    state.history.push({ type: 'extra', at: 999 });
    state = engine.recordInterviewAttempt(state, {
        chapterId: chapters[4].id,
        promptId: chapters[4].interviewPrompts[0].id,
        rubricChecks: 4,
        now: t0,
    });
    assert.equal(state.history.length, 200);

    const ratings = engine.computeTopicRatings(chapters, state);
    assert.equal(ratings[0].level, 'Senior Ready');
    assert.equal(ratings[2].level, 'Competent');
    assert.equal(ratings[3].level, 'Developing');
    assert.equal(ratings[9].level, 'Unassessed');
    assert.equal(engine.computeTopicRatings(chapters, null).length, 10);
    assert.equal(engine.computeOverallSummary(chapters, null).overallRating, 0);
    assert.deepEqual(engine.getDueErrors(null), []);
    assert.equal(engine.exportState(null).includes('"version": 1'), true);

    assert.throws(() => engine.importState('[]'), /INVALID_ACADEMY_STATE_SCHEMA/);
    const noHistory = engine.importState(JSON.stringify({ version: 1, quizAttempts: {}, interviewScores: {}, errorQueue: {} }));
    assert.deepEqual(noHistory.history, []);
});

test('academy server handles 400, 403, 404 directory/missing, unknown MIME type, and CLI startup', async (t) => {
    const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'academy-srv-'));
    t.after(() => fs.rmSync(tmpRoot, { recursive: true, force: true }));
    fs.mkdirSync(path.join(tmpRoot, 'sub'), { recursive: true });
    fs.writeFileSync(path.join(tmpRoot, 'index.html'), '<h1>Academy</h1>');
    fs.writeFileSync(path.join(tmpRoot, 'raw.bin'), 'binary-data');

    const srv = createAcademyServer({ rootDir: tmpRoot });
    await new Promise((resolve) => srv.listen(0, 'localhost', resolve));
    t.after(() => srv.close());
    const { port } = srv.address();

    const badReq = await httpGet(`http://localhost:${port}/%E0%A4%A`);
    assert.equal(badReq.status, 400);

    const forbiddenReq = await httpRawRequest('localhost', port, '/%2e%2e/package.json');
    assert.equal(forbiddenReq.status, 403);

    const dirReq = await httpGet(`http://localhost:${port}/sub`);
    assert.equal(dirReq.status, 404);

    const binReq = await httpGet(`http://localhost:${port}/raw.bin`);
    assert.equal(binReq.status, 200);
    assert.equal(binReq.headers['content-type'], 'application/octet-stream');

    const logs = [];
    const cliSrv1 = startAcademyCli({
        argv: ['node', 'server.js', '--port', '0'],
        logger: { log: (m) => logs.push(m) },
        createServer: () => createAcademyServer({ rootDir: tmpRoot }),
    });
    await new Promise((resolve) => cliSrv1.once('listening', resolve));
    t.after(() => cliSrv1.close());

    const cliSrv2 = startAcademyCli({
        argv: ['node', 'server.js'],
        env: { PORT: '0' },
        logger: { log: (m) => logs.push(m) },
        createServer: () => createAcademyServer({ rootDir: tmpRoot }),
    });
    await new Promise((resolve) => cliSrv2.once('listening', resolve));
    t.after(() => cliSrv2.close());

    // Exercise default req.url fallback ('') and default PORT 4180 without binding 4180
    let fakeStatus = 0;
    const chunks = [];
    await new Promise((resolve, reject) => {
        const fakeRes = new Writable({
            write(chunk, _enc, cb) {
                chunks.push(chunk);
                cb();
            },
        });
        fakeRes.writeHead = (code) => {
            fakeStatus = code;
            return fakeRes;
        };
        fakeRes.on('finish', resolve);
        fakeRes.on('error', reject);
        srv.emit('request', { url: '' }, fakeRes);
    });
    assert.equal(fakeStatus, 200);
    assert.equal(Buffer.concat(chunks).toString('utf8'), '<h1>Academy</h1>');

    let defaultCliPort = null;
    startAcademyCli({
        argv: ['node', 'server.js'],
        env: {},
        logger: { log: (m) => logs.push(m) },
        createServer: () => ({
            listen(p, _h, cb) { defaultCliPort = p; cb(); },
            address: () => ({ port: defaultCliPort }),
        }),
    });
    assert.equal(defaultCliPort, 4180);
    assert.equal(logs.length, 3);

    // Execute require.main === module entrypoint cleanly with --port 0
    const origArgv = process.argv;
    const origCreateServer = http.createServer;
    let mainSrv = null;
    const srvPath = require.resolve('../academy/server.js');
    const cached = require.cache[srvPath];
    try {
        process.argv = ['node', 'server.js', '--port', '0'];
        t.mock.method(console, 'log', () => {});
        http.createServer = (...args) => {
            mainSrv = origCreateServer.apply(http, args);
            return mainSrv;
        };
        delete require.cache[srvPath];
        Module._load(srvPath, null, true);
        if (mainSrv && !mainSrv.listening) {
            await new Promise((resolve) => mainSrv.once('listening', resolve));
        }
        assert.ok(mainSrv && mainSrv.address().port > 0);
    } finally {
        if (mainSrv) {
            await new Promise((resolve) => mainSrv.close(resolve));
        }
        http.createServer = origCreateServer;
        process.argv = origArgv;
        if (cached) require.cache[srvPath] = cached;
        else delete require.cache[srvPath];
    }
});

test('academy app UI controller handles tabs, textbook, quizzes, Leitner errors, mock interviews, timer, import/export, and reset', async () => {
    const appPath = path.resolve(ACADEMY_DIR, 'app.js');
    const code = fs.readFileSync(appPath, 'utf8');

    // Construct seed state exercising all renderError branches and level classes
    const seedState = {
        version: 1,
        quizAttempts: {
            [chapters[0].quiz[0].id]: { chapterId: chapters[0].id, questionId: chapters[0].quiz[0].id, selectedIndex: chapters[0].quiz[0].correctIndex, correctIndex: chapters[0].quiz[0].correctIndex, correct: true },
            [chapters[0].quiz[1].id]: { chapterId: chapters[0].id, questionId: chapters[0].quiz[1].id, selectedIndex: chapters[0].quiz[1].correctIndex, correctIndex: chapters[0].quiz[1].correctIndex, correct: true },
            [chapters[0].quiz[2].id]: { chapterId: chapters[0].id, questionId: chapters[0].quiz[2].id, selectedIndex: chapters[0].quiz[2].correctIndex, correctIndex: chapters[0].quiz[2].correctIndex, correct: true },
            [chapters[0].quiz[3].id]: { chapterId: chapters[0].id, questionId: chapters[0].quiz[3].id, selectedIndex: chapters[0].quiz[3].correctIndex, correctIndex: chapters[0].quiz[3].correctIndex, correct: true },
            [chapters[1].quiz[1].id]: { chapterId: chapters[1].id, questionId: chapters[1].quiz[1].id, selectedIndex: (chapters[1].quiz[1].correctIndex + 1) % 4, correctIndex: chapters[1].quiz[1].correctIndex, correct: false },
        },
        interviewScores: {
            [chapters[0].interviewPrompts[0].id]: { chapterId: chapters[0].id, promptId: chapters[0].interviewPrompts[0].id, score: 5, rubricChecks: 4, totalRubricPoints: 4, userNotes: 'Existing note' },
            [chapters[0].interviewPrompts[1].id]: { chapterId: chapters[0].id, promptId: chapters[0].interviewPrompts[1].id, score: 5, rubricChecks: 4, totalRubricPoints: 4, userNotes: 'Second note' },
            [chapters[2].interviewPrompts[0].id]: { chapterId: chapters[2].id, promptId: chapters[2].interviewPrompts[0].id, score: 4, rubricChecks: 3, totalRubricPoints: 4, userNotes: '' },
            [chapters[2].interviewPrompts[1].id]: { chapterId: chapters[2].id, promptId: chapters[2].interviewPrompts[1].id, score: 3.5, rubricChecks: 3, totalRubricPoints: 4, userNotes: '' },
            [chapters[3].interviewPrompts[0].id]: { chapterId: chapters[3].id, promptId: chapters[3].interviewPrompts[0].id, score: 1.3, rubricChecks: 1, totalRubricPoints: 4, userNotes: '' },
        },
        errorQueue: {
            'quiz:due': { key: 'quiz:due', kind: 'quiz', chapterId: chapters[1].id, itemId: chapters[1].quiz[1].id, box: 1, wrongCount: 1, nextReviewAt: Date.now() - 1000 },
            'int:future': { key: 'int:future', kind: 'interview', chapterId: chapters[3].id, itemId: chapters[3].interviewPrompts[0].id, box: 2, wrongCount: 1, nextReviewAt: Date.now() + 86_400_000 },
            'orphan:ch': { key: 'orphan:ch', kind: 'quiz', chapterId: 'missing-ch', itemId: 'missing', box: 1, wrongCount: 1, nextReviewAt: Date.now() - 1000 },
            'orphan:quiz': { key: 'orphan:quiz', kind: 'quiz', chapterId: chapters[0].id, itemId: 'missing-q', box: 1, wrongCount: 1, nextReviewAt: Date.now() - 1000 },
            'orphan:int': { key: 'orphan:int', kind: 'interview', chapterId: chapters[0].id, itemId: 'missing-p', box: 1, wrongCount: 1, nextReviewAt: Date.now() - 1000 },
        },
        history: [],
    };

    const env = createFakeAcademyEnv({ initialStorage: JSON.stringify(seedState), throwOnSet: true });
    vm.runInNewContext(code, env.sandbox, { filename: appPath });

    assert.match(env.elements.overviewFocus.innerHTML, /btn-jump-errors/);
    assert.ok(env.elements.interviewFilter.options.length > 2);

    // Trigger error filter checkbox to include future scheduled interview prompt
    env.elements.chkIncludeFuture.checked = true;
    env.elements.chkIncludeFuture.dispatchEvent('change');
    assert.match(env.elements.errorsContainer.innerHTML, /open-interview-btn/);

    // Switch tabs, jump errors, open chapter, answer quiz
    const tabBtn = env.makeEl('button');
    tabBtn._matches = ['.sda-tab'];
    tabBtn.dataset.tab = 'textbook';
    env.triggerClick(tabBtn);

    const jumpBtn = env.makeEl('button', 'btn-jump-errors');
    env.triggerClick(jumpBtn);

    const openChBtn = env.makeEl('button');
    openChBtn._matches = ['.open-chapter-btn'];
    openChBtn.dataset.chapter = chapters[1].id;
    env.triggerClick(openChBtn);

    const quizBtn = env.makeEl('button');
    quizBtn._matches = ['.quiz-opt-btn'];
    quizBtn.dataset.chapter = chapters[1].id;
    quizBtn.dataset.qid = chapters[1].quiz[0].id;
    quizBtn.dataset.oi = String((chapters[1].quiz[0].correctIndex + 1) % 4);
    quizBtn.dataset.correct = String(chapters[1].quiz[0].correctIndex);
    env.triggerClick(quizBtn);

    // Copy code button (with and without <pre>)
    const copyWithPre = env.makeEl('button');
    copyWithPre._matches = ['.copy-code-btn'];
    copyWithPre._codeWrap = { querySelector: () => ({ textContent: 'class Foo {}' }) };
    env.triggerClick(copyWithPre);
    const copyNoPre = env.makeEl('button');
    copyNoPre._matches = ['.copy-code-btn'];
    copyNoPre._codeWrap = { querySelector: () => null };
    env.triggerClick(copyNoPre);
    const copyEmptyPre = env.makeEl('button');
    copyEmptyPre._matches = ['.copy-code-btn'];
    copyEmptyPre._codeWrap = { querySelector: () => ({ textContent: '' }) };
    env.triggerClick(copyEmptyPre);
    assert.deepEqual(env.copiedTexts, ['class Foo {}', '']);

    // Timer does nothing when not on interview tab
    env.fireTimer();

    // Open interview from error queue, tick timer with/without timer element, reveal rubric, save, next
    const openIntBtn = env.makeEl('button');
    openIntBtn._matches = ['.open-interview-btn'];
    openIntBtn.dataset.pid = chapters[1].interviewPrompts[0].id;
    env.triggerClick(openIntBtn);

    env.fireTimer();
    assert.equal(env.elements.interviewTimer.textContent, '0m 1s');
    env.ids.delete('interview-timer');
    env.fireTimer();

    env.triggerClick(env.makeEl('button', 'btn-reveal-rubric'));
    assert.equal(env.elements.rubricReveal.style.display, 'block');

    env.setSelectorResult('.rubric-chk:checked', [{}, {}, {}, {}]);
    env.elements.interviewNotes.value = 'Structured senior response';
    const saveIntBtn = env.makeEl('button', 'btn-save-interview');
    saveIntBtn.dataset.chapter = chapters[1].id;
    saveIntBtn.dataset.pid = chapters[1].interviewPrompts[0].id;
    env.triggerClick(saveIntBtn);
    env.ids.delete('interview-notes');
    env.triggerClick(saveIntBtn);

    env.triggerClick(env.makeEl('button', 'btn-next-interview'));

    // Interview filter change: chapter filter, 'all', and empty match
    env.elements.interviewFilter.value = chapters[2].id;
    env.elements.interviewFilter.dispatchEvent('change');
    env.elements.interviewFilter.value = 'all';
    env.elements.interviewFilter.dispatchEvent('change');
    env.elements.interviewFilter.value = 'nonexistent-chapter';
    env.elements.interviewFilter.dispatchEvent('change');
    env.elements.interviewFilter.value = 'weakest';
    env.elements.interviewFilter.dispatchEvent('change');

    // Export & reset & unrelated click
    env.triggerClick(env.makeEl('button', 'btn-export'));
    assert.equal(env.urlsCreated.length, 1);
    assert.equal(env.urlsRevoked.length, 1);
    assert.equal(env.anchorsCreated[0].clicked, true);

    env.triggerClick(env.makeEl('button', 'btn-reset'));
    env.triggerClick(env.makeEl('div', 'unrelated'));

    // Import listener: no file, malformed JSON, valid JSON
    env.elements.inputImport.files = [];
    await env.elements.inputImport.dispatchEvent('change');
    env.elements.inputImport.files = [{ text: async () => '{corrupt' }];
    await env.elements.inputImport.dispatchEvent('change');
    env.elements.inputImport.files = [{ text: async () => engine.exportState(seedState) }];
    await env.elements.inputImport.dispatchEvent('change');

    env.fireBeforeUnload();
    assert.equal(env.getClearedHandle(), 42);

    // Boot with corrupt localStorage + empty chapters fallback
    const badEnv = createFakeAcademyEnv({ initialStorage: '{bad-json', chaptersOverride: [] });
    vm.runInNewContext(code, badEnv.sandbox, { filename: appPath });
    assert.match(badEnv.elements.errorsContainer.innerHTML, /No unresolved errors/);

    // Boot with null localStorage + undefined SDA_CHAPTERS
    const nullEnv = createFakeAcademyEnv({ initialStorage: undefined, chaptersOverride: null });
    delete nullEnv.sandbox.window.SDA_CHAPTERS;
    vm.runInNewContext(code, nullEnv.sandbox, { filename: appPath });
    assert.match(nullEnv.elements.overviewCards.innerHTML, /0 \/ 0/);

    // Boot with minimal chapter (no keyTakeaways, no explanation, null topic for escapeHtml, missing ratings for ?? 99)
    const minChapters = [{
        id: 'ch-min',
        number: 1,
        topic: null,
        title: 'Min',
        estimatedMinutes: 5,
        summary: 'Summary',
        sections: [{
            heading: 'H1',
            paragraphs: ['P1'],
            codeExamples: [{ title: 'Ex', language: 'js', code: 'let x = 1;' }],
        }],
        quiz: [{ id: 'q1', question: 'Q?', options: ['A', 'B', 'C', 'D'], correctIndex: 0, explanation: 'Exp' }],
        interviewPrompts: [{ id: 'p1', type: 'technical', question: 'P?', seniorExpectations: 'Exp', sampleAnswer: 'Ans', rubricPoints: ['R1'] }],
    }, {
        id: 'ch-min-2',
        number: 2,
        topic: 'T2',
        title: 'Min2',
        estimatedMinutes: 5,
        summary: 'Summary 2',
        sections: [],
        quiz: [],
        interviewPrompts: [{ id: 'p2', type: 'technical', question: 'P2?', seniorExpectations: 'Exp2', sampleAnswer: 'Ans2', rubricPoints: ['R2'] }],
    }];
    const minEnv = createFakeAcademyEnv({ initialStorage: undefined, chaptersOverride: minChapters });
    minEnv.sandbox.window.SDA_ENGINE = {
        ...engine,
        computeOverallSummary(chs, st, now) {
            const res = engine.computeOverallSummary(chs, st, now);
            return { ...res, ratings: [] };
        },
    };
    vm.runInNewContext(code, minEnv.sandbox, { filename: appPath });
    assert.match(minEnv.elements.chapterContent.innerHTML, /Min/);
});
