# Senior Developer Academy

Standalone, zero-PII engineering learning platform for Senior Java, Backend, Distributed Systems, Banking Architecture, and Application Security interview readiness.

## Features

1. **10 Complete Textbook Chapters** (`academy/data/chapters.js`)
   - Java Core & JVM Internals (`JEP 444`, G1 vs ZGC, JFR)
   - Java Concurrency & Lock-Free Coordination
   - Algorithms & Java Live Coding Patterns
   - Spring Boot Internals & Clean / Hexagonal Architecture
   - PostgreSQL Internals, Indexing & Concurrency Control
   - Apache Kafka, Transactional Outbox & Idempotent Consumers
   - Distributed Systems & Senior System Design
   - Banking & Financial Systems Architecture (Double-Entry Ledger, Hold/Capture, ISO 20022, Reconciliation)
   - Application Security for Enterprise & Financial APIs (OAuth 2.1, BOLA/IDOR, SSRF, PSD2 SCA, PII redaction)
   - Containers, Kubernetes, Cloud Resilience & Testing Strategy
2. **40 Chapter Quiz Questions** (4 per chapter) with instant feedback and engineering explanations.
3. **20 Interactive Mock Interview Scenarios** (Technical Core, Live Coding, System Design, Banking, Security) with Senior-level expectations, 4-point grading rubrics, and reference answers.
4. **Personal Knowledge Rating Engine** (`academy/engine.js`) computing 0–100 mastery scores per topic and overall readiness.
5. **Leitner Spaced-Repetition Error Queue** tracking missed quiz questions and weak interview scenarios (`Box 1 -> Box 2 (+1d) -> Box 3 (+3d) -> Mastered (+7d)`), with JSON export/import backup.

## Usage

Start the local server:

```bash
npm run academy
```

Then open `http://localhost:4180/` in your browser (or open `academy/index.html` directly). Progress is stored in browser `localStorage` and can be exported or imported as JSON.
