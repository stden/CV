'use strict';

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const { ROOT_DIR } = require('../scripts/lib/utils');
const checkConf = require('../scripts/check-confidentiality');

const FEATURE_PATH = path.join(ROOT_DIR, 'features', 'b2b_consulting_funnel.feature');

function parseTableRow(line) {
    return line
        .trim()
        .slice(1, -1)
        .split('|')
        .map((cell) => cell.trim());
}

function unescapeQuotes(value) {
    return value.replace(/\\"/g, '"');
}

function parseFeature(text) {
    const scenarios = [];
    let current = null;
    let inExamples = false;
    let exampleHeaders = null;

    for (const rawLine of text.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line || line.startsWith('#') || line.startsWith('Feature:')) continue;

        if (line.startsWith('Scenario Outline:') || line.startsWith('Scenario:')) {
            if (current) scenarios.push(current);
            current = {
                name: line.replace(/^Scenario(?: Outline)?:\s*/, ''),
                isOutline: line.startsWith('Scenario Outline:'),
                steps: [],
                examples: [],
            };
            inExamples = false;
            exampleHeaders = null;
            continue;
        }

        if (!current) continue;

        if (line.startsWith('Examples:')) {
            inExamples = true;
            exampleHeaders = null;
            continue;
        }

        if (inExamples && line.startsWith('|')) {
            const cells = parseTableRow(line);
            if (!exampleHeaders) {
                exampleHeaders = cells;
            } else {
                const row = Object.fromEntries(exampleHeaders.map((key, idx) => [key, cells[idx] ?? '']));
                current.examples.push(row);
            }
            continue;
        }

        const stepMatch = line.match(/^(?:Given|When|Then|And|But)\s+(.+)$/);
        if (stepMatch) {
            current.steps.push(stepMatch[1]);
        }
    }
    if (current) scenarios.push(current);

    const expanded = [];
    for (const scenario of scenarios) {
        if (!scenario.isOutline) {
            expanded.push({ name: scenario.name, steps: scenario.steps });
            continue;
        }
        for (const row of scenario.examples) {
            const substitute = (step) =>
                step.replace(/<([^>]+)>/g, (_, key) => row[key] ?? `<${key}>`);
            expanded.push({
                name: `${scenario.name} (${Object.values(row).join(', ')})`,
                steps: scenario.steps.map(substitute),
            });
        }
    }
    return expanded;
}

function extractPersonSameAs(html) {
    const scripts = [...html.matchAll(/<script\b[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi)];
    for (const [, rawJson] of scripts) {
        const parsed = JSON.parse(rawJson.trim());
        const nodes = Array.isArray(parsed['@graph']) ? parsed['@graph'] : [parsed];
        const person = nodes.find((node) => node && node['@type'] === 'Person');
        if (person && Array.isArray(person.sameAs)) {
            return person.sameAs;
        }
    }
    return [];
}

function runStep(state, stepText) {
    let match;

    if ((match = stepText.match(/^I inspect built CV HTML file "([^"]+)"$/))) {
        state.relFile = match[1];
        state.html = fs.readFileSync(path.join(ROOT_DIR, state.relFile), 'utf8');
        return;
    }

    if ((match = stepText.match(/^the HTML document language is "([^"]+)"$/))) {
        const langMatch = state.html.match(/<html\b[^>]*\blang="([^"]+)"/i);
        assert.ok(langMatch, `${state.relFile}: missing <html lang=...>`);
        assert.equal(langMatch[1], match[1]);
        return;
    }

    if ((match = stepText.match(/^the HTML contains at least (\d+) links? to "([^"]+)"$/))) {
        const minCount = Number(match[1]);
        const targetHref = match[2];
        const pattern = new RegExp(`href="${targetHref.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\$&')}"`, 'g');
        const count = (state.html.match(pattern) || []).length;
        assert.ok(count >= minCount, `${state.relFile}: expected >= ${minCount} links to ${targetHref}, found ${count}`);
        return;
    }

    if ((match = stepText.match(/^the Person JSON-LD sameAs includes "([^"]+)"$/))) {
        const sameAs = extractPersonSameAs(state.html);
        assert.ok(sameAs.includes(match[1]), `${state.relFile}: Person.sameAs missing ${match[1]}`);
        return;
    }

    if ((match = stepText.match(/^the HTML omits legacy "([^"]+)"$/))) {
        assert.equal(state.html.includes(match[1]), false, `${state.relFile}: unexpected legacy reference "${match[1]}"`);
        return;
    }

    if ((match = stepText.match(/^I scan public snippet "((?:\\.|[^"])*)" with the confidentiality guard$/))) {
        state.scanFailures = [];
        checkConf.scanText('bdd-snippet.html', unescapeQuotes(match[1]), [], state.scanFailures);
        return;
    }

    if ((match = stepText.match(/^the confidentiality scan produces (\d+) failures?$/))) {
        assert.equal(state.scanFailures.length, Number(match[1]));
        return;
    }

    if ((match = stepText.match(/^the confidentiality scan produces a failure matching "([^"]+)"$/))) {
        assert.ok(state.scanFailures.length > 0, 'Expected confidentiality failure');
        assert.match(state.scanFailures.join('\n'), new RegExp(match[1]));
        return;
    }

    throw new assert.AssertionError({ message: `Unmatched BDD step: ${stepText}` });
}

const scenarios = parseFeature(fs.readFileSync(FEATURE_PATH, 'utf8'));

for (const scenario of scenarios) {
    test(`BDD: ${scenario.name}`, () => {
        const state = { relFile: '', html: '', scanFailures: [] };
        for (const step of scenario.steps) {
            runStep(state, step);
        }
    });
}
