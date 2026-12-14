# Denis Stepulenok — Engineering Portfolio & Data-Driven CV

Static engineering portfolio, independent architecture showcase, technology notes, and automated ATS-friendly PDF resume generator for **Denis Stepulenok** (`Senior Software Engineer | Java, Distributed Systems & AI Engineering`).

- **Production site:** https://stden.github.io/CV/
- **Repository:** https://github.com/stden/CV

## Confidentiality & NDA Policy

- Employer experience is presented strictly at a high-level competency and responsibility level—no internal project names, proprietary architectures, internal endpoints, hostnames, IP addresses, metrics, or credentials are published.
- All architecture diagrams and case studies are strictly based on independent personal projects, public open-source libraries, or educational reference patterns, each explicitly labelled with its origin.
- Every HTML page, SVG diagram, image (`photo.jpg`), CSS/JS asset, and generated PDF is verified automatically by `npm run check:confidentiality` (`scripts/check-confidentiality.js`).
- To check against private employer terms without committing them publicly, place one term per line in `.confidential-denylist` (gitignored) or configure the `CONFIDENTIAL_DENYLIST` secret in GitHub Actions.

## Lint and benchmark commands

Run `npm run lint` to validate JavaScript, CSS, generated HTML, the Academy, and localized JSON data. Each check can also run individually with `lint:js`, `lint:css`, `lint:html`, or `lint:data`.

Run `npm run bench` to time locale loading, static generators, link checks, and confidentiality scanning. The benchmark builds in a temporary directory and reports raw and compressed asset sizes. Use `npm run bench:check` to enforce timing and size budgets. Append `-- --iterations 2` for a shorter run, `--include-pdfs` to time Chromium PDF generation, or `--artifact-root _site` to measure a staged Pages artifact. To compare runs, save a report with `--save .benchmarks/base.json` and pass `--compare .benchmarks/base.json` on a later run. Use `--json` for machine-readable output.

## Architecture & Design Decisions

1. **Zero-Framework Static Generation (`data/cv.json` -> HTML + SVG + PDF):**
   - Single JSON source of truth (`data/cv.json`) drives `index.html`, 7 targeted CV web pages (`cv/*.html`), 20 technology detail pages (`tech/*.html`), 4 independent/educational architecture SVGs (`assets/images/projects/*.svg`), `sitemap.xml`, `robots.txt`, and 7 ATS-friendly A4 PDF resumes (`assets/pdf/*.pdf`).
2. **GitHub Pages `/CV/` Subpath Compatibility:**
   - All HTML/CSS asset and page references use strictly relative paths (`assets/...`, `../assets/...`, `tech/...`).
   - Local preview and Playwright tests mount the site under `/CV/` on local port `4174` (`scripts/serve-subpath.js`).
3. **Performance & Accessibility:**
   - Self-hosted variable `Inter` font (`assets/fonts/inter-latin-wght-normal.woff2`), light/dark theme toggle, keyboard-accessible interactive SVG diagrams, and full usability without JavaScript.
4. **ATS-Friendly Single-Column PDF Resumes:**
   - Generated reproducibly via headless Chromium / Playwright (`scripts/build-pdfs.js`) with selectable text, clickable links, standard ATS headings, and zero skill-percentage bars.

## Portfolio domain model

The [CVDSL specification](domain/portfolio.cvdsl) records how skills, projects, diagrams, and CV variants relate to the canonical portfolio data. After editing `data/cv.json`, run `npm run dsl:sync` to regenerate the specification and `npm run dsl:check` to verify it. The [domain model guide](docs/DOMAIN_MODEL.md) documents the declarations, routes, and validation rules.

## Commands

```bash
npm ci                     # Install dependencies
npm run build              # Build SVG diagrams, tech pages, and HTML site
npm run build:pdfs         # Generate all 7 ATS-friendly PDFs + og-preview.png
npm run build:all          # Run build + build:pdfs
npm run check:confidentiality  # Verify NDA, URL allowlist, secret/PII, and EXIF/SVG rules
npm test                   # Rebuild static site, run static + PDF + confidentiality checks
npm run test:e2e           # Run Playwright E2E + Axe accessibility tests
npm run audit:lighthouse   # Run Lighthouse mobile & desktop audits on /CV/
npm run preview            # Serve locally on port 4174 under /CV/
```
