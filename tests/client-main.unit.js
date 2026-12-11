const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const MAIN_JS_PATH = path.resolve(__dirname, '..', 'assets', 'js', 'main.js');
const MAIN_JS_CODE = fs.readFileSync(MAIN_JS_PATH, 'utf8');

function createMainDomEnv({
    initialTheme = 'light',
    throwStorage = false,
    isSecureContext = true,
    clipboardImpl = null,
    execCommandResult = true,
    throwExecCommand = false,
    includeOptional = true,
} = {}) {
    const docListeners = new Map();
    const ids = new Map();
    const storage = new Map();

    const makeElement = (attrs = {}, id = '') => {
        const attrMap = new Map(Object.entries(attrs));
        const listeners = new Map();
        let childNodes = [];
        let queryAllFn = () => [];
        let queryOneFn = () => null;
        let closestFn = () => null;

        const el = {
            id,
            dataset: {},
            style: {},
            hidden: false,
            value: '',
            textContent: '',
            focused: false,
            getAttribute(k) {
                return attrMap.has(k) ? attrMap.get(k) : null;
            },
            setAttribute(k, v) {
                attrMap.set(k, String(v));
            },
            hasAttribute(k) {
                return attrMap.has(k);
            },
            addEventListener(type, fn) {
                if (!listeners.has(type)) listeners.set(type, []);
                listeners.get(type).push(fn);
            },
            async dispatch(type, event = {}) {
                for (const fn of listeners.get(type) || []) {
                    await fn({ target: el, preventDefault() {}, ...event });
                }
            },
            focus() {
                el.focused = true;
            },
            select() {
                el.selected = true;
            },
            appendChild(child) {
                childNodes.push(child);
                return child;
            },
            removeChild(child) {
                childNodes = childNodes.filter((c) => c !== child);
            },
            querySelector(sel) {
                return queryOneFn(sel);
            },
            querySelectorAll(sel) {
                return queryAllFn(sel);
            },
            closest(sel) {
                return closestFn(sel);
            },
            _setQueryOne(fn) {
                queryOneFn = fn;
            },
            _setQueryAll(fn) {
                queryAllFn = fn;
            },
            _setClosest(fn) {
                closestFn = fn;
            },
        };
        if (id) ids.set(id, el);
        return el;
    };

    const root = makeElement({}, 'html');
    if (initialTheme === 'dark') {
        root.dataset.theme = 'dark';
    }
    const body = makeElement({}, 'body');

    const themeLabel = includeOptional ? makeElement() : null;
    const themeToggle = includeOptional
        ? makeElement({
            'data-label-dark': 'Tume',
            'data-label-light': 'Hele',
            'data-aria-dark': 'Dark ARIA',
            'data-aria-light': 'Light ARIA',
        }, 'theme-toggle')
        : null;
    if (themeToggle) {
        themeToggle._setQueryOne((sel) => (sel === '.theme-label' ? themeLabel : null));
    }

    const navToggle = includeOptional ? makeElement({}, 'nav-toggle') : null;
    const mobileDrawer = includeOptional ? makeElement({}, 'mobile-drawer') : null;
    if (mobileDrawer) mobileDrawer.hidden = true;

    const statusEl = makeElement({}, 'copy-status');
    const copyWithStatus = makeElement({
        'data-copy-email': 'test@example.com',
        'data-status-target': 'copy-status',
    });
    const copyNoStatus = makeElement({
        'data-copy-email': 'fallback@example.com',
    });
    const langLinkHash = makeElement({
        'data-lang-link': 'ru',
        href: 'ru/index.html',
    });
    const langLinkNoHash = makeElement({
        'data-lang-link': 'ee',
        href: '../ee/index.html#skills',
    });
    const langLinkEmpty = makeElement({});

    const tab1 = makeElement({ 'data-arch-tab': 'one' });
    const tab2 = makeElement({ 'data-arch-tab': 'two' });
    const panel1 = makeElement({ 'data-arch-panel': 'one' });
    const panel2 = makeElement({ 'data-arch-panel': 'two' });
    panel2.hidden = true;

    const inspFields = {
        title: makeElement(),
        responsibility: makeElement(),
        concepts: makeElement(),
        tradeoffs: makeElement(),
    };
    const inspector = makeElement();
    inspector._setQueryOne((sel) => {
        const m = sel.match(/data-field="([^"]+)"/);
        return m ? inspFields[m[1]] || null : null;
    });

    const node1 = makeElement({
        'data-node-id': 'n1',
        'data-node-json': JSON.stringify({ title: 'Node 1', responsibility: 'Resp 1', concepts: ['C1', 'C2'], tradeoffs: 'T1' }),
    });
    const nodeNoConcepts = makeElement({
        'data-node-id': 'n2',
        'data-node-json': JSON.stringify({ title: 'Node 2', responsibility: 'Resp 2', tradeoffs: 'T2' }),
    });
    const nodeBadJson = makeElement({
        'data-node-id': 'bad',
        'data-node-json': '{not-json',
    });

    panel1._setQueryOne((sel) => (sel === '[data-inspector-detail]' ? inspector : null));
    panel1._setQueryAll((sel) => (sel === '[data-node-id]' ? [node1, nodeNoConcepts, nodeBadJson] : []));
    panel2._setQueryOne(() => null);
    panel2._setQueryAll(() => [node1]);

    const btnAll = makeElement({ 'data-skill-filter': 'all' });
    const btnCore = makeElement({ 'data-skill-filter': 'core' });
    const itemCore = makeElement({ 'data-tier': 'core' });
    const itemFam = makeElement({ 'data-tier': 'familiar' });
    const cardWithVisible = makeElement();
    cardWithVisible._setQueryAll(() => (itemCore.hidden ? [] : [itemCore]));
    const cardEmpty = makeElement();
    cardEmpty._setQueryAll(() => (itemFam.hidden ? [] : [itemFam]));

    const document = {
        documentElement: root,
        body,
        getElementById(id) {
            return ids.get(id) || null;
        },
        querySelectorAll(sel) {
            if (sel === '[data-lang-link]') return includeOptional ? [langLinkHash, langLinkNoHash, langLinkEmpty] : [];
            if (sel === '[data-copy-email]') return includeOptional ? [copyWithStatus, copyNoStatus] : [];
            if (sel === '.arch-tab') return [tab1, tab2];
            if (sel === '.arch-panel') return [panel1, panel2];
            if (sel === '[data-skill-filter]') return [btnAll, btnCore];
            if (sel === '.skill-items li[data-tier]') return [itemCore, itemFam];
            if (sel === '.skill-card') return [cardWithVisible, cardEmpty];
            return [];
        },
        createElement() {
            return makeElement();
        },
        addEventListener(type, fn) {
            if (!docListeners.has(type)) docListeners.set(type, []);
            docListeners.get(type).push(fn);
        },
        execCommand() {
            if (throwExecCommand) throw new Error('execCommand blocked');
            return execCommandResult;
        },
    };

    const windowObj = { isSecureContext, location: { hash: '#experience' } };
    const localStorageObj = {
        setItem(k, v) {
            if (throwStorage) throw new Error('storage disabled');
            storage.set(k, v);
        },
    };

    const sandbox = {
        document,
        window: windowObj,
        navigator: clipboardImpl ? { clipboard: clipboardImpl } : {},
        localStorage: localStorageObj,
    };

    return {
        sandbox,
        storage,
        root,
        themeLabel,
        themeToggle,
        navToggle,
        mobileDrawer,
        statusEl,
        copyWithStatus,
        copyNoStatus,
        langLinkHash,
        langLinkNoHash,
        langLinkEmpty,
        tab1,
        tab2,
        panel1,
        panel2,
        inspFields,
        node1,
        nodeNoConcepts,
        nodeBadJson,
        btnAll,
        btnCore,
        itemCore,
        itemFam,
        cardWithVisible,
        cardEmpty,
        makeElement,
        triggerDocKeydown(key) {
            for (const fn of docListeners.get('keydown') || []) {
                fn({ key });
            }
        },
    };
}

