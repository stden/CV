(function initAcademyEngine(root, factory) {
    const api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.SDA_ENGINE = api;
    }
}(typeof globalThis !== 'undefined' ? globalThis : this, () => {
    const DAY_MS = 86_400_000;
    const BOX_INTERVALS_DAYS = { 1: 0, 2: 1, 3: 3, 4: 7 };

    function cloneState(state) {
        return JSON.parse(JSON.stringify(state || createInitialState()));
    }

    function timestamp(value) {
        if (typeof value === 'number' && Number.isFinite(value)) return value;
        const parsed = value ? Date.parse(value) : Date.now();
        return Number.isFinite(parsed) ? parsed : Date.now();
    }

    function createInitialState() {
        return {
            version: 1,
            quizAttempts: {},
            interviewScores: {},
            errorQueue: {},
            history: [],
        };
    }

    function advanceErrorQueue(errorQueue, key, meta, isSuccess, ts) {
        const current = errorQueue[key];
        if (!isSuccess) {
            errorQueue[key] = {
                key,
                kind: meta.kind,
                chapterId: meta.chapterId,
                itemId: meta.itemId,
                box: 1,
                streak: 0,
                mastered: false,
                wrongCount: (current?.wrongCount || 0) + 1,
                lastWrongIndex: meta.lastWrongIndex ?? null,
                lastReviewedAt: ts,
                nextReviewAt: ts,
            };
            return;
        }
        if (!current) return;
        const nextBox = Math.min(4, (current.box || 1) + 1);
        const days = BOX_INTERVALS_DAYS[nextBox] ?? 7;
        errorQueue[key] = {
            ...current,
            box: nextBox,
            streak: (current.streak || 0) + 1,
            mastered: nextBox >= 4,
            lastReviewedAt: ts,
            nextReviewAt: ts + days * DAY_MS,
        };
    }

    function recordQuizAnswer(state, { chapterId, questionId, selectedIndex, correctIndex, now }) {
        if (!chapterId || !questionId || !Number.isInteger(selectedIndex) || !Number.isInteger(correctIndex)) {
            throw new Error('INVALID_QUIZ_ATTEMPT');
        }
        const next = cloneState(state);
        const ts = timestamp(now);
        const correct = selectedIndex === correctIndex;
        const prev = next.quizAttempts[questionId];
        next.quizAttempts[questionId] = {
            chapterId,
            questionId,
            selectedIndex,
            correctIndex,
            correct,
            attempts: (prev?.attempts || 0) + 1,
            correctCount: (prev?.correctCount || 0) + (correct ? 1 : 0),
            updatedAt: ts,
        };
        advanceErrorQueue(
            next.errorQueue,
            `quiz:${questionId}`,
            { kind: 'quiz', chapterId, itemId: questionId, lastWrongIndex: correct ? null : selectedIndex },
            correct,
            ts,
        );
        next.history.push({ type: 'quiz', chapterId, itemId: questionId, correct, at: ts });
        if (next.history.length > 200) next.history = next.history.slice(-200);
        return next;
    }

    function recordInterviewAttempt(state, { chapterId, promptId, rubricChecks, totalRubricPoints = 4, userNotes = '', now }) {
        if (!chapterId || !promptId || !Number.isFinite(rubricChecks) || totalRubricPoints <= 0) {
            throw new Error('INVALID_INTERVIEW_ATTEMPT');
        }
        const clampedChecks = Math.max(0, Math.min(totalRubricPoints, rubricChecks));
        const score = Math.round((clampedChecks / totalRubricPoints) * 5 * 10) / 10;
        const next = cloneState(state);
        const ts = timestamp(now);
        const prev = next.interviewScores[promptId];
        next.interviewScores[promptId] = {
            chapterId,
            promptId,
            score,
            rubricChecks: clampedChecks,
            totalRubricPoints,
            userNotes: String(userNotes || '').slice(0, 4000),
            attempts: (prev?.attempts || 0) + 1,
            updatedAt: ts,
        };
        const passed = score >= 4;
        advanceErrorQueue(
            next.errorQueue,
            `interview:${promptId}`,
            { kind: 'interview', chapterId, itemId: promptId },
            passed,
            ts,
        );
        next.history.push({ type: 'interview', chapterId, itemId: promptId, score, at: ts });
        if (next.history.length > 200) next.history = next.history.slice(-200);
        return next;
    }

    function ratingLevel(rating, assessed) {
        if (!assessed) return 'Unassessed';
        if (rating >= 85) return 'Senior Ready';
        if (rating >= 65) return 'Competent';
        return 'Developing';
    }

    function computeTopicRatings(chapters, state) {
        const current = state || createInitialState();
        const quizAttempts = Object.values(current.quizAttempts || {});
        const interviewScores = Object.values(current.interviewScores || {});
        const errorEntries = Object.values(current.errorQueue || {});

        return chapters.map((chapter) => {
            const quizTotal = (chapter.quiz || []).length;
            const interviewTotal = (chapter.interviewPrompts || []).length;
            const chQuizzes = quizAttempts.filter((a) => a.chapterId === chapter.id);
            const chInterviews = interviewScores.filter((a) => a.chapterId === chapter.id);
            const chErrors = errorEntries.filter((e) => e.chapterId === chapter.id && !e.mastered);
            const box1Errors = chErrors.filter((e) => e.box === 1).length;

            const quizAnswered = chQuizzes.length;
            const quizCorrect = chQuizzes.filter((a) => a.correct).length;
            const quizAccuracy = quizAnswered > 0 ? Math.round((quizCorrect / quizTotal) * 100) : null;

            const interviewCompleted = chInterviews.length;
            const interviewAvg = interviewCompleted > 0
                ? Math.round((chInterviews.reduce((s, a) => s + a.score, 0) / interviewTotal) * 10) / 10
                : null;
            const interviewPct = interviewAvg !== null ? Math.min(100, Math.round((interviewAvg / 5) * 100)) : null;

            const assessed = quizAnswered > 0 || interviewCompleted > 0;
            let rawScore = 0;
            if (quizAccuracy !== null && interviewPct !== null) {
                rawScore = 0.6 * quizAccuracy + 0.4 * interviewPct;
            } else if (quizAccuracy !== null) {
                rawScore = quizAccuracy;
            } else if (interviewPct !== null) {
                rawScore = interviewPct;
            }

            const penalty = assessed ? Math.min(20, box1Errors * 5) : 0;
            const rating = assessed ? Math.max(0, Math.min(100, Math.round(rawScore - penalty))) : 0;

            return {
                chapterId: chapter.id,
                number: chapter.number,
                topic: chapter.topic,
                title: chapter.title,
                quizAnswered,
                quizCorrect,
                quizTotal,
                quizAccuracy,
                interviewCompleted,
                interviewTotal,
                interviewAvg,
                activeErrors: chErrors.length,
                box1Errors,
                rating,
                level: ratingLevel(rating, assessed),
            };
        });
    }

    function computeOverallSummary(chapters, state, now) {
        const ratings = computeTopicRatings(chapters, state);
        const assessed = ratings.filter((r) => r.level !== 'Unassessed');
        const overallRating = assessed.length
            ? Math.round(ratings.reduce((sum, r) => sum + r.rating, 0) / ratings.length)
            : 0;
        const weakestTopics = [...ratings]
            .sort((a, b) => a.rating - b.rating || b.activeErrors - a.activeErrors || a.number - b.number)
            .slice(0, 3);
        const ts = timestamp(now);
        const allErrors = Object.values((state || createInitialState()).errorQueue || {}).filter((e) => !e.mastered);
        const dueNowCount = allErrors.filter((e) => e.nextReviewAt <= ts).length;

        return {
            overallRating,
            assessedChapters: assessed.length,
            totalChapters: chapters.length,
            totalQuizzesAnswered: Object.keys((state || {}).quizAttempts || {}).length,
            totalInterviewsCompleted: Object.keys((state || {}).interviewScores || {}).length,
            activeErrorCount: allErrors.length,
            dueNowCount,
            weakestTopics,
            ratings,
        };
    }

    function getDueErrors(state, { now, includeFuture = false } = {}) {
        const ts = timestamp(now);
        return Object.values((state || createInitialState()).errorQueue || {})
            .filter((entry) => !entry.mastered && (includeFuture || entry.nextReviewAt <= ts))
            .sort((a, b) => a.box - b.box || b.wrongCount - a.wrongCount || a.nextReviewAt - b.nextReviewAt);
    }

    function exportState(state) {
        return JSON.stringify(state || createInitialState(), null, 2);
    }

    function importState(jsonString) {
        let parsed;
        try {
            parsed = JSON.parse(jsonString);
        } catch {
            throw new Error('INVALID_ACADEMY_STATE_JSON');
        }
        if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed) || parsed.version !== 1
            || typeof parsed.quizAttempts !== 'object' || typeof parsed.interviewScores !== 'object'
            || typeof parsed.errorQueue !== 'object') {
            throw new Error('INVALID_ACADEMY_STATE_SCHEMA');
        }
        return {
            version: 1,
            quizAttempts: parsed.quizAttempts,
            interviewScores: parsed.interviewScores,
            errorQueue: parsed.errorQueue,
            history: Array.isArray(parsed.history) ? parsed.history.slice(-200) : [],
        };
    }

    return {
        createInitialState,
        recordQuizAnswer,
        recordInterviewAttempt,
        computeTopicRatings,
        computeOverallSummary,
        getDueErrors,
        exportState,
        importState,
    };
}));
