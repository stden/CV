const { escapeHtml, relPrefix } = require('./utils');
const { getLangMeta, getUiStrings, buildLanguageLinks, buildAlternateUrls } = require('./i18n');

const NAV_ITEMS = [
    { id: 'overview', label: 'Overview' },
    { id: 'experience', label: 'Experience' },
    { id: 'projects', label: 'Projects' },
    { id: 'skills', label: 'Skills' },
    { id: 'architecture', label: 'Architecture' },
    { id: 'education', label: 'Education' },
    { id: 'contact', label: 'Contact' },
];

const THEME_INIT_SCRIPT = `(function(){try{var t=localStorage.getItem('cv-theme');if(!t&&window.matchMedia&&window.matchMedia('(prefers-color-scheme:dark)').matches){t='dark';}if(t==='dark'){document.documentElement.dataset.theme='dark';}}catch(_){}})();`;

function renderHeader(data, { depth = 0, lang = 'en', localeDepth = depth, pagePath = 'index.html', downloadHref = null } = {}) {
    const assetPrefix = relPrefix(depth);
    const localePrefix = relPrefix(localeDepth);
    const homeHref = `${localePrefix}index.html`;
    const pdfHref = downloadHref || `${assetPrefix}assets/pdf/Denis-Stepulenok-Senior-Java-Engineer.pdf`;
    const ui = getUiStrings(lang);

    const navLinks = NAV_ITEMS.map(
        (item) => `        <li><a href="${homeHref}#${item.id}">${escapeHtml(ui.nav[item.id])}</a></li>`
    ).join('\n');

    const mobileLinks = NAV_ITEMS.map(
        (item) => `      <li><a href="${homeHref}#${item.id}">${escapeHtml(ui.nav[item.id])}</a></li>`
    ).join('\n');

    const langLinksHtml = buildLanguageLinks({ depth, lang, pagePath })
        .map((item) => {
            const currentAttr = item.active ? ' aria-current="true"' : '';
            return `        <a class="lang-btn" href="${escapeHtml(item.href)}" hreflang="${escapeHtml(item.hreflang)}" data-lang-link="${escapeHtml(item.code)}" aria-label="${escapeHtml(item.label)} — ${escapeHtml(item.nativeName)}"${currentAttr}>${escapeHtml(item.label)}</a>`;
        })
        .join('\n');

    return `<a class="skip-link" href="#main-content">${escapeHtml(ui.skipLink)}</a>
<header class="site-header">
  <div class="container header-inner">
    <a class="brand" href="${homeHref}">
      <span class="brand-mark" aria-hidden="true">DS</span>
      <span>${escapeHtml(data.profile.name)}</span>
    </a>
    <nav aria-label="${escapeHtml(ui.primaryNavAria)}">
      <ul class="nav-links">
${navLinks}
      </ul>
    </nav>
    <div class="header-actions">
      <div class="lang-switcher" role="group" aria-label="${escapeHtml(ui.langSwitcherAria)}">
${langLinksHtml}
      </div>
      <button type="button" class="icon-btn" id="theme-toggle" aria-pressed="false" aria-label="${escapeHtml(ui.themeToDarkAria)}" data-label-dark="${escapeHtml(ui.themeDark)}" data-label-light="${escapeHtml(ui.themeLight)}" data-aria-dark="${escapeHtml(ui.themeToDarkAria)}" data-aria-light="${escapeHtml(ui.themeToLightAria)}">
        <span class="theme-label">${escapeHtml(ui.themeDark)}</span>
      </button>
      <a class="btn btn-primary btn-sm header-cv-btn" href="${escapeHtml(pdfHref)}" download>${escapeHtml(ui.downloadCv)}</a>
      <button type="button" class="icon-btn nav-toggle" id="nav-toggle" aria-expanded="false" aria-controls="mobile-drawer" aria-label="${escapeHtml(ui.menuAria)}">
        ${escapeHtml(ui.menu)}
      </button>
    </div>
  </div>
  <div id="mobile-drawer" class="mobile-drawer" hidden>
    <ul>
${mobileLinks}
      <li><a href="${escapeHtml(pdfHref)}" download>${escapeHtml(ui.downloadCvPdf)}</a></li>
    </ul>
  </div>
</header>`;
}

