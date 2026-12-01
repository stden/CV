const { localeCodes } = require('./i18n');

const PROVENANCE_BY_ORIGIN = new Map([
    ['personal', 'independent-personal'],
    ['open-source', 'authorised-open-source'],
    ['educational-example', 'independent-educational'],
]);

const VALID_TIERS = new Set(['core', 'additional', 'personal', 'familiarity']);
const VALID_EVIDENCE_KINDS = new Set(['employment', 'public-repository', 'independent', 'listed']);
const VALID_ALIGNMENTS = new Set(['primary-target', 'related-role', 'independent-project-fit']);
const ID_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

class CvdslSyntaxError extends Error {
    constructor(message, line, col) {
        super(`CVDSL syntax error at line ${line}, col ${col}: ${message}`);
        this.name = 'CvdslSyntaxError';
        this.line = line;
        this.col = col;
    }
}

class CvdslValidationError extends Error {
    constructor(issues) {
        super(`CVDSL validation failed (${issues.length} issue(s)):\n- ${issues.join('\n- ')}`);
        this.name = 'CvdslValidationError';
        this.issues = Object.freeze([...issues]);
    }
}

function tokenize(source) {
    if (typeof source !== 'string') {
        throw new TypeError('CVDSL source must be a string');
    }
    const tokens = [];
    let i = 0;
    let line = 1;
    let col = 1;

    const advance = (count = 1) => {
        for (let k = 0; k < count; k++) {
            if (source[i] === '\n') {
                line++;
                col = 1;
            } else {
                col++;
            }
            i++;
        }
    };

    while (i < source.length) {
        const ch = source[i];
        if (/\s/.test(ch)) {
            advance();
            continue;
        }
        if (ch === '#') {
            while (i < source.length && source[i] !== '\n') advance();
            continue;
        }
        if (ch === '{') {
            tokens.push({ type: 'LBRACE', value: '{', line, col });
            advance();
            continue;
        }
        if (ch === '}') {
            tokens.push({ type: 'RBRACE', value: '}', line, col });
            advance();
            continue;
        }
        if (ch === '[') {
            tokens.push({ type: 'LBRACKET', value: '[', line, col });
            advance();
            continue;
        }
        if (ch === ']') {
            tokens.push({ type: 'RBRACKET', value: ']', line, col });
            advance();
            continue;
        }
        if (ch === ',') {
            tokens.push({ type: 'COMMA', value: ',', line, col });
            advance();
            continue;
        }
        if (ch === '"') {
            const startLine = line;
            const startCol = col;
            advance();
            let str = '';
            let closed = false;
            while (i < source.length) {
                const cur = source[i];
                if (cur === '"') {
                    advance();
                    closed = true;
                    break;
                }
                if (cur === '\\') {
                    advance();
                    if (i >= source.length) {
                        throw new CvdslSyntaxError('Unterminated escape sequence in string literal', startLine, startCol);
                    }
                    const esc = source[i];
                    const map = { '"': '"', '\\': '\\', n: '\n', r: '\r', t: '\t' };
                    str += map[esc] ?? esc;
                    advance();
                } else {
                    str += cur;
                    advance();
                }
            }
            if (!closed) {
                throw new CvdslSyntaxError('Unterminated string literal', startLine, startCol);
            }
            tokens.push({ type: 'STRING', value: str, line: startLine, col: startCol });
            continue;
        }

        const startLine = line;
        const startCol = col;
        let word = '';
        while (i < source.length && !/[\s{}[\],#"]/.test(source[i])) {
            word += source[i];
            advance();
        }
        if (word === 'true' || word === 'false') {
            tokens.push({ type: 'BOOL', value: word === 'true', line: startLine, col: startCol });
        } else if (/^-?\d+$/.test(word)) {
            tokens.push({ type: 'NUMBER', value: Number.parseInt(word, 10), line: startLine, col: startCol });
        } else if (/^\d+x\d+$/.test(word)) {
            const [width, height] = word.split('x').map((n) => Number.parseInt(n, 10));
            tokens.push({ type: 'DIM', value: { width, height }, line: startLine, col: startCol });
        } else {
            tokens.push({ type: 'WORD', value: word, line: startLine, col: startCol });
        }
    }

    tokens.push({ type: 'EOF', value: '', line, col });
    return tokens;
}

function parseDsl(source) {
    const tokens = tokenize(source);
    let pos = 0;

    const peek = () => tokens[pos];
    const consume = () => tokens[pos++];

    function parseList() {
        const start = consume(); // LBRACKET
        const items = [];
        while (peek().type !== 'RBRACKET') {
            const cur = peek();
            if (cur.type === 'EOF') {
                throw new CvdslSyntaxError('Unterminated list literal', start.line, start.col);
            }
            items.push(consume().value);
            if (peek().type === 'COMMA') consume();
        }
        consume(); // RBRACKET
        return items;
    }

    function parseStatement() {
        const head = consume();
        if (head.type !== 'WORD') {
            throw new CvdslSyntaxError(`Expected declaration or property keyword, got "${head.value}"`, head.line, head.col);
        }
        const args = [];
        let body = null;

        while (true) {
            const next = peek();
            if (next.type === 'EOF' || next.type === 'RBRACE') break;
            if (next.type === 'LBRACE') {
                body = parseBlock();
                break;
            }
            if (next.type === 'WORD' && next.line > head.line && body === null) {
                break;
            }
            if (next.type === 'LBRACKET') {
                args.push(parseList());
            } else {
                args.push(consume().value);
            }
        }

        return {
            keyword: head.value,
            line: head.line,
            col: head.col,
            args,
            body,
        };
    }

    function parseBlock() {
        const open = consume(); // LBRACE
        const statements = [];
        while (peek().type !== 'RBRACE') {
            if (peek().type === 'EOF') {
                throw new CvdslSyntaxError('Unterminated block "{"', open.line, open.col);
            }
            statements.push(parseStatement());
        }
        consume(); // RBRACE
        return statements;
    }

    const statements = [];
    while (peek().type !== 'EOF') {
        statements.push(parseStatement());
    }
    return statements;
}

function propMap(statements, allowedMultiples = new Set()) {
    const map = new Map();
    const multi = new Map();
    for (const stmt of statements || []) {
        if (allowedMultiples.has(stmt.keyword)) {
            if (!multi.has(stmt.keyword)) multi.set(stmt.keyword, []);
            multi.get(stmt.keyword).push(stmt);
        } else {
            if (map.has(stmt.keyword)) {
                throw new CvdslSyntaxError(`Duplicate property "${stmt.keyword}"`, stmt.line, stmt.col);
            }
            map.set(stmt.keyword, stmt);
        }
    }
    return { map, multi };
}

function scalarArg(map, key, fallback = null) {
    const stmt = map.get(key);
    if (!stmt || stmt.args.length === 0) return fallback;
    return stmt.args[0];
}

function listArg(map, key) {
    const stmt = map.get(key);
    if (!stmt || stmt.args.length === 0) return [];
    const first = stmt.args[0];
    return Array.isArray(first) ? first : stmt.args;
}

function lowerPortfolio(stmt) {
    const { map } = propMap(stmt.body);
    return {
        id: stmt.args[0] || 'main',
        baseUrl: scalarArg(map, 'base_url', ''),
        repoUrl: scalarArg(map, 'repo_url', ''),
        canonicalLocale: scalarArg(map, 'canonical_locale', 'en'),
        locales: listArg(map, 'locales'),
        revision: scalarArg(map, 'revision', ''),
        title: scalarArg(map, 'title', ''),
    };
}

function lowerCandidate(stmt) {
    const { map } = propMap(stmt.body);
    const photoStmt = map.get('photo');
    const contactStmt = map.get('contact');
    const { map: contactMap } = contactStmt?.body ? propMap(contactStmt.body) : { map: new Map() };
    return {
        name: stmt.args[0] || '',
        title: scalarArg(map, 'title', ''),
        location: scalarArg(map, 'location', ''),
        photo: photoStmt ? {
            path: photoStmt.args[0] || '',
            width: photoStmt.args[1]?.width ?? null,
            height: photoStmt.args[1]?.height ?? null,
        } : null,
        openToWork: scalarArg(map, 'open_to_work', false),
        coreBadges: listArg(map, 'core_badges'),
        contact: {
            email: scalarArg(contactMap, 'email', ''),
            github: scalarArg(contactMap, 'github', ''),
            linkedin: scalarArg(contactMap, 'linkedin', ''),
            telegram: scalarArg(contactMap, 'telegram', ''),
        },
    };
}

function lowerExperience(stmt) {
    const { map } = propMap(stmt.body);
    return {
        id: stmt.args[0] || '',
        company: scalarArg(map, 'company', ''),
        role: scalarArg(map, 'role', ''),
        period: scalarArg(map, 'period', ''),
        location: scalarArg(map, 'location', ''),
        compact: Boolean(scalarArg(map, 'compact', false)),
        primaryTech: listArg(map, 'primary_tech'),
        additionalTech: listArg(map, 'additional_tech'),
        verifiedAchievements: scalarArg(map, 'verified_achievements', 0),
    };
}

function lowerSkill(stmt) {
    // skill <id> in <group_id> { ... }
    if (stmt.args.length < 3 || stmt.args[1] !== 'in') {
        throw new CvdslSyntaxError('Expected "skill <id> in <group_id> { ... }"', stmt.line, stmt.col);
    }
    const { map, multi } = propMap(stmt.body, new Set(['evidence']));
    const evidence = (multi.get('evidence') || []).map((ev) => ({
        kind: ev.args[0] || '',
        ref: ev.args[1] || '',
    }));
    return {
        id: stmt.args[0],
        groupId: stmt.args[2],
        name: scalarArg(map, 'name', ''),
        tier: scalarArg(map, 'tier', ''),
        techSlug: scalarArg(map, 'tech_slug', null),
        synonyms: listArg(map, 'synonyms'),
        evidence,
    };
}

function lowerProject(stmt) {
    const { map } = propMap(stmt.body);
    return {
        name: stmt.args[0] || '',
        language: scalarArg(map, 'language', ''),
        secondaryLanguages: listArg(map, 'secondary_languages'),
        url: scalarArg(map, 'url', ''),
        sourcePath: scalarArg(map, 'source_path', null),
        docsUrl: scalarArg(map, 'docs_url', null),
        testsUrl: scalarArg(map, 'tests_url', null),
        ciWorkflow: scalarArg(map, 'ci_workflow', null),
        topics: listArg(map, 'topics'),
    };
}

function lowerCaseStudy(stmt) {
    const { map } = propMap(stmt.body);
    const provStmt = map.get('provenance');
    return {
        id: stmt.args[0] || '',
        title: scalarArg(map, 'title', ''),
        origin: scalarArg(map, 'origin', ''),
        provenance: provStmt ? {
            kind: provStmt.args[0] || '',
            sourceUrl: provStmt.args[1] || null,
        } : null,
        diagramSlug: scalarArg(map, 'diagram', null),
        stack: listArg(map, 'stack'),
    };
}

function lowerDiagram(stmt) {
    const { map } = propMap(stmt.body);
    const provStmt = map.get('provenance');
    return {
        slug: stmt.args[0] || '',
        title: scalarArg(map, 'title', ''),
        origin: scalarArg(map, 'origin', ''),
        provenanceKind: provStmt?.args[0] || '',
        nodesCount: scalarArg(map, 'nodes_count', 0),
    };
}

function lowerTechnology(stmt) {
    const { map } = propMap(stmt.body);
    return {
        slug: stmt.args[0] || '',
        title: scalarArg(map, 'title', ''),
        logo: Boolean(scalarArg(map, 'logo', false)),
        icon: scalarArg(map, 'icon', null),
        official: scalarArg(map, 'official', null),
    };
}

function lowerRoleAlignment(stmt) {
    const { map } = propMap(stmt.body);
    return {
        id: stmt.args[0] || '',
        title: scalarArg(map, 'title', ''),
        alignment: scalarArg(map, 'alignment', ''),
        competencies: listArg(map, 'competencies'),
        limitations: listArg(map, 'limitations'),
        requiresConfirmation: listArg(map, 'requires_confirmation'),
    };
}

function lowerVariant(stmt) {
    const { map } = propMap(stmt.body);
    return {
        slug: stmt.args[0] || '',
        shortLabel: scalarArg(map, 'short_label', ''),
        roleTitle: scalarArg(map, 'role_title', ''),
        pdfFilename: scalarArg(map, 'pdf', ''),
        expectedPages: scalarArg(map, 'expected_pages', 0),
        includeCompactRoles: Boolean(scalarArg(map, 'include_compact_roles', false)),
        categories: listArg(map, 'categories'),
        skills: listArg(map, 'skills'),
        cases: listArg(map, 'cases'),
        projects: listArg(map, 'projects'),
    };
}

function lowerArticle(stmt) {
    const { map } = propMap(stmt.body);
    return {
        slug: stmt.args[0] || '',
        title: scalarArg(map, 'title', ''),
        topic: scalarArg(map, 'topic', ''),
        published: scalarArg(map, 'published', ''),
        revised: scalarArg(map, 'revised', ''),
        relatedRoute: scalarArg(map, 'related_route', null),
    };
}

function lowerPublicPolicy(stmt) {
    const { map, multi } = propMap(stmt.body, new Set(['case_repo']));
    const caseRepositoryNames = {};
    for (const cr of multi.get('case_repo') || []) {
        if (cr.args.length >= 2) {
            caseRepositoryNames[cr.args[0]] = cr.args[1];
        }
    }
    return {
        allowLocales: listArg(map, 'allow_locales'),
        employmentIds: listArg(map, 'employment_ids'),
        projectNames: listArg(map, 'project_names'),
        skillIds: listArg(map, 'skill_ids'),
        requireProvenance: listArg(map, 'require_provenance'),
        caseRepositoryNames,
    };
}

function validateDomainModel(ir) {
    const issues = [];

    if (!ir.portfolio) issues.push('Missing top-level portfolio declaration');
    else {
        if (!/^https:\/\/[a-z0-9.-]+/i.test(ir.portfolio.baseUrl)) {
            issues.push(`Invalid portfolio.base_url: "${ir.portfolio.baseUrl}"`);
        }
        if (!DATE_PATTERN.test(ir.portfolio.revision)) {
            issues.push(`Invalid portfolio.revision date: "${ir.portfolio.revision}"`);
        }
    }

    if (!ir.candidate) issues.push('Missing top-level candidate declaration');
    else {
        if (typeof ir.candidate.openToWork !== 'boolean') {
            issues.push('candidate.open_to_work must be boolean');
        }
        if (!ir.candidate.name) issues.push('candidate name must not be empty');
    }

    const uniqueCheck = (list, key, label) => {
        const set = new Set();
        for (const item of list) {
            const val = item[key];
            if (!val) {
                issues.push(`${label} entry has empty ${key}`);
                continue;
            }
            if (set.has(val)) issues.push(`Duplicate ${label} identifier: "${val}"`);
            set.add(val);
        }
        return set;
    };

    const experienceIds = uniqueCheck(ir.experiences, 'id', 'experience');
    const skillGroupIds = uniqueCheck(ir.skillGroups, 'id', 'skill_group');
    const skillIds = uniqueCheck(ir.skills, 'id', 'skill');
    const projectNames = uniqueCheck(ir.projects, 'name', 'project');
    const caseIds = uniqueCheck(ir.caseStudies, 'id', 'case_study');
    const diagramSlugs = uniqueCheck(ir.diagrams, 'slug', 'diagram');
    const techSlugs = uniqueCheck(ir.technologies, 'slug', 'technology');
    uniqueCheck(ir.roleAlignments, 'id', 'role_alignment');
    uniqueCheck(ir.variants, 'slug', 'variant');
    uniqueCheck(ir.articles, 'slug', 'article');

    for (const skill of ir.skills) {
        if (!ID_PATTERN.test(skill.id)) issues.push(`Invalid skill id format "${skill.id}"`);
        if (!skillGroupIds.has(skill.groupId)) {
            issues.push(`Skill "${skill.id}" references unknown skill_group "${skill.groupId}"`);
        }
        if (!VALID_TIERS.has(skill.tier)) {
            issues.push(`Skill "${skill.id}" has invalid tier "${skill.tier}"`);
        }
        if (skill.techSlug && !techSlugs.has(skill.techSlug)) {
            issues.push(`Skill "${skill.id}" references unknown technology "${skill.techSlug}"`);
        }
        if (skill.evidence.length === 0) {
            issues.push(`Skill "${skill.id}" must declare at least one evidence relation`);
        }
        for (const ev of skill.evidence) {
            if (!VALID_EVIDENCE_KINDS.has(ev.kind)) {
                issues.push(`Skill "${skill.id}" has invalid evidence kind "${ev.kind}"`);
            } else if (ev.kind === 'employment' && !experienceIds.has(ev.ref)) {
                issues.push(`Skill "${skill.id}" references unknown experience "${ev.ref}"`);
            } else if (ev.kind === 'independent' && !caseIds.has(ev.ref)) {
                issues.push(`Skill "${skill.id}" references unknown case_study "${ev.ref}"`);
            }
        }
    }

    for (const cs of ir.caseStudies) {
        const expectedProv = PROVENANCE_BY_ORIGIN.get(cs.origin);
        if (!expectedProv) {
            issues.push(`case_study "${cs.id}" has invalid origin "${cs.origin}"`);
        } else if (cs.provenance?.kind !== expectedProv) {
            issues.push(`case_study "${cs.id}" provenance kind "${cs.provenance?.kind}" violates origin "${cs.origin}"`);
        }
        if (cs.diagramSlug && !diagramSlugs.has(cs.diagramSlug)) {
            issues.push(`case_study "${cs.id}" references unknown diagram "${cs.diagramSlug}"`);
        }
    }

    for (const diag of ir.diagrams) {
        const expectedProv = PROVENANCE_BY_ORIGIN.get(diag.origin);
        if (!expectedProv) {
            issues.push(`diagram "${diag.slug}" has invalid origin "${diag.origin}"`);
        } else if (diag.provenanceKind !== expectedProv) {
            issues.push(`diagram "${diag.slug}" provenance "${diag.provenanceKind}" violates origin "${diag.origin}"`);
        }
    }

    for (const tech of ir.technologies) {
        if (!tech.logo && !tech.icon) {
            issues.push(`technology "${tech.slug}" must specify either logo true or icon`);
        }
    }

    for (const ra of ir.roleAlignments) {
        if (!VALID_ALIGNMENTS.has(ra.alignment)) {
            issues.push(`role_alignment "${ra.id}" has invalid alignment "${ra.alignment}"`);
        }
        for (const cid of ra.competencies) {
            if (!skillIds.has(cid)) {
                issues.push(`role_alignment "${ra.id}" references unknown skill "${cid}"`);
            }
        }
    }

    for (const variant of ir.variants) {
        for (const catId of variant.categories) {
            if (!skillGroupIds.has(catId)) {
                issues.push(`variant "${variant.slug}" references unknown skill_group "${catId}"`);
            }
        }
        for (const caseId of variant.cases) {
            if (!caseIds.has(caseId)) {
                issues.push(`variant "${variant.slug}" references unknown case_study "${caseId}"`);
            }
        }
        for (const projName of variant.projects) {
            if (!projectNames.has(projName)) {
                issues.push(`variant "${variant.slug}" references unknown project "${projName}"`);
            }
        }
    }

    if (!ir.publicPolicy) {
        issues.push('Missing top-level public_policy declaration');
    } else {
        for (const id of ir.publicPolicy.employmentIds) {
            if (!experienceIds.has(id)) issues.push(`public_policy references unknown experience "${id}"`);
        }
        for (const name of ir.publicPolicy.projectNames) {
            if (!projectNames.has(name)) issues.push(`public_policy references unknown project "${name}"`);
        }
        for (const id of ir.publicPolicy.skillIds) {
            if (!skillIds.has(id)) issues.push(`public_policy references unknown skill "${id}"`);
        }
        for (const [csId, projName] of Object.entries(ir.publicPolicy.caseRepositoryNames)) {
            if (!caseIds.has(csId)) issues.push(`public_policy case_repo references unknown case_study "${csId}"`);
            if (!projectNames.has(projName)) issues.push(`public_policy case_repo references unknown project "${projName}"`);
        }
    }

    if (issues.length > 0) {
        throw new CvdslValidationError(issues);
    }
    return ir;
}

function compileDsl(source, { validate = true } = {}) {
    const ast = parseDsl(source);
    const ir = {
        portfolio: null,
        candidate: null,
        experiences: [],
        skillGroups: [],
        skills: [],
        projects: [],
        caseStudies: [],
        diagrams: [],
        technologies: [],
        roleAlignments: [],
        variants: [],
        articles: [],
        publicPolicy: null,
    };

    for (const stmt of ast) {
        switch (stmt.keyword) {
        case 'portfolio':
            ir.portfolio = lowerPortfolio(stmt);
            break;
        case 'candidate':
            ir.candidate = lowerCandidate(stmt);
            break;
        case 'experience':
            ir.experiences.push(lowerExperience(stmt));
            break;
        case 'skill_group': {
            const { map } = propMap(stmt.body);
            ir.skillGroups.push({
                id: stmt.args[0] || '',
                title: scalarArg(map, 'title', ''),
            });
            break;
        }
        case 'skill':
            ir.skills.push(lowerSkill(stmt));
            break;
        case 'project':
            ir.projects.push(lowerProject(stmt));
            break;
        case 'case_study':
            ir.caseStudies.push(lowerCaseStudy(stmt));
            break;
        case 'diagram':
            ir.diagrams.push(lowerDiagram(stmt));
            break;
        case 'technology':
            ir.technologies.push(lowerTechnology(stmt));
            break;
        case 'role_alignment':
            ir.roleAlignments.push(lowerRoleAlignment(stmt));
            break;
        case 'variant':
            ir.variants.push(lowerVariant(stmt));
            break;
        case 'article':
            ir.articles.push(lowerArticle(stmt));
            break;
        case 'public_policy':
            ir.publicPolicy = lowerPublicPolicy(stmt);
            break;
        default:
            throw new CvdslSyntaxError(`Unknown top-level declaration "${stmt.keyword}"`, stmt.line, stmt.col);
        }
    }

    return validate ? validateDomainModel(ir) : ir;
}

function quote(value) {
    return JSON.stringify(String(value ?? ''));
}

function formatList(items) {
    return `[${(items || []).map(quote).join(', ')}]`;
}

function formatIdentList(items) {
    return `[${(items || []).map((v) => (/^[A-Za-z0-9_.-]+$/.test(v) ? v : quote(v))).join(', ')}]`;
}

function exportCvToDsl(cvData, articlesData = []) {
    const pub = cvData.publicProfile || {};
    const lines = [
        '# stden/CV Domain Model Specification (CVDSL)',
        '# Source of truth parity with data/cv.json and data/articles.json.',
        '',
        'portfolio stden-cv {',
        `  base_url ${quote(cvData.site.baseUrl)}`,
        `  repo_url ${quote(cvData.site.repoUrl)}`,
        `  canonical_locale en`,
        `  locales [${localeCodes.join(', ')}]`,
        `  revision ${quote(pub.contentRevisionDate || '2026-12-01')}`,
        `  title ${quote(cvData.site.title)}`,
        '}',
        '',
        `candidate ${quote(cvData.profile.name)} {`,
        `  title ${quote(cvData.profile.title)}`,
        `  location ${quote(cvData.profile.location)}`,
        `  photo ${quote(cvData.profile.photo)} ${cvData.profile.photoWidth}x${cvData.profile.photoHeight}`,
        `  open_to_work ${Boolean(cvData.profile.availability?.showOpenToWork)}`,
        `  core_badges ${formatList(cvData.profile.coreBadges)}`,
        '  contact {',
        `    email ${quote(cvData.profile.contact.email)}`,
        `    github ${quote(cvData.profile.contact.github)}`,
        `    linkedin ${quote(cvData.profile.contact.linkedin)}`,
        `    telegram ${quote(cvData.profile.contact.telegram)}`,
        '  }',
        '}',
        '',
    ];

    lines.push('# --- Experience (Candidate-Reported Aggregate) ---');
    for (const exp of cvData.experience || []) {
        lines.push(`experience ${exp.id} {`);
        lines.push(`  company ${quote(exp.company)}`);
        lines.push(`  role ${quote(exp.role)}`);
        lines.push(`  period ${quote(exp.period)}`);
        lines.push(`  location ${quote(exp.location)}`);
        lines.push(`  compact ${Boolean(exp.compact)}`);
        lines.push(`  primary_tech ${formatList(exp.projectTechnologies)}`);
        if (exp.additionalTechnologies?.length) {
            lines.push(`  additional_tech ${formatList(exp.additionalTechnologies)}`);
        }
        lines.push(`  verified_achievements ${(exp.verifiedAchievements || []).length}`);
        lines.push('}', '');
    }

    lines.push('# --- Technologies ---');
    for (const tech of cvData.technologies || []) {
        lines.push(`technology ${tech.slug} {`);
        lines.push(`  title ${quote(tech.title)}`);
        lines.push(`  logo ${Boolean(tech.logo)}`);
        if (tech.icon) lines.push(`  icon ${quote(tech.icon)}`);
        if (tech.official) lines.push(`  official ${quote(tech.official)}`);
        lines.push('}', '');
    }

    lines.push('# --- Diagrams & Case Studies (Strict Independent Provenance) ---');
    for (const diag of cvData.architectureDiagrams || []) {
        lines.push(`diagram ${diag.slug} {`);
        lines.push(`  title ${quote(diag.title)}`);
        lines.push(`  origin ${diag.origin}`);
        lines.push(`  provenance ${diag.provenance.kind}`);
        lines.push(`  nodes_count ${(diag.nodes || []).length}`);
        lines.push('}', '');
    }

    for (const cs of cvData.caseStudies || []) {
        lines.push(`case_study ${cs.id} {`);
        lines.push(`  title ${quote(cs.title)}`);
        lines.push(`  origin ${cs.origin}`);
        const provArgs = cs.provenance.sourceUrl ? `${cs.provenance.kind} ${quote(cs.provenance.sourceUrl)}` : cs.provenance.kind;
        lines.push(`  provenance ${provArgs}`);
        if (cs.diagramSlug) lines.push(`  diagram ${cs.diagramSlug}`);
        lines.push(`  stack ${formatList(cs.stack)}`);
        lines.push('}', '');
    }

    lines.push('# --- Public GitHub Repositories ---');
    for (const proj of cvData.githubProjects || []) {
        lines.push(`project ${proj.name} {`);
        lines.push(`  language ${quote(proj.language)}`);
        if (proj.secondaryLanguages?.length) {
            lines.push(`  secondary_languages ${formatList(proj.secondaryLanguages)}`);
        }
        lines.push(`  url ${quote(proj.url)}`);
        if (proj.sourcePath) lines.push(`  source_path ${quote(proj.sourcePath)}`);
        if (proj.docsUrl) lines.push(`  docs_url ${quote(proj.docsUrl)}`);
        if (proj.testsUrl) lines.push(`  tests_url ${quote(proj.testsUrl)}`);
        if (proj.ciWorkflow) lines.push(`  ci_workflow ${quote(proj.ciWorkflow)}`);
        lines.push(`  topics ${formatList(proj.topics)}`);
        lines.push('}', '');
    }

    lines.push('# --- Skill Taxonomy & Evidence Graph ---');
    for (const group of cvData.skills || []) {
        lines.push(`skill_group ${group.id} {`);
        lines.push(`  title ${quote(group.title)}`);
        lines.push('}', '');
        for (const item of group.items || []) {
            lines.push(`skill ${item.id} in ${group.id} {`);
            lines.push(`  name ${quote(item.name)}`);
            lines.push(`  tier ${item.tier}`);
            if (item.techSlug) lines.push(`  tech_slug ${item.techSlug}`);
            if (item.synonyms?.length) lines.push(`  synonyms ${formatList(item.synonyms)}`);
            for (const ev of item.evidence || []) {
                const refToken = ID_PATTERN.test(ev.ref) ? ev.ref : quote(ev.ref);
                lines.push(`  evidence ${ev.kind} ${refToken}`);
            }
            lines.push('}', '');
        }
    }

    lines.push('# --- Role Alignments (Target Competencies, No Synthetic Scores) ---');
    for (const ra of pub.roleAlignment || []) {
        lines.push(`role_alignment ${ra.id} {`);
        lines.push(`  title ${quote(ra.title)}`);
        lines.push(`  alignment ${ra.alignment}`);
        lines.push(`  competencies ${formatIdentList(ra.competencyIds)}`);
        lines.push(`  limitations ${formatList(ra.limitations)}`);
        lines.push(`  requires_confirmation ${formatList(ra.requiresConfirmation)}`);
        lines.push('}', '');
    }

    lines.push('# --- CV Variants (Projection Views) ---');
    for (const variant of cvData.variants || []) {
        const categories = variant.skillCategoryOrder || variant.skillGroups || [];
        lines.push(`variant ${variant.slug} {`);
        lines.push(`  short_label ${quote(variant.shortLabel)}`);
        lines.push(`  role_title ${quote(variant.roleTitle)}`);
        lines.push(`  pdf ${quote(variant.pdfFilename)}`);
        lines.push(`  expected_pages ${variant.expectedPages}`);
        lines.push(`  include_compact_roles ${Boolean(variant.includeCompactRoles)}`);
        if (categories.length) lines.push(`  categories ${formatIdentList(categories)}`);
        if (variant.skillNames?.length) lines.push(`  skills ${formatList(variant.skillNames)}`);
        lines.push(`  cases ${formatIdentList(variant.caseStudyIds)}`);
        lines.push(`  projects ${formatIdentList(variant.githubProjectNames)}`);
        lines.push('}', '');
    }

    lines.push('# --- Technical Articles ---');
    for (const art of articlesData || []) {
        lines.push(`article ${art.slug} {`);
        lines.push(`  title ${quote(art.title)}`);
        lines.push(`  topic ${quote(art.topic)}`);
        lines.push(`  published ${quote(art.published)}`);
        lines.push(`  revised ${quote(art.revised)}`);
        if (art.related?.route) lines.push(`  related_route ${quote(art.related.route)}`);
        lines.push('}', '');
    }

    lines.push('# --- Public Export Allowlist Policy ---');
    lines.push('public_policy {');
    lines.push(`  allow_locales [${localeCodes.join(', ')}]`);
    lines.push(`  employment_ids ${formatIdentList(pub.employmentIds)}`);
    lines.push(`  project_names ${formatIdentList(pub.projectNames)}`);
    lines.push(`  skill_ids ${formatIdentList(pub.skillIds)}`);
    lines.push('  require_provenance [independent-personal, authorised-open-source, independent-educational]');
    for (const [caseId, projName] of Object.entries(pub.caseRepositoryNames || {})) {
        lines.push(`  case_repo ${caseId} ${projName}`);
    }
    lines.push('}', '');

    return `${lines.join('\n')}`;
}

function checkParityWithCv(ir, cvData, articlesData = []) {
    const mismatches = [];
    const checkSet = (label, actual, expected) => {
        const a = [...actual].sort();
        const e = [...expected].sort();
        if (JSON.stringify(a) !== JSON.stringify(e)) {
            mismatches.push(`${label}: expected [${e.join(', ')}], got [${a.join(', ')}]`);
        }
    };

    if (ir.portfolio?.baseUrl !== cvData.site.baseUrl) mismatches.push('portfolio.base_url mismatch');
    if (ir.portfolio?.revision !== cvData.publicProfile?.contentRevisionDate) mismatches.push('portfolio.revision mismatch');
    if (ir.candidate?.name !== cvData.profile.name) mismatches.push('candidate.name mismatch');
    if (ir.candidate?.openToWork !== Boolean(cvData.profile.availability?.showOpenToWork)) mismatches.push('candidate.open_to_work mismatch');

    checkSet('experiences', ir.experiences.map((x) => x.id), cvData.experience.map((x) => x.id));
    checkSet('skillGroups', ir.skillGroups.map((x) => x.id), cvData.skills.map((x) => x.id));
    checkSet('skills', ir.skills.map((x) => x.id), cvData.skills.flatMap((g) => g.items.map((i) => i.id)));
    checkSet('projects', ir.projects.map((x) => x.name), cvData.githubProjects.map((x) => x.name));
    checkSet('caseStudies', ir.caseStudies.map((x) => x.id), cvData.caseStudies.map((x) => x.id));
    checkSet('diagrams', ir.diagrams.map((x) => x.slug), cvData.architectureDiagrams.map((x) => x.slug));
    checkSet('technologies', ir.technologies.map((x) => x.slug), cvData.technologies.map((x) => x.slug));
    checkSet('roleAlignments', ir.roleAlignments.map((x) => x.id), (cvData.publicProfile?.roleAlignment || []).map((x) => x.id));
    checkSet('variants', ir.variants.map((x) => x.slug), cvData.variants.map((x) => x.slug));
    checkSet('articles', ir.articles.map((x) => x.slug), articlesData.map((x) => x.slug));
    checkSet('publicPolicy.employmentIds', ir.publicPolicy?.employmentIds || [], cvData.publicProfile?.employmentIds || []);
    checkSet('publicPolicy.projectNames', ir.publicPolicy?.projectNames || [], cvData.publicProfile?.projectNames || []);
    checkSet('publicPolicy.skillIds', ir.publicPolicy?.skillIds || [], cvData.publicProfile?.skillIds || []);

    return { matched: mismatches.length === 0, mismatches };
}

module.exports = {
    PROVENANCE_BY_ORIGIN,
    VALID_TIERS,
    VALID_EVIDENCE_KINDS,
    VALID_ALIGNMENTS,
    CvdslSyntaxError,
    CvdslValidationError,
    tokenize,
    parseDsl,
    compileDsl,
    validateDomainModel,
    exportCvToDsl,
    checkParityWithCv,
};
