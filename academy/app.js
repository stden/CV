(function bootAcademyApp() {
    const STORAGE_KEY = 'sda_academy_state_v1';
    const chapters = window.SDA_CHAPTERS || [];
    const engine = window.SDA_ENGINE;

    function escapeHtml(value) {
        return String(value ?? '')
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function loadState() {
        try {
            const raw = window.localStorage.getItem(STORAGE_KEY);
            return raw ? engine.importState(raw) : engine.createInitialState();
        } catch {
            return engine.createInitialState();
        }
    }

    let state = loadState();
    let activeTab = 'overview';
    let activeChapterId = chapters[0]?.id || '';
    let activeInterviewId = chapters[0]?.interviewPrompts?.[0]?.id || '';
    let timerSeconds = 0;
    let timerHandle = null;

    function saveState(next) {
        state = next;
        try {
            window.localStorage.setItem(STORAGE_KEY, engine.exportState(state));
        } catch {
            // Ignore quota errors in private browsing mode.
        }
        renderAll();
    }

    function levelClass(level) {
        if (level === 'Senior Ready') return 'senior';
        if (level === 'Competent') return 'competent';
        if (level === 'Developing') return 'developing';
        return '';
    }

    function renderOverview(summary) {
        document.getElementById('overview-cards').innerHTML = [
            ['Overall Rating', `${summary.overallRating} / 100`],
            ['Chapters Assessed', `${summary.assessedChapters} / ${summary.totalChapters}`],
            ['Quizzes Answered', String(summary.totalQuizzesAnswered)],
            ['Active Errors / Due', `${summary.activeErrorCount} / ${summary.dueNowCount}`],
        ].map(([label, val]) => `<div class="sda-card"><span class="sda-stat-label">${escapeHtml(label)}</span><strong>${escapeHtml(val)}</strong></div>`).join('');

        const weakText = summary.weakestTopics
            .map((t) => `${escapeHtml(t.number)}. ${escapeHtml(t.topic)} (${t.rating}/100, ${t.activeErrors} active errors)`)
            .join(' · ');
        document.getElementById('overview-focus').innerHTML = `
            <strong>Recommended Next Focus:</strong> ${weakText}
            ${summary.dueNowCount > 0 ? `<div style="margin-top:8px"><button type="button" class="sda-btn primary" id="btn-jump-errors">Review ${summary.dueNowCount} Due Error(s)</button></div>` : ''}
        `;

        document.getElementById('ratings-table').innerHTML = summary.ratings.map((r) => `
            <div class="sda-card">
                <div style="display:flex;justify-content:space-between;gap:8px;align-items:center">
                    <strong>${r.number}. ${escapeHtml(r.topic)}</strong>
                    <span class="sda-level ${levelClass(r.level)}">${escapeHtml(r.level)} (${r.rating}/100)</span>
                </div>
                <div class="sda-bar-track"><div class="sda-bar-fill" style="width:${r.rating}%"></div></div>
                <p class="sda-muted" style="margin:0">
                    Quiz: ${r.quizCorrect}/${r.quizTotal} · Mock Interviews: ${r.interviewCompleted}/${r.interviewTotal} · Active errors: ${r.activeErrors}
                </p>
                <div style="margin-top:10px">
                    <button type="button" class="sda-btn secondary open-chapter-btn" data-chapter="${escapeHtml(r.chapterId)}">Open Chapter</button>
                </div>
            </div>
        `).join('');
    }

    function renderChapterList() {
        document.getElementById('chapter-list').innerHTML = chapters.map((ch) => `
            <li>
                <button type="button" class="sda-chapter-btn ${ch.id === activeChapterId ? 'active' : ''}" data-chapter="${escapeHtml(ch.id)}">
                    ${ch.number}. ${escapeHtml(ch.title)}
                </button>
            </li>
        `).join('');
    }

    function renderChapterBody() {
        const ch = chapters.find((item) => item.id === activeChapterId) || chapters[0];
        if (!ch) return;

        const sectionsHtml = ch.sections.map((sec) => `
            <section class="sda-card">
                <h3>${escapeHtml(sec.heading)}</h3>
                ${sec.paragraphs.map((p) => `<p>${escapeHtml(p)}</p>`).join('')}
                ${sec.keyTakeaways?.length ? `<ul>${sec.keyTakeaways.map((k) => `<li>${escapeHtml(k)}</li>`).join('')}</ul>` : ''}
                ${(sec.codeExamples || []).map((ex, idx) => `
                    <div class="sda-code-wrap">
                        <div class="sda-code-head">
                            <span>${escapeHtml(ex.title)} (${escapeHtml(ex.language)})</span>
                            <button type="button" class="sda-btn secondary copy-code-btn" data-code-id="${escapeHtml(ch.id)}-${idx}-${escapeHtml(sec.heading)}">Copy</button>
                        </div>
                        <pre><code>${escapeHtml(ex.code)}</code></pre>
                        ${ex.explanation ? `<p class="sda-muted" style="padding:0 14px 12px;margin:0">${escapeHtml(ex.explanation)}</p>` : ''}
                    </div>
                `).join('')}
            </section>
        `).join('');

        const quizHtml = ch.quiz.map((q, qi) => {
            const attempt = state.quizAttempts[q.id];
            return `
                <div class="sda-quiz-item" data-question="${escapeHtml(q.id)}">
                    <p><strong>Q${qi + 1}.</strong> ${escapeHtml(q.question)}</p>
                    ${q.options.map((opt, oi) => {
                        let cls = '';
                        if (attempt) {
                            if (oi === q.correctIndex) cls = 'correct';
                            else if (oi === attempt.selectedIndex && !attempt.correct) cls = 'wrong';
                        }
                        return `<button type="button" class="sda-option quiz-opt-btn ${cls}" data-chapter="${escapeHtml(ch.id)}" data-qid="${escapeHtml(q.id)}" data-oi="${oi}" data-correct="${q.correctIndex}">${escapeHtml(opt)}</button>`;
                    }).join('')}
                    ${attempt ? `<div class="sda-feedback"><strong>${attempt.correct ? 'Correct' : 'Needs Review (added to Error Queue)'}:</strong> ${escapeHtml(q.explanation)}</div>` : ''}
                </div>
            `;
        }).join('');

        document.getElementById('chapter-content').innerHTML = `
            <div class="sda-card">
                <p class="sda-eyebrow">Chapter ${ch.number} · ${escapeHtml(ch.topic)} · ~${ch.estimatedMinutes} min</p>
                <h2 style="margin:6px 0 8px">${escapeHtml(ch.title)}</h2>
                <p class="sda-muted" style="margin:0">${escapeHtml(ch.summary)}</p>
            </div>
            ${sectionsHtml}
            <section class="sda-card">
                <h3>Chapter Assessment (4 Questions)</h3>
                <p class="sda-muted">Missed questions automatically enter Leitner Box 1 in the Error Repetition Queue.</p>
                ${quizHtml}
            </section>
        `;
    }

    function renderErrors() {
        const includeFuture = document.getElementById('chk-include-future').checked;
        const errors = engine.getDueErrors(state, { includeFuture });
        const container = document.getElementById('errors-container');
        if (!errors.length) {
            container.innerHTML = '<div class="sda-card"><strong>No unresolved errors match this filter.</strong> Answer chapter quizzes or run mock interviews to populate targeted drills.</div>';
            return;
        }
        container.innerHTML = errors.map((err) => {
            const ch = chapters.find((c) => c.id === err.chapterId);
            if (!ch) return '';
            const dueLabel = err.nextReviewAt <= Date.now() ? 'Due now' : `Scheduled ${new Date(err.nextReviewAt).toLocaleDateString()}`;
            if (err.kind === 'quiz') {
                const q = ch.quiz.find((item) => item.id === err.itemId);
                if (!q) return '';
                return `
                    <div class="sda-card">
                        <p class="sda-eyebrow">Quiz · Chapter ${ch.number}: ${escapeHtml(ch.topic)} · Box ${err.box}/3 · ${escapeHtml(dueLabel)}</p>
                        <p><strong>${escapeHtml(q.question)}</strong></p>
                        ${q.options.map((opt, oi) => `<button type="button" class="sda-option quiz-opt-btn" data-chapter="${escapeHtml(ch.id)}" data-qid="${escapeHtml(q.id)}" data-oi="${oi}" data-correct="${q.correctIndex}">${escapeHtml(opt)}</button>`).join('')}
                    </div>
                `;
            }
            const prompt = ch.interviewPrompts.find((p) => p.id === err.itemId);
            if (!prompt) return '';
            return `
                <div class="sda-card">
                    <p class="sda-eyebrow">Interview (${escapeHtml(prompt.type)}) · Chapter ${ch.number}: ${escapeHtml(ch.topic)} · Box ${err.box}/3 · ${escapeHtml(dueLabel)}</p>
                    <p><strong>${escapeHtml(prompt.question)}</strong></p>
                    <button type="button" class="sda-btn primary open-interview-btn" data-pid="${escapeHtml(prompt.id)}">Practice This Prompt Now</button>
                </div>
            `;
        }).join('');
    }

    function allPromptsOrdered(filterMode, summary) {
        const all = chapters.flatMap((ch) => ch.interviewPrompts.map((p) => ({ ch, prompt: p })));
        if (filterMode === 'weakest') {
            const rank = new Map(summary.ratings.slice().sort((a, b) => a.rating - b.rating).map((r, i) => [r.chapterId, i]));
            return [...all].sort((a, b) => (rank.get(a.ch.id) ?? 99) - (rank.get(b.ch.id) ?? 99));
        }
        return filterMode === 'all' ? all : all.filter(({ ch }) => ch.id === filterMode);
    }

    function renderInterview(summary) {
        const select = document.getElementById('interview-filter');
        if (select.options.length === 2) {
            for (const ch of chapters) {
                const opt = document.createElement('option');
                opt.value = ch.id;
                opt.textContent = `${ch.number}. ${ch.topic}`;
                select.appendChild(opt);
            }
        }
        const list = allPromptsOrdered(select.value, summary);
        const current = list.find(({ prompt }) => prompt.id === activeInterviewId) || list[0];
        if (!current) return;
        activeInterviewId = current.prompt.id;

        const saved = state.interviewScores[current.prompt.id];
        document.getElementById('interview-container').innerHTML = `
            <div class="sda-card">
                <div class="sda-toolbar" style="margin-bottom:8px">
                    <span class="sda-eyebrow">Chapter ${current.ch.number} · ${escapeHtml(current.ch.topic)} · ${escapeHtml(current.prompt.type)}</span>
                    <span class="sda-muted">Timer: <strong id="interview-timer">${Math.floor(timerSeconds / 60)}m ${timerSeconds % 60}s</strong></span>
                </div>
                <h3 style="margin-top:0">${escapeHtml(current.prompt.question)}</h3>
                <label class="sda-muted" for="interview-notes">Draft your English answer / system design outline (before checking rubric):</label>
                <textarea id="interview-notes" class="sda-textarea" placeholder="Structure your answer (context, trade-offs, failure modes, concurrency/DB/security boundaries)...">${escapeHtml(saved?.userNotes || '')}</textarea>
                <div class="sda-actions" style="margin-top:12px">
                    <button type="button" id="btn-reveal-rubric" class="sda-btn secondary">Reveal Senior Expectations &amp; Sample Answer</button>
                </div>
                <div id="rubric-reveal" style="display:none;margin-top:16px;border-top:1px solid var(--border);padding-top:14px">
                    <p><strong>What a Senior Interviewer Expects:</strong> ${escapeHtml(current.prompt.seniorExpectations)}</p>
                    <p><strong>Sample Senior Reference Answer:</strong> ${escapeHtml(current.prompt.sampleAnswer)}</p>
                    <p><strong>Self-Grade Checklist (below 4/4 sends prompt to Error Queue):</strong></p>
                    <ul class="sda-rubric-list">
                        ${current.prompt.rubricPoints.map((pt, idx) => `
                            <li><label><input type="checkbox" class="rubric-chk" value="${idx}"> ${escapeHtml(pt)}</label></li>
                        `).join('')}
                    </ul>
                    <button type="button" id="btn-save-interview" class="sda-btn primary" data-chapter="${escapeHtml(current.ch.id)}" data-pid="${escapeHtml(current.prompt.id)}" data-total="${current.prompt.rubricPoints.length}">Save Self-Assessment</button>
                    ${saved ? `<span class="sda-muted" style="margin-left:10px">Last saved score: <strong>${saved.score}/5</strong></span>` : ''}
                </div>
            </div>
        `;
    }

    function renderAll() {
        const summary = engine.computeOverallSummary(chapters, state);
        document.getElementById('hdr-rating').textContent = `${summary.overallRating}/100`;
        document.getElementById('hdr-due').textContent = String(summary.dueNowCount);
        document.getElementById('tab-err-badge').textContent = String(summary.activeErrorCount);

        for (const tab of document.querySelectorAll('.sda-tab')) {
            tab.classList.toggle('active', tab.dataset.tab === activeTab);
        }
        for (const panel of document.querySelectorAll('.sda-panel')) {
            panel.classList.toggle('active', panel.id === `panel-${activeTab}`);
        }

        renderOverview(summary);
        renderChapterList();
        renderChapterBody();
        renderErrors();
        renderInterview(summary);
    }

    document.addEventListener('click', (event) => {
        const tabBtn = event.target.closest('.sda-tab');
        if (tabBtn) {
            activeTab = tabBtn.dataset.tab;
            renderAll();
            return;
        }
        if (event.target.id === 'btn-jump-errors') {
            activeTab = 'errors';
            renderAll();
            return;
        }
        const chBtn = event.target.closest('.sda-chapter-btn, .open-chapter-btn');
        if (chBtn) {
            activeChapterId = chBtn.dataset.chapter;
            activeTab = 'textbook';
            renderAll();
            return;
        }
        const quizBtn = event.target.closest('.quiz-opt-btn');
        if (quizBtn) {
            saveState(engine.recordQuizAnswer(state, {
                chapterId: quizBtn.dataset.chapter,
                questionId: quizBtn.dataset.qid,
                selectedIndex: Number(quizBtn.dataset.oi),
                correctIndex: Number(quizBtn.dataset.correct),
            }));
            return;
        }
        const copyBtn = event.target.closest('.copy-code-btn');
        if (copyBtn && navigator.clipboard) {
            const pre = copyBtn.closest('.sda-code-wrap')?.querySelector('pre');
            if (pre) navigator.clipboard.writeText(pre.textContent || '');
            return;
        }
        const openInt = event.target.closest('.open-interview-btn');
        if (openInt) {
            activeInterviewId = openInt.dataset.pid;
            activeTab = 'interview';
            timerSeconds = 0;
            renderAll();
            return;
        }
        if (event.target.id === 'btn-reveal-rubric') {
            const box = document.getElementById('rubric-reveal');
            if (box) box.style.display = 'block';
            return;
        }
        if (event.target.id === 'btn-save-interview') {
            const checks = document.querySelectorAll('.rubric-chk:checked').length;
            const total = Number(event.target.dataset.total || 4);
            const notes = document.getElementById('interview-notes')?.value || '';
            saveState(engine.recordInterviewAttempt(state, {
                chapterId: event.target.dataset.chapter,
                promptId: event.target.dataset.pid,
                rubricChecks: checks,
                totalRubricPoints: total,
                userNotes: notes,
            }));
            return;
        }
        if (event.target.id === 'btn-next-interview') {
            const summary = engine.computeOverallSummary(chapters, state);
            const list = allPromptsOrdered(document.getElementById('interview-filter').value, summary);
            const idx = list.findIndex(({ prompt }) => prompt.id === activeInterviewId);
            const next = list[(idx + 1) % list.length];
            if (next) activeInterviewId = next.prompt.id;
            timerSeconds = 0;
            renderAll();
            return;
        }
        if (event.target.id === 'btn-export') {
            const blob = new Blob([engine.exportState(state)], { type: 'application/json' });
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            a.download = 'senior-developer-academy-progress.json';
            a.click();
            URL.revokeObjectURL(url);
            return;
        }
        if (event.target.id === 'btn-reset') {
            saveState(engine.createInitialState());
        }
    });

    document.getElementById('chk-include-future').addEventListener('change', () => renderErrors());
    document.getElementById('interview-filter').addEventListener('change', () => {
        activeInterviewId = '';
        timerSeconds = 0;
        renderAll();
    });
    document.getElementById('input-import').addEventListener('change', async (event) => {
        const file = event.target.files?.[0];
        if (!file) return;
        try {
            const text = await file.text();
            saveState(engine.importState(text));
        } catch {
            // Ignore malformed user uploads cleanly.
        }
    });

    timerHandle = window.setInterval(() => {
        if (activeTab !== 'interview') return;
        timerSeconds++;
        const el = document.getElementById('interview-timer');
        if (el) el.textContent = `${Math.floor(timerSeconds / 60)}m ${timerSeconds % 60}s`;
    }, 1000);
    window.addEventListener('beforeunload', () => clearInterval(timerHandle));

    renderAll();
}());
