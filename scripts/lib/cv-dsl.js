const { isDeepStrictEqual } = require('node:util');
const { SUPPORTED_LANGS } = require('./i18n');
const { ALLOWED_ORIGINS } = require('../check-confidentiality');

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

    function advance() {
        if (source[i] === '\n') {
            line++;
            col = 1;
        } else {
            col++;
        }
        i++;
    }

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
            const start = i - 1;
            while (i < source.length && source[i] !== '"') {
                if (source[i] === '\\') advance();
                advance();
            }
            if (i >= source.length) {
                throw new CvdslSyntaxError('Unterminated string literal', startLine, startCol);
            }
            advance();
            try {
                const value = JSON.parse(source.slice(start, i));
                tokens.push({ type: 'STRING', value, line: startLine, col: startCol });
            } catch {
                throw new CvdslSyntaxError('Invalid quoted string', startLine, startCol);
            }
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
        consume(); // LBRACKET
        const items = [];
        while (peek().type !== 'RBRACKET') {
            const item = consume();
            if (!['WORD', 'STRING', 'NUMBER', 'BOOL'].includes(item.type)) {
                throw new CvdslSyntaxError('Expected list item', item.line, item.col);
            }
            items.push(item.value);
            if (peek().type === 'RBRACKET') break;
            const comma = consume();
            if (comma.type !== 'COMMA' || peek().type === 'RBRACKET') {
                throw new CvdslSyntaxError('Expected comma followed by list item', comma.line, comma.col);
            }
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
            if (next.type === 'WORD' && next.line > head.line) {
                break;
            }
            if (next.type === 'LBRACKET') {
                args.push(parseList());
            } else {
                if (['COMMA', 'RBRACKET'].includes(next.type)) {
                    throw new CvdslSyntaxError('Unexpected punctuation', next.line, next.col);
                }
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

const text = (value) => typeof value === 'string' && value.length > 0;
const list = (value) => Array.isArray(value) && value.every(text);
const flag = (value) => typeof value === 'boolean';
const positive = (value) => Number.isInteger(value) && value > 0;
const tier = (value) => ['core', 'additional', 'personal', 'familiarity'].includes(value);
const origin = (value) => ALLOWED_ORIGINS.has(value);
const pdf = (value) => text(value) && /^[^/\\]+\.pdf$/.test(value);
const httpsUrl = (value) => text(value) && URL.canParse(value) && new URL(value).protocol === 'https:';
const dimensions = (value) => value && positive(value.width) && positive(value.height);
const locales = (value) => isDeepStrictEqual(value, SUPPORTED_LANGS);

const fields = new Map(Object.entries({
    portfolio: { title: text, base_url: httpsUrl, repo_url: httpsUrl, locales },
    candidate: { title: text, location: text, photo: text, photo_size: dimensions, open_to_work: flag, core_badges: list },
    experience: { company: text, role: text, period: text, compact: flag, primary_tech: list, additional_tech: list },
    technology: { title: text },
    diagram: { title: text, origin, origin_label: text },
    case_study: { title: text, origin, scope_type: (value) => value === 'personal', diagram: text, stack: list },
    project: { language: text, url: httpsUrl, topics: list },
    skill_group: { title: text },
    skill: { tier, 'tech_slug?': text },
    variant: {
        role_title: text, pdf, expected_pages: positive, unlisted: flag, include_compact_roles: flag,
        categories: list, cases: list, projects: list,
    },
}));

function projectCv(data) {
    const declarations = [];
    function add(kind, id, properties) {
        declarations.push({ kind, id, properties });
    }
    const { site, profile } = data;
    add('portfolio', 'stden-cv', { title: site.title, base_url: site.baseUrl, repo_url: site.repoUrl, locales: SUPPORTED_LANGS });
    add('candidate', profile.name, {
        title: profile.title, location: profile.location, photo: profile.photo,
        photo_size: { width: profile.photoWidth, height: profile.photoHeight },
        open_to_work: profile.availability.showOpenToWork, core_badges: profile.coreBadges,
    });
    for (const role of data.experience) {
        add('experience', role.id, {
            company: role.company, role: role.role, period: role.period, compact: role.compact,
            primary_tech: role.projectTechnologies, additional_tech: role.additionalTechnologies,
        });
    }
    for (const tech of data.technologies) add('technology', tech.slug, { title: tech.title });
    for (const diagram of data.architectureDiagrams) {
        add('diagram', diagram.slug, { title: diagram.title, origin: diagram.origin, origin_label: diagram.originLabel });
    }
    for (const study of data.caseStudies) {
        add('case_study', study.id, {
            title: study.title, origin: study.origin, scope_type: study.scopeType, diagram: study.diagramSlug, stack: study.stack,
        });
    }
    for (const repo of data.githubProjects) {
        add('project', repo.name, { language: repo.language, url: repo.url, topics: repo.topics });
    }
    for (const group of data.skills) {
        add('skill_group', group.id, { title: group.title });
        for (const item of group.items) {
            const properties = { tier: item.tier };
            if (item.techSlug) properties.tech_slug = item.techSlug;
            declarations.push({ kind: 'skill', id: item.name, group: group.id, properties });
        }
    }
    for (const variant of data.variants) {
        add('variant', variant.slug, {
            role_title: variant.roleTitle, pdf: variant.pdfFilename, expected_pages: variant.expectedPages,
            unlisted: variant.unlisted ?? false, include_compact_roles: variant.includeCompactRoles,
            categories: variant.skillCategoryOrder,
            cases: variant.caseStudyIds, projects: variant.githubProjectNames,
        });
    }
    return declarations;
}

function exportCvToDsl(data) {
    const blocks = projectCv(data).map(({ kind, id, group, properties }) => {
        const owner = kind === 'skill' ? ` in ${JSON.stringify(group)}` : '';
        const lines = [`${kind} ${JSON.stringify(id)}${owner} {`];
        for (const [key, value] of Object.entries(properties)) {
            const literal = key === 'photo_size' ? `${value.width}x${value.height}` : JSON.stringify(value);
            lines.push(`  ${key} ${literal}`);
        }
        lines.push('}');
        return lines.join('\n');
    });
    return '# CVDSL projection of data/cv.json and supported site locales.\n\n' + blocks.join('\n\n') + '\n';
}

function compileDsl(source) {
    const declarations = [];
    const ids = new Map([...fields.keys()].map((kind) => [kind, new Set()]));
    const references = [];
    const pdfFiles = new Set();
    const issues = [];
    for (const { keyword: kind, args, body, line } of parseDsl(source)) {
        const [id, qualifier, group] = args;
        const schema = fields.get(kind);
        if (!schema) {
            issues.push(`Line ${line}: unknown declaration "${kind}"`);
            continue;
        }
        const skill = kind === 'skill';
        const validHeader = skill ? args.length === 3 && qualifier === 'in' && text(group) : args.length === 1;
        if (!validHeader || !text(id) || !body) {
            issues.push(`Line ${line}: invalid ${kind} declaration`);
            continue;
        }
        if (['variant', 'technology', 'diagram'].includes(kind) && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(id)) {
            issues.push(`Line ${line}: invalid route slug "${id}"`);
        }
        const key = skill ? JSON.stringify([group, id]) : id;
        const known = ids.get(kind);
        if (known.has(key)) issues.push(`Line ${line}: duplicate ${kind} "${id}"`);
        known.add(key);
        const properties = Object.create(null);
        for (const prop of body) {
            const name = prop.keyword;
            const validate = Object.hasOwn(schema, name) ? schema[name] : schema[`${name}?`];
            if (!validate || name.endsWith('?') || Object.hasOwn(properties, name) || prop.body ||
                prop.args.length !== 1 || !validate(prop.args[0])) {
                issues.push(`Line ${prop.line}: invalid or duplicate property "${name}" on ${kind} "${id}"`);
                continue;
            }
            properties[name] = prop.args[0];
        }
        for (const name of Object.keys(schema)) {
            if (!name.endsWith('?') && !Object.hasOwn(properties, name)) {
                issues.push(`Line ${line}: missing ${name} on ${kind} "${id}"`);
            }
        }
        const declaration = { kind, id, properties: { ...properties } };
        if (skill) {
            declaration.group = group;
            references.push(['skill_group', group, line]);
            if (properties.tech_slug) references.push(['technology', properties.tech_slug, line]);
        }
        if (kind === 'case_study') references.push(['diagram', properties.diagram, line]);
        if (kind === 'variant') {
            if (id === 'index') issues.push(`Line ${line}: variant slug "index" is reserved for the CV listing`);
            if (properties.pdf) {
                if (pdfFiles.has(properties.pdf)) issues.push(`Line ${line}: duplicate PDF filename "${properties.pdf}"`);
                pdfFiles.add(properties.pdf);
            }
            for (const [name, target] of [['categories', 'skill_group'], ['cases', 'case_study'], ['projects', 'project']]) {
                for (const ref of properties[name] || []) references.push([target, ref, line]);
            }
        }
        declarations.push(declaration);
    }
    for (const kind of ['portfolio', 'candidate']) {
        if (ids.get(kind).size !== 1) issues.push(`Expected exactly one ${kind}`);
    }
    for (const [kind, id, line] of references) {
        if (!ids.get(kind).has(id)) issues.push(`Line ${line}: unknown ${kind} "${id}"`);
    }
    if (issues.length) throw new CvdslValidationError(issues);
    return declarations;
}

function checkParityWithCv(declarations, data) {
    return isDeepStrictEqual(declarations, projectCv(data));
}

module.exports = { tokenize, parseDsl, compileDsl, exportCvToDsl, checkParityWithCv, CvdslSyntaxError, CvdslValidationError };