test('assets/js/main.js toggles theme, mobile drawer, copy email, architecture inspector, and skill filters', async () => {
    // 1. Full interactive run with secure clipboard succeeding
    const env1 = createMainDomEnv({
        initialTheme: 'light',
        isSecureContext: true,
        clipboardImpl: { writeText: async () => {} },
    });
    vm.runInNewContext(MAIN_JS_CODE, env1.sandbox, { filename: MAIN_JS_PATH });

    assert.equal(env1.root.dataset.theme, 'light');
    await env1.themeToggle.dispatch('click');
    assert.equal(env1.root.dataset.theme, 'dark');
    assert.equal(env1.themeLabel.textContent, 'Hele');
    await env1.themeToggle.dispatch('click');
    assert.equal(env1.root.dataset.theme, 'light');
    assert.equal(env1.storage.get('cv-theme'), 'light');

    // Language switcher preserves hash without duplicating and saves cv-lang
    await env1.langLinkHash.dispatch('click');
    assert.equal(env1.storage.get('cv-lang'), 'ru');
    assert.equal(env1.langLinkHash.getAttribute('href'), 'ru/index.html#experience');
    await env1.langLinkNoHash.dispatch('click');
    assert.equal(env1.langLinkNoHash.getAttribute('href'), '../ee/index.html#skills');
    await env1.langLinkEmpty.dispatch('click');

    // Mobile drawer: open, click non-link, click link, re-open & Escape, non-Escape key
    await env1.navToggle.dispatch('click');
    assert.equal(env1.mobileDrawer.hidden, false);
    const nonLinkTarget = env1.makeElement();
    await env1.mobileDrawer.dispatch('click', { target: nonLinkTarget });
    assert.equal(env1.mobileDrawer.hidden, false);
    const linkTarget = env1.makeElement();
    linkTarget._setClosest((s) => (s === 'a' ? linkTarget : null));
    await env1.mobileDrawer.dispatch('click', { target: linkTarget });
    assert.equal(env1.mobileDrawer.hidden, true);
    await env1.navToggle.dispatch('click');
    env1.triggerDocKeydown('Tab');
    assert.equal(env1.mobileDrawer.hidden, false);
    env1.triggerDocKeydown('Escape');
    assert.equal(env1.mobileDrawer.hidden, true);
    assert.equal(env1.navToggle.focused, true);
    env1.triggerDocKeydown('Escape');

    // Copy email with secure clipboard + without status target
    await env1.copyWithStatus.dispatch('click');
    assert.equal(env1.statusEl.textContent, 'Copied test@example.com to clipboard.');
    await env1.copyNoStatus.dispatch('click');

    // Architecture tabs & inspector nodes
    await env1.tab2.dispatch('click');
    assert.equal(env1.tab2.getAttribute('aria-selected'), 'true');
    assert.equal(env1.panel1.hidden, true);
    assert.equal(env1.panel2.hidden, false);

    await env1.node1.dispatch('click');
    assert.equal(env1.inspFields.title.textContent, 'Node 1');
    assert.equal(env1.inspFields.concepts.textContent, 'C1 · C2');

    await env1.nodeNoConcepts.dispatch('keydown', { key: 'Enter' });
    assert.equal(env1.inspFields.concepts.textContent, '');
    await env1.node1.dispatch('keydown', { key: ' ' });
    await env1.nodeBadJson.dispatch('keydown', { key: 'ArrowDown' });
    await env1.nodeBadJson.dispatch('click');

    // Skill tier filter
    await env1.btnCore.dispatch('click');
    assert.equal(env1.itemCore.hidden, false);
    assert.equal(env1.itemFam.hidden, true);
    assert.equal(env1.cardEmpty.hidden, true);
    await env1.btnAll.dispatch('click');
    assert.equal(env1.itemFam.hidden, false);
    assert.equal(env1.cardEmpty.hidden, false);
});

