const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { ROOT_DIR, loadCvData } = require('./lib/utils');
const { SUPPORTED_LANGS, getLangMeta } = require('./lib/i18n');
const { runConfidentialityCheck } = require('./check-confidentiality');

function runBuild({ rootDir = ROOT_DIR, exec = execFileSync } = {}) {
    for (const script of ['build-project-diagrams.js', 'build-tech-pages.js', 'build-site.js']) {
        exec(process.execPath, [path.join(rootDir, 'scripts', script)], {
            cwd: rootDir,
            stdio: 'inherit',
        });
    }
}

function checkDataIntegrity(data) {
    assert.equal(data.profile.availability.showOpenToWork, false, 'Open-to-work banner must be disabled by default');
    assert.equal(data.githubProjects.length, 6, 'Expected 6 selected GitHub projects');
    assert.equal(data.architectureDiagrams.length, 4, 'Expected 4 architecture diagrams');
    assert.equal(data.technologies.length, 20, 'Expected 20 technology pages');
    assert.ok(data.variants.some((v) => v.slug === 'wise'), 'Wise-targeted CV variant must exist');
}

function collectHtmlPages(data) {
    const pages = [];
    for (const lang of SUPPORTED_LANGS) {
        const prefix = getLangMeta(lang).pathPrefix;
        pages.push(
            `${prefix}index.html`,
            `${prefix}cv/index.html`,
            ...data.variants.map((v) => `${prefix}cv/${v.slug}.html`)
        );
    }
    pages.push(...data.technologies.map((t) => `tech/${t.slug}.html`));
    return pages;
}

