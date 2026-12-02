const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const test = require('node:test');
const { publicFiles, validatePublicLinks } = require('../scripts/lib/public-artifact');

test('the manifest includes declared public pages and excludes private, source and arbitrary paths', () => {
    const files = publicFiles({
        profile: { photo: 'assets/images/photo.jpg' },
        variants: [{ slug: 'general', pdfFilename: 'Person-General.pdf' }],
        technologies: [{ slug: 'java', logo: true }, { slug: 'sql', logo: false }],
        architectureDiagrams: [{ slug: 'independent-example' }],
        githubProjects: [{ slug: 'example', previewImage: 'assets/images/projects/example-preview.webp' }],
    });
    for (const name of ['cv/general.html', 'assets/pdf/Person-General.pdf', 'assets/images/tech/java.svg', 'tech/sql.html', 'assets/images/projects/independent-example.svg', 'assets/images/projects/example-preview.webp', 'experience/index.html', 'skills/index.html', 'projects/index.html', 'architecture/index.html']) {
        assert.ok(files.includes(name));
    }
    assert.ok(files.every((name) => !name.startsWith('applications/') && !name.startsWith('data/') && !name.startsWith('scripts/')));
    assert.throws(() => publicFiles({
        profile: { photo: '../../fictional-private.jpg' }, variants: [], technologies: [], architectureDiagrams: [],
    }), (error) => error.message === 'PUBLIC_MANIFEST_INVALID');
});

test('staged URLs resolve below the Pages base and errors disclose no reference', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-link-test-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'cv'));
    fs.writeFileSync(path.join(root, 'index.html'), '<a href="cv/general.html#education">CV</a>');
    fs.writeFileSync(path.join(root, 'cv/general.html'), '<main id="education"><a href="../#overview">Home</a></main>');
    assert.throws(() => validatePublicLinks(root, 'https://example.invalid/CV/', ['index.html', 'cv/general.html']),
        (error) => error.message === 'PUBLIC_LINK_TARGET_MISSING');
    fs.writeFileSync(path.join(root, 'index.html'), '<main id="overview"><a href="cv/general.html#education">CV</a></main>');
    assert.doesNotThrow(() => validatePublicLinks(root, 'https://example.invalid/CV/', ['index.html', 'cv/general.html']));
    fs.writeFileSync(path.join(root, 'index.html'), '<img src="/fictional-private-identifier.png">');
    assert.throws(() => validatePublicLinks(root, 'https://example.invalid/CV/', ['index.html']),
        (error) => error.message === 'PUBLIC_LINK_OUTSIDE_BASE');

    // Empty baseUrl without trailing slash, CSS url(), XML, robots.txt, JSON/MD profile formats, external URL, invalid URL/percent decoding
    fs.writeFileSync(path.join(root, 'index.html'), '<main id="overview"><a href="https://example.org/ext">Ext</a><a href="cv/">Dir</a><link rel="stylesheet" href="style.css"></main>');
    fs.writeFileSync(path.join(root, 'cv/index.html'), '<p>CV Index</p>');
    fs.writeFileSync(path.join(root, 'style.css'), 'body { background: url("data:image/png;base64,AAA"); }');
    fs.writeFileSync(path.join(root, 'sitemap.xml'), '<urlset><url><loc>https://example.invalid/CV/</loc><xhtml:link rel="alternate" hreflang="en" href="https://example.invalid/CV/cv/"/></url></urlset>');
    fs.writeFileSync(path.join(root, 'robots.txt'), 'User-agent: *\nSitemap: https://example.invalid/CV/sitemap.xml\n');
    fs.writeFileSync(path.join(root, 'candidate.json'), JSON.stringify({ url: 'https://example.invalid/CV/cv/general.html' }));
    fs.writeFileSync(path.join(root, 'unreferenced.txt'), 'plain');
    assert.doesNotThrow(() => validatePublicLinks(root, 'https://example.invalid/CV', ['index.html', 'cv/index.html', 'cv/general.html', 'style.css', 'sitemap.xml', 'robots.txt', 'candidate.json', 'unreferenced.txt']));

    // Bad URL syntax in HTML
    fs.writeFileSync(path.join(root, 'index.html'), '<a href="http://[invalid">Bad</a>');
    assert.throws(() => validatePublicLinks(root, 'https://example.invalid/CV/', ['index.html']),
        (error) => error.message === 'PUBLIC_LINK_INVALID');

    // Bad percent encoding in pathname & hash
    fs.writeFileSync(path.join(root, 'index.html'), '<a href="%E0%A4%A">BadPct</a>');
    assert.throws(() => validatePublicLinks(root, 'https://example.invalid/CV/', ['index.html']),
        (error) => error.message === 'PUBLIC_LINK_INVALID');

    fs.writeFileSync(path.join(root, 'index.html'), '<a href="cv/general.html#%E0%A4%A">BadHash</a>');
    assert.throws(() => validatePublicLinks(root, 'https://example.invalid/CV/', ['index.html', 'cv/general.html']),
        (error) => error.message === 'PUBLIC_LINK_INVALID');

    // Non-existent root page or directory
    fs.writeFileSync(path.join(root, 'index.html'), '<a href="missing.html">Missing</a>');
    assert.throws(() => validatePublicLinks(root, 'https://example.invalid/CV/', ['index.html']),
        (error) => error.message === 'PUBLIC_LINK_TARGET_MISSING');

    // Empty githubProjects / no publicProfile manifest branch
    const minFiles = publicFiles({
        profile: { photo: 'assets/images/photo.jpg' },
        variants: [],
        technologies: [],
        architectureDiagrams: [],
    });
    assert.ok(!minFiles.includes('candidate.json'));
});

test('validatePublicLinks handles meta og:image tags and uppercase asset extensions', (t) => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'public-link-meta-'));
    t.after(() => fs.rmSync(root, { recursive: true, force: true }));
    fs.mkdirSync(path.join(root, 'assets'));
    fs.writeFileSync(path.join(root, 'assets', 'og.png'), '');
    fs.writeFileSync(path.join(root, 'STYLE.CSS'), 'body{}');
    fs.writeFileSync(path.join(root, 'index.html'), '<meta property="og:image" content="https://example.invalid/CV/assets/og.png"><link rel="stylesheet" href="STYLE.CSS">');
    assert.doesNotThrow(() => validatePublicLinks(root, 'https://example.invalid/CV/', ['index.html', 'STYLE.CSS', 'assets/og.png']));
});
