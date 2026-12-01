# Domain Model & Declarative Site DSL (`CVDSL`)

This document explains the domain model of **`stden/CV`** and the declarative domain-specific language ([`domain/portfolio.cvdsl`](../domain/portfolio.cvdsl)) implemented in [`scripts/lib/cv-dsl.js`](../scripts/lib/cv-dsl.js).

> Both `domain/portfolio.cvdsl` and `docs/DOMAIN_MODEL.md` are repository engineering artifacts and are excluded from the public `_site/` release manifest.

---

## 1. Bounded Contexts Architecture

`stden/CV` separates **factual career data**, **evidence/verification**, **multilingual translation**, **public web/document projection**, **confidentiality enforcement**, and **private job-application tailoring** into six explicit bounded contexts:

```mermaid
flowchart LR
  subgraph S["Canonical Identity & Career Ledger"]
    CV["data/cv.json"]
    ART["data/articles.json"]
    DSL["domain/portfolio.cvdsl"]
  end

  subgraph E["Evidence & Verification Context"]
    VER["scripts/verify-projects.js"]
    CACHE[".build/github-project-verification.json"]
  end

  subgraph L["Localization Context"]
    LOC["data/locales/en,et,de,ru"]
    I18N["scripts/lib/i18n.js"]
  end

  subgraph P["Public Projection & Publishing Context"]
    B1["build-site.js / build-pdfs.js"]
    B2["build-profile.js / build-articles.js"]
    B3["build-project-diagrams.js / build-tech-pages.js"]
    SITE["_site/ (190 allowlisted files)"]
  end

  subgraph C["Confidentiality & Release Gate"]
    CONF["scripts/check-confidentiality.js"]
    STAGE["scripts/stage-public.js"]
    PRIV[".private/confidential-denylist.txt"]
  end

  subgraph J["Private Recruitment Matching Context"]
    VAC["scripts/lib/vacancy.js"]
    MATCH["scripts/lib/vacancy-match.js"]
    APPS["applications/ (gitignored)"]
  end

  CV ---|"dsl:check parity"| DSL
  VER --> CACHE
  CV --> B1
  CV --> B2
  CV --> B3
  ART --> B2
  CACHE --> B1
  CACHE --> B2
  LOC --> I18N
  I18N --> B1
  B1 --> STAGE
  B2 --> STAGE
  B3 --> STAGE
  PRIV --> CONF
  CONF --> STAGE
  STAGE --> SITE
  CV --> MATCH
  VAC --> MATCH
  MATCH --> APPS
```

---

## 2. Core Entity-Relationship Diagram

Every cross-aggregate link uses stable string identifiers (`id`, `slug`, `name`) so localization, targeted resumes, machine-readable JSON, HTML pages, and PDFs never drift:

```mermaid
erDiagram
  Portfolio ||--|| Candidate : "presents"
  Portfolio ||--|| PublicPolicy : "governs public exports"
  Candidate ||--o{ Experience : "reports"
  SkillGroup ||--o{ Skill : "groups"
  Skill }o--|| Technology : "optional tech_slug"
  Skill ||--|{ Evidence : "justified by"
  Evidence }o--o| Experience : "employment ref"
  Evidence }o--o| CaseStudy : "independent ref"
  Evidence }o--o| PublicProject : "public-repository url"
  CaseStudy }o--o| ArchitectureDiagram : "diagramSlug"
  CaseStudy }o--o| PublicProject : "mapped via caseRepositoryNames"
  RoleAlignment }o--|{ Skill : "competencyIds"
  CvVariant }o--|{ SkillGroup : "skillCategoryOrder / skillGroups"
  CvVariant }o--|{ CaseStudy : "caseStudyIds"
  CvVariant }o--|{ PublicProject : "githubProjectNames"
  Article }o--o| CaseStudy : "related.route"
```

---

## 3. Aggregates, Value Objects & Domain Invariants