function checkHtmlPages(data, pages, { rootDir = ROOT_DIR } = {}) {
    for (const page of pages) {
        const fullPath = path.join(rootDir, page);
        assert.ok(fs.existsSync(fullPath), `Missing generated HTML page: ${page}`);
        const html = fs.readFileSync(fullPath, 'utf8');
        const pageDir = path.dirname(fullPath);

        assert.match(html, /<html lang="(?:en|et|ru)">/, `${page} must declare valid html lang`);
        assert.match(html, /class="lang-switcher"/, `${page} must include EN/EE/RU language switcher`);
        assert.match(html, /<title>[^<]+<\/title>/, `${page} must have a <title>`);
        assert.match(html, /<meta name="description" content="[^"]+">/, `${page} must have a meta description`);
        assert.match(
            html,
            new RegExp(`<link rel="canonical" href="${data.site.baseUrl.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`),
            `${page} must have canonical URL under ${data.site.baseUrl}/`
        );
        const h1Count = (html.match(/<h1\b/g) || []).length;
        assert.equal(h1Count, 1, `${page} must have exactly one <h1>, found ${h1Count}`);
        assert.ok(!html.includes('level-bar-inner'), `${page} must not include skill percentage bars`);
        assert.ok(!html.includes('TODO_METRIC'), `${page} must not contain TODO_METRIC placeholders`);

        for (const [, ref] of html.matchAll(/(?:src|href)\s*=\s*["']([^"']+)["']/gi)) {
            if (/^(?:[a-z][a-z\d+.-]*:|\/\/|#)/i.test(ref)) continue;
            assert.ok(!ref.startsWith('/'), `${page} uses root-relative reference ${ref} which breaks under /CV/`);
            const local = decodeURIComponent(ref.split(/[?#]/)[0]);
            const target = path.resolve(pageDir, local);
            assert.ok(fs.existsSync(target), `${page} references missing local asset ${ref}`);
        }
    }

    const indexPages = pages.filter((p) => p === 'index.html' || p === 'ee/index.html' || p === 'ru/index.html');
    for (const idxPage of (indexPages.length ? indexPages : ['index.html'])) {
        const indexHtml = fs.readFileSync(path.join(rootDir, idxPage), 'utf8');
        const ldMatch = indexHtml.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
        assert.ok(ldMatch, `${idxPage} must include JSON-LD structured data`);
        const jsonLd = JSON.parse(ldMatch[1]);
        const types = (jsonLd['@graph'] || []).map((n) => n['@type']);
        assert.ok(types.includes('Person') && types.includes('ProfilePage'), `${idxPage} JSON-LD must include Person and ProfilePage`);
    }
}

function checkAssetsAndDiscovery(data, { rootDir = ROOT_DIR } = {}) {
    for (const fontFile of [
        'inter-latin-wght-normal.woff2',
        'inter-latin-ext-wght-normal.woff2',
        'inter-cyrillic-wght-normal.woff2',
    ]) {
        assert.ok(fs.existsSync(path.join(rootDir, 'assets', 'fonts', fontFile)), `Self-hosted Inter font missing: ${fontFile}`);
    }
    assert.ok(fs.existsSync(path.join(rootDir, 'assets', 'images', 'og-preview.png')), 'OG preview PNG missing');
    assert.ok(fs.existsSync(path.join(rootDir, 'sitemap.xml')), 'sitemap.xml missing');
    assert.ok(fs.existsSync(path.join(rootDir, 'robots.txt')), 'robots.txt missing');
    const sitemap = fs.readFileSync(path.join(rootDir, 'sitemap.xml'), 'utf8');
    assert.ok(sitemap.includes(`${data.site.baseUrl}/cv/wise.html`), 'sitemap.xml must include wise CV URL');
    assert.ok(sitemap.includes(`${data.site.baseUrl}/ee/`), 'sitemap.xml must include Estonian home URL');
    assert.ok(sitemap.includes(`${data.site.baseUrl}/ru/`), 'sitemap.xml must include Russian home URL');
    for (const d of data.architectureDiagrams) {
        const svgPath = path.join(rootDir, 'assets', 'images', 'projects', `${d.slug}.svg`);
        assert.ok(fs.existsSync(svgPath), `Missing SVG diagram: ${d.slug}.svg`);
        const svg = fs.readFileSync(svgPath, 'utf8');
        assert.match(svg, /<svg[\s\S]*<title>/, `SVG ${d.slug}.svg must have <title>`);
    }
}

function checkPdfs(data, { rootDir = ROOT_DIR, exec = execFileSync } = {}) {
    for (const variant of data.variants) {
        const pdfPath = path.join(rootDir, 'assets', 'pdf', variant.pdfFilename);
        assert.ok(fs.existsSync(pdfPath), `Missing generated PDF: ${pdfPath}`);
        const header = fs.readFileSync(pdfPath).subarray(0, 5).toString('ascii');
        assert.equal(header, '%PDF-', `${variant.pdfFilename} must start with %PDF-`);

        const info = exec('pdfinfo', [pdfPath], { encoding: 'utf8' });
        const pagesMatch = info.match(/^Pages:\s+(\d+)/m);
        assert.ok(pagesMatch, `Could not read page count for ${variant.pdfFilename}`);
        const pages = Number(pagesMatch[1]);
        assert.ok(
            pages <= variant.expectedPages,
            `${variant.pdfFilename} has ${pages} pages, expected <= ${variant.expectedPages}`
        );

        const text = exec('pdftotext', [pdfPath, '-'], { encoding: 'utf8' });
        for (const required of ['Denis Stepulenok', 'Kuehne+Nagel', 'Oracle', 'Taxify', 'Bolt', 'Tallinn', 'super.denis@gmail.com']) {
            assert.ok(text.includes(required), `${variant.pdfFilename} extracted text missing "${required}"`);
        }
        assert.ok(!/\b9[0-9]%\b/.test(text), `${variant.pdfFilename} must not contain arbitrary skill percentage bars`);
        assert.ok(!text.includes('TODO_METRIC'), `${variant.pdfFilename} must not contain TODO_METRIC placeholders`);
    }
}

function main({
    rootDir = ROOT_DIR,
    exec = execFileSync,
    checkConfidentiality = runConfidentialityCheck,
    logger = console,
} = {}) {
    runBuild({ rootDir, exec });
    const data = loadCvData(rootDir);
    checkDataIntegrity(data);
    const pages = collectHtmlPages(data);
    checkHtmlPages(data, pages, { rootDir });
    checkAssetsAndDiscovery(data, { rootDir });
    checkPdfs(data, { rootDir, exec });
    checkConfidentiality({ rootDir, exec, logger });
    logger.log(`Static & PDF validation passed: ${pages.length} HTML pages, ${data.architectureDiagrams.length} SVG diagrams, ${data.variants.length} ATS PDFs.`);
}

if (require.main === module) {
    main();
}

module.exports = {
    runBuild,
    checkDataIntegrity,
    collectHtmlPages,
    checkHtmlPages,
    checkAssetsAndDiscovery,
    checkPdfs,
    main,
};
