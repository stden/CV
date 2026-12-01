const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { ROOT_DIR, loadCvData } = require('../scripts/lib/utils');
const { publicFiles } = require('../scripts/lib/public-artifact');
const {
    CvdslSyntaxError,
    CvdslValidationError,
    tokenize,
    parseDsl,
    compileDsl,
    exportCvToDsl,
    checkParityWithCv,
} = require('../scripts/lib/cv-dsl');

function loadArticles() {
    return JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'data', 'articles.json'), 'utf8'));
}

test('tokenize and parseDsl handle comments, strings, dimensions, lists, and nested blocks', () => {
    const sample = `
# sample comment
candidate "Alex Example" {
  title "Backend Engineer"
  photo assets/images/photo.jpg 640x640
  open_to_work false
  core_badges ["Java", "Kafka"]
  contact {
    email "alex@example.org"
  }
}
`;
    const tokens = tokenize(sample);
    assert.ok(tokens.some((t) => t.type === 'DIM' && t.value.width === 640 && t.value.height === 640));
    assert.ok(tokens.some((t) => t.type === 'BOOL' && t.value === false));

    const ast = parseDsl(sample);
    assert.equal(ast.length, 1);
    assert.equal(ast[0].keyword, 'candidate');
    assert.equal(ast[0].args[0], 'Alex Example');
    const contactStmt = ast[0].body.find((s) => s.keyword === 'contact');
    assert.equal(contactStmt.body[0].keyword, 'email');
    assert.equal(contactStmt.body[0].args[0], 'alex@example.org');
});

test('parseDsl reports line and column on syntax errors', () => {
    assert.throws(
        () => parseDsl('portfolio p {\n  base_url "unterminated\n}'),
        (err) => err instanceof CvdslSyntaxError && err.line === 2
    );
});

test('validateDomainModel rejects invalid provenance, unknown references, and invalid tiers', () => {
    const badDsl = `
portfolio p {
  base_url "https://example.invalid/CV"
  repo_url "https://github.com/example/cv"
  canonical_locale en
  locales [en]
  revision "2026-12-01"
  title "Portfolio"
}

candidate "Alex Example" {
  title "Engineer"
  location "Tallinn"
  open_to_work false
  core_badges ["Java"]
  contact {
    email "alex@example.org"
  }
}

skill_group core {
  title "Core"
}

skill java in missing_group {
  name "Java"
  tier bogus_tier
  evidence employment missing-role
}

case_study bad-case {
  title "Private Case"
  origin personal
  provenance employer-private
  stack ["Java"]
}

public_policy {
  allow_locales [en]
  employment_ids []
  project_names []
  skill_ids [java]
  require_provenance [independent-personal]
}
`;
    assert.throws(() => compileDsl(badDsl), (err) => {
        assert.ok(err instanceof CvdslValidationError);
        assert.ok(err.issues.some((i) => i.includes('missing_group')));
        assert.ok(err.issues.some((i) => i.includes('bogus_tier')));
        assert.ok(err.issues.some((i) => i.includes('missing-role')));
        assert.ok(err.issues.some((i) => i.includes('employer-private')));
        return true;
    });
});

test('committed domain/portfolio.cvdsl compiles cleanly and matches live data/cv.json and data/articles.json', () => {
    const cvData = loadCvData();
    const articles = loadArticles();
    const dslPath = path.join(ROOT_DIR, 'domain', 'portfolio.cvdsl');
    const source = fs.readFileSync(dslPath, 'utf8');

    const ir = compileDsl(source);
    const parity = checkParityWithCv(ir, cvData, articles);
    assert.equal(parity.matched, true, parity.mismatches.join('; '));

    const regenerated = exportCvToDsl(cvData, articles);
    assert.equal(source, regenerated, 'domain/portfolio.cvdsl is out of date; run npm run dsl:export');
});

test('DSL source and domain model documentation stay excluded from public deployment manifest', () => {
    const cvData = loadCvData();
    const manifest = new Set(publicFiles(cvData));
    assert.equal(manifest.has('domain/portfolio.cvdsl'), false);
    assert.equal(manifest.has('docs/DOMAIN_MODEL.md'), false);
});