test('assets/js/main.js handles clipboard rejection, execCommand fallback/error, storage errors, and minimal DOM', async () => {
    // Rejection in clipboard API -> fallback execCommand succeeds
    const envReject = createMainDomEnv({
        initialTheme: 'dark',
        throwStorage: true,
        isSecureContext: true,
        clipboardImpl: { writeText: async () => { throw new Error('denied'); } },
        execCommandResult: true,
    });
    vm.runInNewContext(MAIN_JS_CODE, envReject.sandbox, { filename: MAIN_JS_PATH });
    await envReject.themeToggle.dispatch('click');
    assert.equal(envReject.root.dataset.theme, 'light');
    await envReject.langLinkHash.dispatch('click');
    await envReject.copyWithStatus.dispatch('click');
    assert.equal(envReject.statusEl.textContent, 'Copied fallback'.replace('fallback', 'test@example.com') + ' to clipboard.');

    // Throwing execCommand in insecure context -> shows plain Email address
    const envFallbackThrow = createMainDomEnv({
        isSecureContext: false,
        throwExecCommand: true,
    });
    envFallbackThrow.sandbox.window.location = {};
    envFallbackThrow.themeToggle.setAttribute('data-label-dark', '');
    envFallbackThrow.themeToggle.setAttribute('data-label-light', '');
    envFallbackThrow.themeToggle.setAttribute('data-aria-dark', '');
    envFallbackThrow.themeToggle.setAttribute('data-aria-light', '');
    vm.runInNewContext(MAIN_JS_CODE, envFallbackThrow.sandbox, { filename: MAIN_JS_PATH });
    await envFallbackThrow.themeToggle.dispatch('click');
    await envFallbackThrow.themeToggle.dispatch('click');
    await envFallbackThrow.langLinkHash.dispatch('click');
    await envFallbackThrow.copyWithStatus.dispatch('click');
    assert.equal(envFallbackThrow.statusEl.textContent, 'Email address: test@example.com');

    // Minimal DOM with missing optional elements
    const envMinimal = createMainDomEnv({ includeOptional: false });
    vm.runInNewContext(MAIN_JS_CODE, envMinimal.sandbox, { filename: MAIN_JS_PATH });
});
