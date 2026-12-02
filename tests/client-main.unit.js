const assert = require('node:assert/strict');
const path = require('node:path');
const test = require('node:test');

const MAIN_PATH = path.resolve(__dirname, '..', 'assets', 'js', 'main.js');

class MockElement {
    constructor(tag = 'div', attrs = {}) {
        this.tagName = tag.toUpperCase();
        this.attributes = new Map();
        this.dataset = {};
        this.style = {};
        this.children = [];
        this.listeners = new Map();
        this.hidden = false;
        this.tabIndex = 0;
        this.textContent = '';
        this.value = '';
        this.focused = false;
        this.selected = false;
        this.closestMatch = null;
        this.queryMap = new Map();
        this.queryAllMap = new Map();
        for (const [k, v] of Object.entries(attrs)) {
            if (k === 'id') this.id = v;
            else if (k === 'href') this.href = v;
            this.setAttribute(k, v);
        }
    }

    setAttribute(name, value) {
        const str = String(value);
        this.attributes.set(name, str);
        if (name.startsWith('data-')) {
            const camel = name.slice(5).replace(/-([a-z])/g, (_, c) => c.toUpperCase());
            this.dataset[camel] = str;
        }
    }

    getAttribute(name) {
        return this.attributes.has(name) ? this.attributes.get(name) : null;
    }

    hasAttribute(name) {
        return this.attributes.has(name);
    }

    addEventListener(type, fn) {
        if (!this.listeners.has(type)) this.listeners.set(type, []);
        this.listeners.get(type).push(fn);
    }

    async dispatch(type, event = {}) {
        const evt = {
            key: '',
            preventDefaultCalled: false,
            preventDefault() { this.preventDefaultCalled = true; },
            target: this,
            ...event,
        };
        for (const fn of this.listeners.get(type) || []) {
            await fn(evt);
        }
        return evt;
    }

    querySelector(sel) {
        return this.queryMap.get(sel) || null;
    }

    querySelectorAll(sel) {
        return this.queryAllMap.get(sel) || [];
    }

    closest(sel) {
        return this.closestMatch === sel ? this : null;
    }

    appendChild(child) {
        this.children.push(child);
    }

    removeChild(child) {
        this.children = this.children.filter((c) => c !== child);
    }

    select() {
        this.selected = true;
    }

    focus() {
        this.focused = true;
    }
}

function loadMainWithEnv(setup) {
    const docListeners = new Map();
    const winListeners = new Map();
    const ids = new Map();
    const allQueries = new Map();

    const htmlEl = new MockElement('html');
    const bodyEl = new MockElement('body');

    const env = {
        document: {
            documentElement: htmlEl,
            body: bodyEl,
            getElementById: (id) => ids.get(id) || null,
            querySelectorAll: (sel) => allQueries.get(sel) || [],
            createElement: (tag) => new MockElement(tag),
            addEventListener: (type, fn) => {
                if (!docListeners.has(type)) docListeners.set(type, []);
                docListeners.get(type).push(fn);
            },
            execCommand: () => true,
        },
        window: {
            isSecureContext: true,
            addEventListener: (type, fn) => {
                if (!winListeners.has(type)) winListeners.set(type, []);
                winListeners.get(type).push(fn);
            },
        },
        location: {
            href: 'https://stden.github.io/CV/',
            hash: '',
            replaced: null,
            replace(url) { this.replaced = url; },
        },
        localStorage: {
            store: new Map(),
            getItem(k) { return this.store.has(k) ? this.store.get(k) : null; },
            setItem(k, v) { this.store.set(k, String(v)); },
        },
        navigator: {
            clipboard: {
                written: null,
                async writeText(txt) { this.written = txt; },
            },
        },
        ids,
        allQueries,
        dispatchDoc: async (type, evt) => {
            for (const fn of docListeners.get(type) || []) await fn(evt);
        },
        dispatchWin: async (type, evt) => {
            for (const fn of winListeners.get(type) || []) await fn(evt);
        },
    };

    if (setup) setup(env);

    const saved = {};
    const install = () => {
        for (const key of ['document', 'window', 'location', 'localStorage', 'navigator']) {
            saved[key] = Object.getOwnPropertyDescriptor(globalThis, key);
            Object.defineProperty(globalThis, key, { value: env[key], configurable: true, writable: true });
        }
    };
    const restore = () => {
        for (const [key, desc] of Object.entries(saved)) {
            if (desc) Object.defineProperty(globalThis, key, desc);
            else delete globalThis[key];
        }
    };

    env.withEnv = async (fn) => {
        install();
        try {
            return await fn();
        } finally {
            restore();
        }
    };

    install();
    try {
        delete require.cache[MAIN_PATH];
        require(MAIN_PATH);
    } finally {
        restore();
    }
    return env;
}

