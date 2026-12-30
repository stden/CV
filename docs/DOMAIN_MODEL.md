# Portfolio domain model

The site and PDF builders read career data from [data/cv.json](../data/cv.json). The [CVDSL specification](../domain/portfolio.cvdsl) provides a reviewable view of the identifiers, relationships, and fields that select content for a portfolio page or a targeted CV. The [compiler](../scripts/lib/cv-dsl.js) validates a specification independently of running a site build.

## Entities and relationships

| Declaration | Identifier | What it describes |
| --- | --- | --- |
| `portfolio` | Portfolio ID | Site and repository URLs, title, and the locale codes from the site builder |
| `candidate` | Public profile name | Headline, location, photo and dimensions, core badges, and the availability banner flag |
| `experience` | Experience ID | Employer, role, period, compact display flag, and primary and additional technologies |
| `technology` | Slug | Technology detail page at `tech/<slug>.html` |
| `diagram` | Slug | Architecture graphic at `assets/images/projects/<slug>.svg`, with its declared origin and origin label |
| `case_study` | Case ID | Independent project scope, origin, technology stack, and a reference to a diagram |
| `project` | Repository name | Public repository URL, language, and topics |
| `skill_group` | Group ID | Heading for a group of skills |
| `skill` | Name within its group | Tier and optional technology-page reference |
| `variant` | Slug | CV at `cv/<slug>.html`, its PDF filename, expected pages, role title, listing visibility, compact-role setting, ordered skill groups, cases, and repositories |

The English CV supplies canonical IDs. Translation overlays in `data/i18n/` supply localized copy. English pages use the site root. Estonian and Russian CV pages use `ee/cv/` and `ru/cv/`. The Estonian URL prefix is `ee` and its HTML language code is `et`.

## Grammar

Each declaration has a keyword, an identifier, and a block of properties. A skill also names its owning group after `in`. Each property starts on its own line. Strings use JSON escaping and may be quoted. Unquoted identifiers are allowed. Lists are comma-separated. A hash starts a comment outside quoted strings.

```text
skill "JUnit" in "quality-engineering" {
  tier "core"
}

technology "java" {
  title "Java"
}
```

Properties accept strings, booleans, integers, flat lists, or a photo dimension such as `640x640`, according to the declaration type. The validator checks required fields, types, duplicate identifiers, and links between declarations. Case studies must have personal scope. Case studies and diagrams use the same set of allowed origins as the confidentiality checker. Variants must refer to existing skill groups, cases, and projects. The `unlisted` field controls whether a variant appears in the CV listing and defaults to false in the canonical data. The listing reserves the slug `index`, and each variant must use a distinct PDF filename. A skill with a technology link must refer to an existing technology.

## Editing the model

1. Edit the canonical fields in `data/cv.json`. Locale definitions come from `scripts/lib/i18n.js`.
2. Run `npm run dsl:sync` to update the specification and review its diff. `npm run dsl:export` is an alias.
3. Run `npm run dsl:check` to validate the specification and compare every projected value and selection order with the current data. Formatting and comments have no effect on the comparison.

Use `npm run dsl:validate` to validate the specification on its own, or `npm run dsl:ast` to print the compiled declarations as JSON. Each command accepts an alternate specification path, for example `npm run dsl:validate -- ./draft.cvdsl`.
