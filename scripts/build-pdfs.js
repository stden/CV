const fs = require('node:fs');
const path = require('node:path');
const { ROOT_DIR, escapeHtml, loadCvData } = require('./lib/utils');
const { launchChromium } = require('./lib/browser');

const PDF_DIR = path.join(ROOT_DIR, 'assets', 'pdf');

function shortUrl(url) {
    return String(url).replace(/^https?:\/\/(?:www\.)?/, '').replace(/\/+$/, '');
}

function renderPdfHtml(data, variant, fontBase64) {
    const { profile } = data;
    const workAuth = profile.availability?.workAuthorisation;
    const workAuthPart = workAuth ? ` | ${escapeHtml(workAuth)}` : '';
    const skillById = new Map(data.skills.map((s) => [s.id, s]));
    const caseById = new Map(data.caseStudies.map((c) => [c.id, c]));
    const repoByName = new Map(data.githubProjects.map((r) => [r.name, r]));

    const roles = variant.includeCompactRoles
        ? data.experience
        : data.experience.filter((r) => !r.compact);

    const isFull = variant.slug === 'full';
    const fontCss = fontBase64
        ? `@font-face { font-family: "Inter"; src: url("data:font/woff2;base64,${fontBase64}") format("woff2"); font-weight: 100 900; font-style: normal; }`
        : '';

    const skillsRows = variant.skillCategoryOrder
        .map((id) => skillById.get(id))
        .filter(Boolean)
        .map((cat) => `<p class="skill-row"><strong>${escapeHtml(cat.title)}:</strong> ${escapeHtml(cat.items.map((i) => i.name).join(', '))}</p>`)
        .join('\n');

    const rolesHtml = roles.map((role) => {
        const respList = isFull && role.compact
            ? `<p class="summary-line">${escapeHtml(role.summary)} ${escapeHtml(role.responsibilities.join(' '))}</p>`
            : `<ul class="bullets">${role.responsibilities.map((r) => `<li>${escapeHtml(r)}</li>`).join('')}</ul>`;
        const techLine = role.projectTechnologies?.length
            ? `<p class="tech-line"><strong>Technologies:</strong> ${escapeHtml(role.projectTechnologies.join(', '))}${role.additionalTechnologies?.length ? `; Additional: ${escapeHtml(role.additionalTechnologies.join(', '))}` : ''}</p>`
            : '';

        return `<article class="entry">
  <div class="entry-head">
    <h3>${escapeHtml(role.role)} — ${escapeHtml(role.company)}</h3>
    <span class="period">${escapeHtml(role.period)}</span>
  </div>
  <p class="meta">${escapeHtml(role.location)}${role.companyNote ? ` (${escapeHtml(role.companyNote)})` : ''}</p>
  ${!role.compact ? `<p class="summary-line">${escapeHtml(role.summary)}</p>` : ''}
  ${respList}
  ${techLine}
</article>`;
    }).join('\n');

    const casesHtml = variant.caseStudyIds
        .map((id) => caseById.get(id))
        .filter(Boolean)
        .map((cs) => `<article class="entry">
  <div class="entry-head">
    <h3>${escapeHtml(cs.title)}</h3>
    <span class="period">${escapeHtml(cs.scope)}</span>
  </div>
  <p class="summary-line"><strong>Problem &amp; Architecture:</strong> ${escapeHtml(cs.problem)} ${escapeHtml(cs.architecture)}</p>
  <p class="tech-line"><strong>Key Decisions &amp; Stack:</strong> ${escapeHtml(cs.decisions[0])} (${escapeHtml(cs.stack.join(', '))})</p>
</article>`).join('\n');

    const reposHtml = variant.githubProjectNames
        .map((name) => repoByName.get(name))
        .filter(Boolean)
        .map((r) => `<li><a href="${escapeHtml(r.url)}">${escapeHtml(r.name)}</a> (${escapeHtml(r.language)}): ${escapeHtml(r.description)}</li>`)
        .join('\n');

    const eduLine = data.education
        .map((e) => `${escapeHtml(e.degree)} — ${escapeHtml(e.institution)} (${escapeHtml(e.period)})`)
        .join('; ');
    const langLine = data.languages.map((l) => `${escapeHtml(l.name)} (${escapeHtml(l.level)})`).join(', ');

    return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${escapeHtml(profile.name)} — ${escapeHtml(variant.roleTitle)}</title>
<style>
  ${fontCss}
  @page { size: A4; margin: 10mm 12.5mm; }
  * { box-sizing: border-box; }
  body {
    margin: 0;
    color: #0f172a;
    background: #ffffff;
    font-family: "Inter", Arial, Helvetica, sans-serif;
    font-size: ${isFull ? '9.0pt' : '9.3pt'};
    line-height: 1.37;
  }
  a { color: #0f5257; text-decoration: none; }
  header { border-bottom: 1.5pt solid #0f766e; padding-bottom: 5pt; margin-bottom: 6.5pt; }
  h1 { margin: 0 0 1.5pt; font-size: 16.5pt; font-weight: 800; letter-spacing: -0.02em; }
  .role-line { margin: 0 0 3pt; font-size: 10.2pt; font-weight: 700; color: #0f766e; }
  .contact-line { margin: 0; font-size: 8.6pt; color: #334155; }
  section { margin-bottom: 6.5pt; }
  h2 {
    margin: 0 0 3.5pt;
    padding-bottom: 1pt;
    border-bottom: 0.75pt solid #cbd5e1;
    font-size: 9.5pt;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.04em;
    color: #0f172a;
    break-after: avoid;
  }
  p { margin: 0 0 3pt; }
  .entry { margin-bottom: 5.5pt; break-inside: avoid; }
  .entry-head { display: flex; justify-content: space-between; align-items: baseline; gap: 8pt; }
  h3 { margin: 0; font-size: 9.2pt; font-weight: 700; color: #0f172a; }
  .period { font-size: 8.5pt; font-weight: 600; color: #334155; white-space: nowrap; }
  .meta { font-size: 8.5pt; color: #475569; margin-bottom: 2pt; }
  .summary-line { color: #1e293b; }
  .tech-line, .skill-row { font-size: 8.6pt; color: #1e293b; margin-bottom: 2pt; }
  .bullets { margin: 1.5pt 0 2.5pt; padding-left: 12pt; }
  .bullets li { margin-bottom: 1.4pt; color: #1e293b; }
</style>
</head>
<body>
<header>
  <h1>${escapeHtml(profile.name)}</h1>
  <p class="role-line">${escapeHtml(variant.roleTitle)}</p>
  <p class="contact-line">
    ${escapeHtml(profile.location)}${workAuthPart} |
    <a href="mailto:${escapeHtml(profile.contact.email)}">${escapeHtml(profile.contact.email)}</a> |
    <a href="${escapeHtml(profile.contact.github)}">${escapeHtml(shortUrl(profile.contact.github))}</a> |
    <a href="${escapeHtml(data.site.baseUrl)}/">${escapeHtml(shortUrl(data.site.baseUrl))}</a> |
    <a href="${escapeHtml(profile.contact.linkedin)}">${escapeHtml(shortUrl(profile.contact.linkedin))}</a>
  </p>
</header>

<section>
  <h2>Summary</h2>
  <p class="summary-line">${escapeHtml(variant.summary)}</p>
</section>

<section>
  <h2>Professional Experience</h2>
  ${rolesHtml}
</section>

<section>
  <h2>Technical Skills</h2>
  ${skillsRows}
</section>

<section>
  <h2>Selected Engineering Projects</h2>
  ${casesHtml}
</section>

<section>
  <h2>Open-Source Highlights</h2>
  <ul class="bullets">${reposHtml}</ul>
</section>

<section>
  <h2>Education &amp; Languages</h2>
  <p><strong>Education:</strong> ${eduLine}</p>
  <p><strong>Languages:</strong> ${langLine}</p>
</section>
</body>
</html>`;
}

async function main({
    rootDir = ROOT_DIR,
    pdfDir = path.join(rootDir, 'assets', 'pdf'),
    data = loadCvData(rootDir),
    launch = launchChromium,
    logger = console,
} = {}) {
    fs.mkdirSync(pdfDir, { recursive: true });

    const fontPath = path.join(rootDir, 'assets', 'fonts', 'inter-latin-wght-normal.woff2');
    const fontBase64 = fs.existsSync(fontPath) ? fs.readFileSync(fontPath).toString('base64') : '';

    const browser = await launch();
    try {
        const context = await browser.newContext();
        const page = await context.newPage();

        for (const variant of data.variants) {
            const html = renderPdfHtml(data, variant, fontBase64);
            await page.setContent(html, { waitUntil: 'load' });
            const outPath = path.join(pdfDir, variant.pdfFilename);
            await page.pdf({
                path: outPath,
                format: 'A4',
                printBackground: true,
                preferCSSPageSize: true,
            });
            logger.log(`Generated ${variant.pdfFilename}`);
        }

        // Rasterize og-preview.png (1200x630)
        const ogSvgPath = path.join(rootDir, 'assets', 'images', 'og-preview.svg');
        if (fs.existsSync(ogSvgPath)) {
            const ogSvg = fs.readFileSync(ogSvgPath, 'utf8');
            await page.setViewportSize({ width: 1200, height: 630 });
            await page.setContent(`<!DOCTYPE html><html><body style="margin:0;padding:0;overflow:hidden;">${ogSvg}</body></html>`, { waitUntil: 'load' });
            await page.screenshot({ path: path.join(rootDir, 'assets', 'images', 'og-preview.png') });
            logger.log('Generated assets/images/og-preview.png');
        }
    } finally {
        await browser.close();
    }
}

function runCliMain({ run = main, logger = console, exit = process.exit } = {}) {
    return run().catch((err) => {
        logger.error(err);
        exit(1);
    });
}

if (require.main === module) runCliMain();

module.exports = {
    renderPdfHtml,
    main,
    runCliMain,
};