test('assets/js/main.js covers theme, language redirect, mobile drawer, clipboard, arch tabs/nodes, and skill filters', async () => {
    // Pass 1: rich DOM covering full interaction flows
    const env = loadMainWithEnv((e) => {
        const themeBtn = new MockElement('button', {
            id: 'theme-toggle',
            'data-light-label': 'Light',
            'data-dark-label': 'Dark',
            'data-to-light': 'Switch to light',
            'data-to-dark': 'Switch to dark',
        });
        const themeLabel = new MockElement('span');
        themeBtn.queryMap.set('.theme-label', themeLabel);
        e.ids.set('theme-toggle', themeBtn);

        // Language links + redirect preference 'ru'
        const enLink = new MockElement('a', { 'data-locale': 'en', href: './' });
        enLink.href = 'https://stden.github.io/CV/';
        const ruLink = new MockElement('a', { 'data-locale': 'ru', href: 'ru/' });
        ruLink.href = 'https://stden.github.io/CV/ru/';
        e.allQueries.set('a[data-locale]', [enLink, ruLink]);
        e.localStorage.setItem('cv-language', 'ru');

        // Mobile drawer
        const navToggle = new MockElement('button', { id: 'nav-toggle' });
        const drawer = new MockElement('div', { id: 'mobile-drawer' });
        drawer.hidden = true;
        e.ids.set('nav-toggle', navToggle);
        e.ids.set('mobile-drawer', drawer);

        // Copy email buttons: Clipboard API success, Clipboard API fail -> execCommand fallback, missing status target
        const statusEl = new MockElement('span', { id: 'copy-status' });
        e.ids.set('copy-status', statusEl);
        const copyBtnOk = new MockElement('button', {
            'data-copy-email': 'a@example.org',
            'data-status-target': 'copy-status',
            'data-copy-success': 'Copied {email}',
            'data-copy-fallback': 'Fallback {email}',
        });
        const copyBtnNoStatus = new MockElement('button', { 'data-copy-email': 'b@example.org' });
        e.allQueries.set('[data-copy-email]', [copyBtnOk, copyBtnNoStatus]);

        // Architecture tabs + panels + inspector nodes
        const tab1 = new MockElement('button', { id: 'arch-tab-one', 'data-arch-tab': 'one', 'aria-controls': 'arch-panel-one' });
        const tab2 = new MockElement('button', { id: 'arch-tab-two', 'data-arch-tab': 'two', 'aria-controls': 'arch-panel-two' });
        e.allQueries.set('.arch-tab', [tab1, tab2]);
        e.location.hash = '#arch-tab-two';

        const panel1 = new MockElement('div', { 'data-arch-panel': 'one' });
        const inspector1 = new MockElement('div', { 'data-inspector-detail': '' });
        const fTitle = new MockElement('span');
        const fResp = new MockElement('span');
        const fConcepts = new MockElement('span');
        const fTradeoffs = new MockElement('span');
        inspector1.queryMap.set('[data-field="title"]', fTitle);
        inspector1.queryMap.set('[data-field="responsibility"]', fResp);
        inspector1.queryMap.set('[data-field="concepts"]', fConcepts);
        inspector1.queryMap.set('[data-field="tradeoffs"]', fTradeoffs);
        panel1.queryMap.set('[data-inspector-detail]', inspector1);

        const node1 = new MockElement('button', {
            'data-node-id': 'n1',
            'data-node-json': JSON.stringify({ title: 'Node 1', responsibility: 'Resp', concepts: ['A', 'B'], tradeoffs: 'Tradeoff' }),
        });
        const node2NoConcepts = new MockElement('button', {
            'data-node-id': 'n2',
            'data-node-json': JSON.stringify({ title: 'Node 2', responsibility: 'R2', tradeoffs: 'T2' }),
        });
        const node3BadJson = new MockElement('button', { 'data-node-id': 'n3', 'data-node-json': '{bad' });
        const node4SvgOnly = new MockElement('g', { 'data-node-id': 'n1' }); // no data-node-json
        panel1.queryAllMap.set('[data-node-id]', [node1, node2NoConcepts, node3BadJson, node4SvgOnly]);

        // Second panel with empty inspector & fields missing to cover falsy branches on inspector subfields
        const panel2 = new MockElement('div', { 'data-arch-panel': 'two' });
        const emptyInspector = new MockElement('div', { 'data-inspector-detail': '' });
        panel2.queryMap.set('[data-inspector-detail]', emptyInspector);
        const nodeP2 = new MockElement('button', {
            'data-node-id': 'p2n',
            'data-node-json': JSON.stringify({ title: 'X' }),
        });
        panel2.queryAllMap.set('[data-node-id]', [nodeP2]);
        e.allQueries.set('.arch-panel', [panel1, panel2]);

        // Skill filters
        const btnAll = new MockElement('button', { 'data-skill-filter': 'all' });
        const btnCore = new MockElement('button', { 'data-skill-filter': 'core' });
        const skill1 = new MockElement('li', { 'data-tier': 'core' });
        const skill2 = new MockElement('li', { 'data-tier': 'additional' });
        const card1 = new MockElement('article');
        card1.queryAllMap.set('.skill-items li:not([hidden])', [skill1]);
        const card2 = new MockElement('article');
        card2.queryAllMap.set('.skill-items li:not([hidden])', []);
        e.allQueries.set('[data-skill-filter]', [btnAll, btnCore]);
        e.allQueries.set('.skill-items li[data-tier]', [skill1, skill2]);
        e.allQueries.set('.skill-card', [card1, card2]);
    });

    await env.withEnv(async () => {
        assert.equal(env.location.replaced, 'https://stden.github.io/CV/ru/');

        // Theme toggling light -> dark -> light
        const themeToggle = env.ids.get('theme-toggle');
        await themeToggle.dispatch('click');
        assert.equal(env.document.documentElement.dataset.theme, 'dark');
        assert.equal(themeToggle.querySelector('.theme-label').textContent, 'Light');
        await themeToggle.dispatch('click');
        assert.equal(env.document.documentElement.dataset.theme, 'light');

        // Language link click
        await env.allQueries.get('a[data-locale]')[0].dispatch('click');
        assert.equal(env.localStorage.getItem('cv-language'), 'en');

        // Mobile drawer interactions
        const navToggle = env.ids.get('nav-toggle');
        const drawer = env.ids.get('mobile-drawer');
        await navToggle.dispatch('click');
        assert.equal(drawer.hidden, false);
        const linkTarget = new MockElement('a');
        linkTarget.closestMatch = 'a';
        await drawer.dispatch('click', { target: linkTarget });
        assert.equal(drawer.hidden, true);
        // Click non-link inside drawer + Escape while hidden vs open
        await drawer.dispatch('click', { target: new MockElement('div') });
        await env.dispatchDoc('keydown', { key: 'Enter' });
        await env.dispatchDoc('keydown', { key: 'Escape' }); // hidden -> no-op
        await navToggle.dispatch('click');
        await env.dispatchDoc('keydown', { key: 'Escape' }); // open -> closes + focuses
        assert.equal(drawer.hidden, true);
        assert.equal(navToggle.focused, true);

        // Copy email: Clipboard API success -> Clipboard API fail + execCommand fallback true & false & throws
        const [copyBtnOk, copyBtnNoStatus] = env.allQueries.get('[data-copy-email]');
        const statusEl = env.ids.get('copy-status');
        await copyBtnOk.dispatch('click');
        assert.equal(statusEl.textContent, 'Copied a@example.org');

        env.navigator.clipboard.writeText = async () => { throw new Error('denied'); };
        await copyBtnOk.dispatch('click'); // execCommand returns true fallback
        assert.equal(statusEl.textContent, 'Copied a@example.org');

        env.document.execCommand = () => false;
        await copyBtnOk.dispatch('click'); // execCommand returns false -> fallback message
        assert.equal(statusEl.textContent, 'Fallback a@example.org');

        env.document.execCommand = () => { throw new Error('blocked'); };
        await copyBtnOk.dispatch('click');
        await copyBtnNoStatus.dispatch('click');

        // Arch tabs: initial hash picked tab2; test hashchange via aria-controls & unknown hash, click, keyboard arrows/Home/End/other
        const [tab1, tab2] = env.allQueries.get('.arch-tab');
        assert.equal(tab2.getAttribute('aria-selected'), 'true');
        env.location.hash = '#arch-panel-one';
        await env.dispatchWin('hashchange', {});
        assert.equal(tab1.getAttribute('aria-selected'), 'true');
        env.location.hash = '#nonexistent';
        await env.dispatchWin('hashchange', {});

        await tab2.dispatch('click');
        await tab1.dispatch('keydown', { key: 'ArrowRight' });
        await tab2.dispatch('keydown', { key: 'ArrowLeft' });
        await tab2.dispatch('keydown', { key: 'Home' });
        await tab1.dispatch('keydown', { key: 'End' });
        await tab1.dispatch('keydown', { key: 'Tab' });

        // Panel 1 & 2 node clicks + Enter + Space + non-activation key
        const [panel1, panel2] = env.allQueries.get('.arch-panel');
        const [node1, node2NoConcepts, node3BadJson] = panel1.queryAllMap.get('[data-node-id]');
        await node1.dispatch('click');
        assert.equal(panel1.querySelector('[data-inspector-detail]').querySelector('[data-field="title"]').textContent, 'Node 1');
        await node2NoConcepts.dispatch('keydown', { key: 'Enter' });
        await node3BadJson.dispatch('keydown', { key: ' ' });
        await node1.dispatch('keydown', { key: 'ArrowDown' });
        await panel2.queryAllMap.get('[data-node-id]')[0].dispatch('click');

        // Skill filters
        const [btnAll, btnCore] = env.allQueries.get('[data-skill-filter]');
        await btnCore.dispatch('click');
        assert.equal(env.allQueries.get('.skill-items li[data-tier]')[1].hidden, true);
        assert.equal(env.allQueries.get('.skill-card')[1].hidden, true);
        await btnAll.dispatch('click');
        assert.equal(env.allQueries.get('.skill-items li[data-tier]')[1].hidden, false);
    });
});

