// Confidentiality check for everything the repository publishes: tracked text files,
// the generated PDFs (through pdftotext) and, with --history, every commit.
//
// Generic patterns (private addresses, credentials, internal hostnames, ticket keys)
// live in this file. Confidential terms never do: they come from the
// CONFIDENTIAL_TERMS environment variable (one term per line, used in CI from a
// repository secret) or from the file named by CONFIDENTIAL_TERMS_FILE, which
// defaults to ~/.config/cv-confidentiality/terms.txt. Findings print the file, the
// line number and the category only. The matched text is never printed.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, extname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
const defaultRepoRoot = join(dirname(fileURLToPath(import.meta.url)), '..');

export const GENERIC_RULES = [
  {
    category: 'private IPv4 address',
    pattern: /\b(?:10\.\d{1,3}\.\d{1,3}\.\d{1,3}|192\.168\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})\b/
  },
  {
    category: 'internal hostname',
    pattern: /\b[a-z0-9-]+(?:\.[a-z0-9-]+)*\.(?:internal|intranet|corp|lan|local)\b/i
  },
  {
    category: 'credential or access token',
    pattern: /\b(?:ghp_|gho_|github_pat_|AKIA|xox[abprs]-|sk-)[A-Za-z0-9_]{12,}/
  },
  { category: 'private key block', pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/ },
  {
    category: 'assigned secret',
    pattern: /\b(?:password|passwd|secret|api[_-]?key|token)\b\s*[:=]\s*["'][^"'\s]{8,}["']/i
  },
  {
    // Jira-style keys such as PROJ-1234. Standard names with a hyphen and digits are excluded.
    category: 'ticket identifier',
    pattern: /\b(?!(?:UTF|ISO|HTTP|TLS|WCAG|SHA|RFC|AES|MP3|MP4)-)[A-Z][A-Z0-9]{1,9}-\d{2,6}\b/
  }
];

const TEXT_EXTENSIONS = new Set(['.html', '.svg', '.css', '.js', '.mjs', '.json', '.md', '.txt', '.xml', '.yml', '.yaml', '.toml', '.ts', '.cjs']);

export function termRules(text) {
  return text
    .split(/\r?\n/)
    .map((term) => term.trim())
    .filter(Boolean)
    .map((term, index) => {
      const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return { category: `confidential term #${index + 1}`, pattern: new RegExp(escaped, 'i') };
    });
}

export function loadTermRules(environment = process.env) {
  if (environment.CONFIDENTIAL_TERMS) return termRules(environment.CONFIDENTIAL_TERMS);
  const file = environment.CONFIDENTIAL_TERMS_FILE || join(homedir(), '.config', 'cv-confidentiality', 'terms.txt');
  return existsSync(file) ? termRules(readFileSync(file, 'utf8')) : null;
}

// Files that list reserved address ranges for blocking, not real hosts. Only the
// private-address rule is skipped for them.
const RANGE_LISTS = new Set(['scripts/lib/vacancy.js']);

function rulesFor(file, rules) {
  return RANGE_LISTS.has(file) ? rules.filter((rule) => rule.category !== 'private IPv4 address') : rules;
}

// Returns one entry per matching line, with the category and the line number only.
export function findingsIn(text, rules) {
  const findings = [];
  text.split(/\r?\n/).forEach((line, index) => {
    for (const rule of rules) {
      if (rule.pattern.test(line)) findings.push({ line: index + 1, category: rule.category });
    }
  });
  return findings;
}

const SELF = 'scripts/scan-history.mjs';

function trackedTextFiles(rootDir = defaultRepoRoot) {
  const listed = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: rootDir, encoding: 'utf8' });
  return listed.split('\n').filter((file) => file && TEXT_EXTENSIONS.has(extname(file)) && !file.startsWith('test-results/') && file !== SELF);
}

function pdfText(file) {
  return execFileSync('pdftotext', ['-layout', file, '-'], { encoding: 'utf8' });
}

function listPdfs(rootDir = defaultRepoRoot) {
  return execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard', 'assets/pdf/*.pdf'], { cwd: rootDir, encoding: 'utf8' })
    .split('\n')
    .filter(Boolean);
}

export function scanRepository({ rules, checkPdfs = true, rootDir = process.env.CV_SCAN_REPO_ROOT || defaultRepoRoot }) {
  const problems = [];
  for (const file of trackedTextFiles(rootDir)) {
    const text = readFileSync(join(rootDir, file), 'utf8');
    for (const finding of findingsIn(text, rulesFor(file, rules))) problems.push(`${file}:${finding.line} [${finding.category}]`);
  }
  if (checkPdfs) {
    for (const file of listPdfs(rootDir)) {
      for (const finding of findingsIn(pdfText(join(rootDir, file)), rules)) {
        problems.push(`${file} (text) [${finding.category}]`);
      }
    }
  }
  return problems;
}

// Scans the text of every commit. Output names the commit and the category only.
export function scanHistory(rules, rootDir = process.env.CV_SCAN_REPO_ROOT || defaultRepoRoot) {
  const log = execFileSync('git', ['log', '--all', '--format=@@%H', '-p', '--no-color'], { cwd: rootDir, encoding: 'utf8', maxBuffer: 512 * 1024 * 1024 });
  const counts = new Map();
  let commit = null;
  let file = null;
  for (const line of log.split('\n')) {
    // A commit marker is '@@' plus a full SHA; hunk headers such as '@@ -1,2 +1,2 @@' are not.
    const marker = /^@@([0-9a-f]{40})$/.exec(line);
    if (marker) {
      commit = marker[1].slice(0, 9);
      continue;
    }
    if (line.startsWith('+++ b/')) {
      file = line.slice(6);
      continue;
    }
    if (!line.startsWith('+') || file === SELF) continue;
    for (const rule of rulesFor(file, rules)) {
      if (rule.pattern.test(line)) {
        const key = `${commit} [${rule.category}]`;
        counts.set(key, (counts.get(key) ?? 0) + 1);
      }
    }
  }
  return [...counts].map(([key, count]) => `${key} x${count}`);
}

export function main({
  argv = process.argv,
  env = process.env,
  exit = process.exit,
  logger = console,
  rootDir,
} = {}) {
  const rules = loadTermRules(env);
  const inCi = env.CI === 'true';
  if (!rules && inCi) {
    logger.error('CONFIDENTIAL_TERMS is not set. Add the repository secret so the terms list can be checked.');
    exit(1);
    return;
  }
  const allRules = [...GENERIC_RULES, ...(rules ?? [])];
  if (!rules) logger.log('No confidential terms list found; only the generic checks ran.');
  const historyMode = argv.includes('--history');
  const problems = historyMode ? scanHistory(allRules, rootDir) : scanRepository({ rules: allRules, rootDir });
  if (problems.length) {
    logger.error(`${problems.length} confidentiality finding(s). The matched text is not printed.`);
    for (const problem of problems) logger.error(`  ${problem}`);
    exit(1);
    return;
  }
  logger.log(historyMode ? 'No findings in the commit history.' : 'No confidentiality findings.');
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main();