function renderFooter(data, { depth = 0, lang = 'en', localeDepth = depth } = {}) {
    const localePrefix = relPrefix(localeDepth);
    const ui = getUiStrings(lang);
    return `<footer class="site-footer">
  <div class="container footer-inner">
    <p>&copy; ${new Date().getFullYear()} ${escapeHtml(data.profile.name)} &middot; ${escapeHtml(data.profile.location)}</p>
    <div class="footer-links">
      <a href="${localePrefix}index.html">${escapeHtml(ui.footerPortfolio)}</a>
      <a href="${localePrefix}cv/index.html">${escapeHtml(ui.footerTargetedCvs)}</a>
      <a href="${escapeHtml(ui.consultingUrl)}" target="_blank" rel="noopener noreferrer">${escapeHtml(ui.footerConsulting)}</a>
      <a href="${escapeHtml(data.profile.contact.github)}" target="_blank" rel="noopener noreferrer">GitHub</a>
      <a href="${escapeHtml(data.profile.contact.linkedin)}" target="_blank" rel="noopener noreferrer">LinkedIn</a>
      <a href="mailto:${escapeHtml(data.profile.contact.email)}">${escapeHtml(ui.footerEmail)}</a>
    </div>
  </div>
</footer>`;
}

function renderDocument(data, options) {
    const {
        depth = 0,
        lang = 'en',
        localeDepth = depth,
        pagePath = 'index.html',
        title,
        description,
        canonicalPath = '',
        ogType = 'website',
        jsonLd = null,
        downloadHref = null,
        bodyHtml,
    } = options;

    const prefix = relPrefix(depth);
    const langMeta = getLangMeta(lang);
    const canonicalUrl = canonicalPath
        ? `${data.site.baseUrl}/${canonicalPath}`
        : `${data.site.baseUrl}/`;
    const ogImageUrl = `${data.site.baseUrl}/assets/images/og-preview.png`;

    const alternateLinks = buildAlternateUrls(data.site.baseUrl, pagePath)
        .map((alt) => `\n  <link rel="alternate" hreflang="${escapeHtml(alt.hreflang)}" href="${escapeHtml(alt.href)}">`)
        .join('');

    const jsonLdBlock = jsonLd
        ? `\n  <script type="application/ld+json">${JSON.stringify(jsonLd)}</script>`
        : '';

    return `<!DOCTYPE html>
<html lang="${escapeHtml(langMeta.htmlLang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>${escapeHtml(title)}</title>
  <meta name="description" content="${escapeHtml(description)}">
  <meta name="author" content="${escapeHtml(data.profile.name)}">
  <link rel="canonical" href="${escapeHtml(canonicalUrl)}">${alternateLinks}
  <meta property="og:type" content="${escapeHtml(ogType)}">
  <meta property="og:title" content="${escapeHtml(title)}">
  <meta property="og:description" content="${escapeHtml(description)}">
  <meta property="og:url" content="${escapeHtml(canonicalUrl)}">
  <meta property="og:image" content="${escapeHtml(ogImageUrl)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${escapeHtml(title)}">
  <meta name="twitter:description" content="${escapeHtml(description)}">
  <meta name="twitter:image" content="${escapeHtml(ogImageUrl)}">
  <link rel="icon" href="${prefix}favicon.ico">
  <link rel="preload" href="${prefix}assets/fonts/inter-latin-wght-normal.woff2" as="font" type="font/woff2" crossorigin>
  <link rel="stylesheet" href="${prefix}assets/css/style.css">
  <script>${THEME_INIT_SCRIPT}</script>${jsonLdBlock}
</head>
<body>
${renderHeader(data, { depth, lang, localeDepth, pagePath, downloadHref })}
<main id="main-content">
${bodyHtml}
</main>
${renderFooter(data, { lang, localeDepth })}
<script src="${prefix}assets/js/main.js" defer></script>
</body>
</html>
`;
}

module.exports = {
    NAV_ITEMS,
    THEME_INIT_SCRIPT,
    renderHeader,
    renderFooter,
    renderDocument,
};