test('assets/js/main.js covers dark theme init, missing elements, throwing localStorage, and no clipboard', async () => {
    const env = loadMainWithEnv((e) => {
        e.document.documentElement.dataset.theme = 'dark';
        const themeBtn = new MockElement('button', { id: 'theme-toggle', 'data-to-light': 'L', 'data-to-dark': 'D' }); // no .theme-label
        e.ids.set('theme-toggle', themeBtn);
        const enLink = new MockElement('a', { 'data-locale': 'en', href: './' });
        enLink.href = 'https://stden.github.io/CV/';
        e.allQueries.set('a[data-locale]', [enLink]);
        e.localStorage = {
            getItem() { throw new Error('restricted'); },
            setItem() { throw new Error('restricted'); },
        };
        e.window.isSecureContext = false;
        const copyBtn = new MockElement('button', { 'data-copy-email': 'c@example.org' });
        e.allQueries.set('[data-copy-email]', [copyBtn]);
        // Panel without inspector
        const panelNoInsp = new MockElement('div', { 'data-arch-panel': 'x' });
        panelNoInsp.queryAllMap.set('[data-node-id]', [new MockElement('button', { 'data-node-id': 'nx', 'data-node-json': '{"title":"x"}' })]);
        e.allQueries.set('.arch-panel', [panelNoInsp]);
    });

    await env.withEnv(async () => {
        await env.ids.get('theme-toggle').dispatch('click');
        assert.equal(env.document.documentElement.dataset.theme, 'light');
        await env.allQueries.get('a[data-locale]')[0].dispatch('click');
        await env.allQueries.get('[data-copy-email]')[0].dispatch('click');
        await env.allQueries.get('.arch-panel')[0].queryAllMap.get('[data-node-id]')[0].dispatch('click');
    });

    // Empty DOM + land on 'en' preference -> does not redirect
    const emptyEnv = loadMainWithEnv((e) => {
        const enLink = new MockElement('a', { 'data-locale': 'en', href: './' });
        enLink.href = 'https://stden.github.io/CV/';
        const otherLink = new MockElement('a', { 'data-locale': 'de', href: 'de/' });
        e.allQueries.set('a[data-locale]', [otherLink, enLink]);
        e.localStorage.setItem('cv-language', 'en');
        e.ids.set('nav-toggle', new MockElement('button', { id: 'nav-toggle' })); // drawer missing
    });
    assert.equal(emptyEnv.location.replaced, null);

    // Different location.href (subpage) with defaultLanding absent
    loadMainWithEnv((e) => {
        e.location.href = 'https://stden.github.io/CV/skills/';
    });
});