| Aggregate / Entity | Stable Identity | Verification / Trust Semantics | Key Invariants Enforced |
| --- | --- | --- | --- |
| **`Portfolio`** | `"stden-cv"` | Canonical metadata | `base_url` is HTTPS under GitHub Pages; `revision` uses ISO `YYYY-MM-DD`; canonical locale is `en`; supported locales are `[en, et, de, ru]`. |
| **`Candidate`** | `"Denis Stepulenok"` | Public identity | `open_to_work` (`profile.availability.showOpenToWork`) stays `false` unless explicitly approved. Contact links cover only public profiles and public email. |
| **`Experience`** | `id` (e.g. `kuehne-nagel`, `taxify-bolt`, `oracle`) | **Always `candidate-reported`** | Private employer infrastructure, internal project names, and metrics cannot be published. `verifiedAchievements` require explicit `publicApproved: true` before rendering. |
| **`SkillGroup` & `Skill`** | `group.id`, `skill.id` (51 items across 6 groups) | Mixed per `evidence` edge | Tier must be in `{core, additional, personal, familiarity}`. Every skill declares >= 1 typed `evidence` edge: `employment` -> `candidate-reported`, `public-repository` -> `public-source-link-verified` / `candidate-described`, `independent` -> `independent-project`, `listed` -> `candidate-listed`. Familiarity items are never promoted to employer experience during vacancy matching. |
| **`PublicProject`** | `name` (6 GitHub repos) | Verified via `.build/github-project-verification.json` | GitHub URL must match `https://github.com/stden/<repo>`. Unreachable CI leaves status as `Not verified` (fail-closed, never fabricated green). |
| **`CaseStudy` & `ArchitectureDiagram`** | `case.id`, `diagram.slug` | Strictly non-employer provenance | **NDA Gate:** `origin` and `provenance.kind` must pair strictly as `personal` <-> `independent-personal`, `open-source` <-> `authorised-open-source`, or `educational-example` <-> `independent-educational`. |
| **`RoleAlignment`** | `id` (6 target roles) | Explicit competencies + gaps | Lives under `publicProfile.roleAlignment`. Maps `competencyIds`, `limitations`, and `requiresConfirmation`. **Never** carries synthetic fit/match percentages or hire probabilities. |
| **`CvVariant`** | `slug` (8 variants + 4 locales) | Allowlisted view projection | Selects curated `skillCategoryOrder`/`skillGroups`, `skillNames`, `caseStudyIds`, `githubProjectNames`, `includeCompactRoles`, and output `pdfFilename`. |
| **`Article`** | `slug` | Independent dated research | Published English technical notes (`data/articles.json`) citing public repos or independent architecture diagrams. |
| **`PublicPolicy`** | `publicProfile` block | Explicit export allowlist | Controls exactly which `employmentIds`, `projectNames`, `skillIds`, and `caseRepositoryNames` appear in `candidate.json`, `skills-evidence.json`, `role-alignment.json`, `resume.md`, `resume.txt`, and `llms.txt`. |

### Private Matching vs Public Publishing Boundary

- **`scripts/lib/vacancy-match.js`** classifies vacancy requirements against the candidate's `skills` tiers **solely inside the private `applications/` flow (`npm run cv:job`)**:
  - `core` / `additional` -> employer-backed match
  - `personal` -> independent project match (never relabeled as commercial production work)
  - `familiarity` -> requires confirmation (never promoted to proven experience)
  - Prompt-injection strings inside imported job descriptions are stripped as plain data.
- **`scripts/stage-public.js` + `scripts/check-confidentiality.js`** rebuild `_site/` from the closed `publicFiles(data)` manifest so private `.private/`, `applications/`, `domain/`, and `docs/` never reach production.

---

## 4. `CVDSL` Concrete Grammar & CLI

### Simplified Grammar (EBNF)

```ebnf
program        := declaration* ;
declaration    := top_keyword ident_or_str [ "in" ident ] "{" statement* "}" ;
statement      := keyword arg* [ "{" statement* "}" ] ;
arg            := STRING | NUMBER | BOOL | DIMENSION | WORD | list ;
list           := "[" [ arg ( "," arg )* ] "]" ;
DIMENSION      := DIGITS "x" DIGITS ;
```

Top-level declarations supported by `scripts/lib/cv-dsl.js`:
`portfolio`, `candidate`, `experience`, `technology`, `diagram`, `case_study`, `project`, `skill_group`, `skill <id> in <group_id>`, `role_alignment`, `variant`, `article`, `public_policy`.

### CLI Commands

```sh
npm run dsl:export   # Generate domain/portfolio.cvdsl from data/cv.json + data/articles.json
npm run dsl:check    # Parse domain/portfolio.cvdsl, validate domain/NDA invariants, and verify parity
npm run dsl:ast      # Output compiled typed Domain IR as formatted JSON
```
