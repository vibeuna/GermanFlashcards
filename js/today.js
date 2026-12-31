/* Today lesson flow: reviews, sequenced lessons, import, share, backup. */
(function () {
    'use strict';

    const LESSON_KEY = 'germanFlashcardsLessons';
    const DELETED_KEY = 'germanFlashcardsDeleted';
    const BACKUP_FORMAT = 'german-flashcards-backup';
    const PACK_FORMAT = 'german-flashcards-lessons';
    const REVIEW_SOFT_CAP_MS = 10 * 60 * 1000;
    const MAX_IMPORT_CHARS = 500000;
    const STARTER_URL = './lessons/starter.json';

    const state = {
        view: 'today',
        pack: null,
        progress: defaultProgress(),
        todayReviewActive: false,
        reviewStartedAt: 0,
        reviewCapNotified: false,
        reviewTimer: null,
        currentLessonId: null,
        videoLoaded: false,
        saveTimer: null
    };

    function defaultProgress() {
        return {
            completedIds: [],
            drafts: {},
            answers: {},
            wrongLog: [],
            feedback: {},
            generalFeedback: null,
            lastSharedLessonId: null,
            starterInstalled: false,
            importedPackIds: []
        };
    }

    function $(id) {
        return document.getElementById(id);
    }

    function escapeHtml(text) {
        const div = document.createElement('div');
        div.textContent = text == null ? '' : String(text);
        return div.innerHTML;
    }

    function cardGermanKey(german) {
        return String(german || '').trim().toLowerCase();
    }

    function loadDeletedSet() {
        try {
            const raw = localStorage.getItem(DELETED_KEY);
            const list = raw ? JSON.parse(raw) : [];
            return new Set(Array.isArray(list) ? list.map(cardGermanKey) : []);
        } catch (err) {
            return new Set();
        }
    }

    function saveDeletedSet(set) {
        localStorage.setItem(DELETED_KEY, JSON.stringify(Array.from(set)));
    }

    function rememberDeletedCard(german) {
        const set = loadDeletedSet();
        set.add(cardGermanKey(german));
        saveDeletedSet(set);
    }

    function forgetDeletedCard(german) {
        const set = loadDeletedSet();
        set.delete(cardGermanKey(german));
        saveDeletedSet(set);
    }

    function loadProgress() {
        try {
            const raw = localStorage.getItem(LESSON_KEY);
            if (!raw) {
                state.progress = defaultProgress();
                return;
            }
            const parsed = JSON.parse(raw);
            state.progress = Object.assign(defaultProgress(), parsed.progress || parsed);
            if (parsed.pack) state.pack = parsed.pack;
        } catch (err) {
            state.progress = defaultProgress();
        }
    }

    function saveProgress() {
        const payload = {
            pack: state.pack,
            progress: state.progress
        };
        localStorage.setItem(LESSON_KEY, JSON.stringify(payload));
    }

    function scheduleSave() {
        clearTimeout(state.saveTimer);
        state.saveTimer = setTimeout(saveProgress, 250);
    }

    function allLessons() {
        return (state.pack && Array.isArray(state.pack.lessons)) ? state.pack.lessons : [];
    }

    function nextLesson() {
        const done = new Set(state.progress.completedIds || []);
        return allLessons().find(function (lesson) {
            return !done.has(lesson.id);
        }) || null;
    }

    function getLesson(id) {
        return allLessons().find(function (lesson) { return lesson.id === id; }) || null;
    }

    function youtubeWatchUrl(video) {
        if (!video || !video.youtubeId) return '';
        let url = 'https://www.youtube.com/watch?v=' + encodeURIComponent(video.youtubeId);
        if (video.start) url += '&t=' + Number(video.start) + 's';
        return url;
    }

    function youtubeEmbedUrl(video) {
        const params = new URLSearchParams();
        params.set('playsinline', '1');
        params.set('rel', '0');
        params.set('modestbranding', '1');
        if (video.start) params.set('start', String(Number(video.start)));
        if (video.end) params.set('end', String(Number(video.end)));
        return 'https://www.youtube-nocookie.com/embed/' + encodeURIComponent(video.youtubeId) + '?' + params.toString();
    }

    function foldGerman(text) {
        return String(text || '')
            .trim()
            .toLowerCase()
            .replace(/\s+/g, ' ')
            .replace(/ä/g, 'ae')
            .replace(/ö/g, 'oe')
            .replace(/ü/g, 'ue')
            .replace(/ß/g, 'ss')
            .replace(/[.,!?;:]+$/g, '');
    }

    function answersMatch(given, accepted) {
        const g = foldGerman(given);
        if (!g) return false;
        return accepted.some(function (item) {
            return foldGerman(item) === g;
        });
    }

    function isPlainObject(value) {
        return value !== null && typeof value === 'object' && !Array.isArray(value);
    }

    function asString(value, max) {
        if (typeof value !== 'string') return null;
        const text = value.trim();
        if (!text || text.length > max) return null;
        return text;
    }

    function validateCard(card, path) {
        if (!isPlainObject(card)) return path + ' must be an object';
        if (!asString(card.german, 200)) return path + '.german is required';
        if (!asString(card.english, 200)) return path + '.english is required';
        if (card.example != null && typeof card.example !== 'string') return path + '.example must be text';
        if (typeof card.example === 'string' && card.example.length > 400) return path + '.example is too long';
        return null;
    }

    function validateQuestion(question, path) {
        if (!isPlainObject(question)) return path + ' must be an object';
        if (!asString(question.id, 80)) return path + '.id is required';
        if (!asString(question.prompt, 500)) return path + '.prompt is required';
        if (question.type === 'mcq') {
            if (!Array.isArray(question.choices) || question.choices.length < 2 || question.choices.length > 8) {
                return path + '.choices must have 2–8 items';
            }
            for (let i = 0; i < question.choices.length; i++) {
                if (!asString(question.choices[i], 300)) return path + '.choices[' + i + '] is invalid';
            }
            if (!Number.isInteger(question.answer) || question.answer < 0 || question.answer >= question.choices.length) {
                return path + '.answer must be a choice index';
            }
            return null;
        }
        if (question.type === 'fill') {
            if (!Array.isArray(question.answers) || question.answers.length < 1) {
                return path + '.answers must be a non-empty array';
            }
            for (let i = 0; i < question.answers.length; i++) {
                if (!asString(question.answers[i], 200)) return path + '.answers[' + i + '] is invalid';
            }
            return null;
        }
        return path + '.type must be mcq or fill';
    }

    function validateLesson(lesson, path) {
        if (!isPlainObject(lesson)) return path + ' must be an object';
        if (!asString(lesson.id, 80)) return path + '.id is required';
        if (!/^[a-zA-Z0-9._-]+$/.test(lesson.id)) return path + '.id has invalid characters';
        if (!asString(lesson.title, 160)) return path + '.title is required';
        if (['grammar', 'video', 'writing'].indexOf(lesson.type) === -1) {
            return path + '.type must be grammar, video, or writing';
        }
        if (lesson.minutes != null && (typeof lesson.minutes !== 'number' || lesson.minutes < 1 || lesson.minutes > 90)) {
            return path + '.minutes must be between 1 and 90';
        }
        if (lesson.cards != null) {
            if (!Array.isArray(lesson.cards) || lesson.cards.length > 40) return path + '.cards is invalid';
            for (let i = 0; i < lesson.cards.length; i++) {
                const err = validateCard(lesson.cards[i], path + '.cards[' + i + ']');
                if (err) return err;
            }
        }
        if (lesson.type === 'grammar') {
            if (!asString(lesson.explanation, 4000)) return path + '.explanation is required';
            if (!Array.isArray(lesson.questions) || lesson.questions.length < 1) return path + '.questions is required';
        }
        if (lesson.type === 'video') {
            if (!isPlainObject(lesson.video)) return path + '.video is required';
            if (!asString(lesson.video.youtubeId, 11) || !/^[A-Za-z0-9_-]{11}$/.test(lesson.video.youtubeId)) {
                return path + '.video.youtubeId must be an 11-character YouTube id';
            }
            if (lesson.video.start != null && (typeof lesson.video.start !== 'number' || lesson.video.start < 0)) {
                return path + '.video.start must be a number of seconds';
            }
            if (lesson.video.end != null && (typeof lesson.video.end !== 'number' || lesson.video.end < 0)) {
                return path + '.video.end must be a number of seconds';
            }
            if (lesson.questions != null && !Array.isArray(lesson.questions)) return path + '.questions must be an array';
            if (!lesson.summaryPrompt && !(lesson.questions && lesson.questions.length)) {
                return path + ' needs questions or a summaryPrompt';
            }
        }
        if (lesson.type === 'writing') {
            if (!asString(lesson.prompt, 2000)) return path + '.prompt is required';
            if (lesson.starters != null) {
                if (!Array.isArray(lesson.starters) || lesson.starters.length > 12) return path + '.starters is invalid';
                for (let i = 0; i < lesson.starters.length; i++) {
                    if (!asString(lesson.starters[i], 200)) return path + '.starters[' + i + '] is invalid';
                }
            }
        }
        if (Array.isArray(lesson.questions)) {
            if (lesson.questions.length > 20) return path + '.questions has too many items';
            for (let i = 0; i < lesson.questions.length; i++) {
                const err = validateQuestion(lesson.questions[i], path + '.questions[' + i + ']');
                if (err) return err;
            }
        }
        if (lesson.summaryPrompt != null && typeof lesson.summaryPrompt !== 'string') {
            return path + '.summaryPrompt must be text';
        }
        return null;
    }

    function validatePack(data) {
        if (!isPlainObject(data)) return { ok: false, error: 'Lesson pack must be a JSON object' };
        if (data.format && data.format !== PACK_FORMAT) {
            return { ok: false, error: 'Unknown pack format. Expected ' + PACK_FORMAT };
        }
        if (data.version != null && data.version !== 1) {
            return { ok: false, error: 'Unsupported pack version' };
        }
        if (!Array.isArray(data.lessons) || data.lessons.length < 1) {
            return { ok: false, error: 'Pack must include a non-empty lessons array' };
        }
        if (data.lessons.length > 40) return { ok: false, error: 'Pack has too many lessons' };
        const ids = new Set();
        for (let i = 0; i < data.lessons.length; i++) {
            const err = validateLesson(data.lessons[i], 'lessons[' + i + ']');
            if (err) return { ok: false, error: err };
            if (ids.has(data.lessons[i].id)) return { ok: false, error: 'Duplicate lesson id: ' + data.lessons[i].id };
            ids.add(data.lessons[i].id);
        }
        return { ok: true, pack: data };
    }

    function parsePackText(text) {
        if (typeof text !== 'string' || !text.trim()) {
            return { ok: false, error: 'Paste a lesson pack JSON object' };
        }
        if (text.length > MAX_IMPORT_CHARS) {
            return { ok: false, error: 'Lesson pack is too large' };
        }
        let data;
        try {
            data = JSON.parse(text);
        } catch (err) {
            return { ok: false, error: 'Invalid JSON: ' + err.message };
        }
        return validatePack(data);
    }

    function mergeCardsIntoDeck(cardList) {
        if (!Array.isArray(cardList) || !window.FC) return 0;
        const deleted = loadDeletedSet();
        let added = 0;
        cardList.forEach(function (item) {
            const german = String(item.german || '').trim();
            const english = String(item.english || '').trim();
            if (!german || !english) return;
            const key = cardGermanKey(german);
            if (deleted.has(key)) return;
            const exists = window.FC.cards.some(function (card) {
                return cardGermanKey(card.german) === key;
            });
            if (exists) return;
            window.FC.cards.push({
                german: german,
                english: english,
                example: String(item.example || '').trim(),
                level: 0,
                nextReview: null,
                lastReview: null
            });
            added++;
        });
        if (added) {
            window.FC.saveCards();
            window.FC.updateDisplay();
        }
        return added;
    }

    function mergeLessonCards(lesson) {
        return mergeCardsIntoDeck(lesson && lesson.cards ? lesson.cards : []);
    }

    function mergePackCards(pack) {
        let added = 0;
        (pack.lessons || []).forEach(function (lesson) {
            added += mergeLessonCards(lesson);
        });
        return added;
    }

    function installPack(pack, options) {
        const opts = options || {};
        if (!state.pack || opts.replace) {
            state.pack = {
                format: PACK_FORMAT,
                version: 1,
                packId: pack.packId || ('pack-' + Date.now()),
                title: pack.title || 'Lesson pack',
                lessons: pack.lessons.slice()
            };
        } else {
            const existingIds = new Set(state.pack.lessons.map(function (lesson) { return lesson.id; }));
            pack.lessons.forEach(function (lesson) {
                if (existingIds.has(lesson.id)) {
                    const index = state.pack.lessons.findIndex(function (item) { return item.id === lesson.id; });
                    const kept = state.pack.lessons[index];
                    state.pack.lessons[index] = Object.assign({}, lesson, { id: kept.id });
                } else {
                    state.pack.lessons.push(lesson);
                }
            });
            if (pack.title && opts.rename) state.pack.title = pack.title;
        }
        if (pack.packId && state.progress.importedPackIds.indexOf(pack.packId) === -1 && opts.imported) {
            state.progress.importedPackIds.push(pack.packId);
        }
        saveProgress();
        if (opts.mergeCards) mergePackCards(pack);
    }

    async function loadStarterPack() {
        if (state.pack && state.pack.lessons && state.pack.lessons.length) return;
        try {
            const response = await fetch(STARTER_URL, { cache: 'no-cache' });
            if (!response.ok) throw new Error('Could not load starter lessons');
            const data = await response.json();
            const checked = validatePack(data);
            if (!checked.ok) throw new Error(checked.error);
            installPack(checked.pack, { replace: true });
            state.progress.starterInstalled = true;
            saveProgress();
        } catch (err) {
            showBanner('todayBanner', 'Starter lessons could not be loaded: ' + err.message, 'error');
        }
    }

    function showBanner(id, message, kind) {
        const el = $(id);
        if (!el) return;
        el.textContent = message;
        el.className = 'import-result ' + (kind || 'success');
        el.style.display = 'block';
        el.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        clearTimeout(el._hideTimer);
        el._hideTimer = setTimeout(function () {
            el.style.display = 'none';
        }, 6000);
    }

    function hideViews() {
        ['todayView', 'cardsView', 'lessonView'].forEach(function (id) {
            const el = $(id);
            if (el) el.style.display = 'none';
        });
    }

    function setNav(view) {
        document.querySelectorAll('.app-nav button').forEach(function (btn) {
            btn.classList.toggle('active', btn.dataset.view === view);
        });
    }

    function showView(view) {
        state.view = view;
        hideViews();
        const target = view === 'cards' ? 'cardsView' : view === 'lesson' ? 'lessonView' : 'todayView';
        const el = $(target);
        if (el) el.style.display = 'block';
        setNav(view === 'lesson' ? 'today' : view);
        if (view === 'today') renderToday();
        if (view === 'cards' && window.FC) window.FC.updateDisplay();
        window.scrollTo(0, 0);
    }

    function dueCount() {
        return window.FC ? window.FC.getDueCards().length : 0;
    }

    function renderToday() {
        const due = dueCount();
        const lesson = nextLesson();
        const dueEl = $('todayDueCount');
        const lessonTitle = $('todayLessonTitle');
        const lessonMeta = $('todayLessonMeta');
        const startReviewBtn = $('todayStartReviewBtn');
        const skipBtn = $('todaySkipReviewBtn');
        const startLessonBtn = $('todayStartLessonBtn');
        const reviewDone = due === 0;

        if (dueEl) dueEl.textContent = String(due);
        const dueWord = $('todayDueWord');
        if (dueWord) dueWord.textContent = due === 1 ? 'card' : 'cards';
        if (startReviewBtn) {
            startReviewBtn.disabled = due === 0;
            startReviewBtn.textContent = due === 0 ? 'No cards due' : 'Review due cards';
        }
        if (skipBtn) skipBtn.style.display = due > 0 ? 'inline-flex' : 'none';

        if (lesson) {
            lessonTitle.textContent = lesson.title;
            lessonMeta.textContent = labelForType(lesson.type) + ' · about ' + (lesson.minutes || 20) + ' min · lesson ' +
                (allLessons().findIndex(function (item) { return item.id === lesson.id; }) + 1) +
                ' of ' + allLessons().length;
            startLessonBtn.disabled = false;
            startLessonBtn.textContent = state.progress.drafts[lesson.id] ? 'Continue lesson' : 'Start lesson';
        } else {
            lessonTitle.textContent = allLessons().length ? 'All lessons finished' : 'No lessons loaded';
            lessonMeta.textContent = allLessons().length
                ? 'Import a weekly pack to continue, or review flashcards.'
                : 'Import a lesson pack or reload to restore the starter pack.';
            startLessonBtn.disabled = true;
            startLessonBtn.textContent = 'No lesson waiting';
        }

        const skippedToday = state.progress.reviewSkippedDate === todayStamp();
        const reviewCleared = reviewDone || skippedToday;
        const stepReview = $('todayStepReview');
        const stepLesson = $('todayStepLesson');
        if (stepReview) stepReview.classList.toggle('done', reviewCleared);
        if (stepLesson) stepLesson.classList.toggle('locked', !reviewCleared);
        if (startLessonBtn && lesson) {
            startLessonBtn.disabled = !reviewCleared;
            if (!reviewCleared) startLessonBtn.textContent = 'Review or skip first';
        }
        renderPastLessons();
        renderTodayFeedbackTarget();
    }

    function renderPastLessons() {
        const list = $('pastLessonsList');
        if (!list) return;
        const done = state.progress.completedIds || [];
        const lessons = done.map(getLesson).filter(Boolean);
        if (!lessons.length) {
            list.innerHTML = '<p class="lesson-meta">No finished lessons yet.</p>';
            return;
        }
        list.innerHTML = lessons.map(function (lesson) {
            const saved = state.progress.feedback[lesson.id] && state.progress.feedback[lesson.id].text;
            return '<div class="past-lesson-row">' +
                '<div><strong>' + escapeHtml(lesson.title) + '</strong>' +
                '<span class="lesson-meta">' + escapeHtml(labelForType(lesson.type)) +
                (saved ? ' · feedback saved' : '') + '</span></div>' +
                '<button type="button" class="btn-secondary" data-reopen="' + escapeHtml(lesson.id) + '">Open</button>' +
                '</div>';
        }).join('');
        list.querySelectorAll('[data-reopen]').forEach(function (btn) {
            btn.addEventListener('click', function () {
                startLesson(btn.getAttribute('data-reopen'));
            });
        });
    }

    function lessonIdFromFeedback(text) {
        const match = String(text || '').match(/^\s*Lesson:\s*([A-Za-z0-9._-]+)/m);
        if (!match) return null;
        return getLesson(match[1]) ? match[1] : null;
    }

    function resolveFeedbackLesson(text, explicitLesson) {
        if (explicitLesson) return explicitLesson;
        const fromText = lessonIdFromFeedback(text);
        if (fromText) return getLesson(fromText);
        if (state.progress.lastSharedLessonId) return getLesson(state.progress.lastSharedLessonId);
        return null;
    }

    function renderTodayFeedbackTarget() {
        const target = $('todayFeedbackTarget');
        if (!target) return;
        const paste = ($('todayFeedbackPaste') && $('todayFeedbackPaste').value) || '';
        const lesson = resolveFeedbackLesson(paste, null);
        if (lesson) {
            target.textContent = 'This reply will be saved with: ' + lesson.title;
        } else {
            target.textContent = 'No lesson matched. This reply will be saved as general feedback.';
        }
        const saved = $('todaySavedFeedback');
        if (!saved) return;
        const general = state.progress.generalFeedback;
        if (general && general.text) {
            saved.hidden = false;
            saved.innerHTML = '<strong>Saved general feedback</strong><p>' + escapeHtml(general.text) + '</p>';
        } else {
            saved.hidden = true;
            saved.innerHTML = '';
        }
    }

    function labelForType(type) {
        if (type === 'grammar') return 'Grammar';
        if (type === 'video') return 'Video';
        if (type === 'writing') return 'Writing';
        return type;
    }

    function todayStamp() {
        const now = new Date();
        return now.getFullYear() + '-' + (now.getMonth() + 1) + '-' + now.getDate();
    }

    function startTodayReview() {
        if (!window.FC) return;
        if (window.FC.getDueCards().length === 0) return;
        state.todayReviewActive = true;
        state.reviewStartedAt = Date.now();
        state.reviewCapNotified = false;
        showView('cards');
        window.FC.startStudyMode({ fromToday: true });
        startReviewTimer();
        const skip = $('todaySkipDuringReview');
        if (skip) skip.style.display = 'block';
    }

    function startReviewTimer() {
        stopReviewTimer();
        state.reviewTimer = setInterval(function () {
            if (!state.todayReviewActive) return;
            if (!state.reviewCapNotified && Date.now() - state.reviewStartedAt >= REVIEW_SOFT_CAP_MS) {
                state.reviewCapNotified = true;
                const banner = $('reviewCapBanner');
                if (banner) banner.style.display = 'block';
            }
        }, 5000);
    }

    function stopReviewTimer() {
        if (state.reviewTimer) {
            clearInterval(state.reviewTimer);
            state.reviewTimer = null;
        }
    }

    function skipTodayReview() {
        state.progress.reviewSkippedDate = todayStamp();
        saveProgress();
        finishTodayReview(true);
    }

    function finishTodayReview(skipped) {
        stopReviewTimer();
        state.todayReviewActive = false;
        const skip = $('todaySkipDuringReview');
        if (skip) skip.style.display = 'none';
        const banner = $('reviewCapBanner');
        if (banner) banner.style.display = 'none';
        if (window.FC && window.FC.studyMode) window.FC.exitStudyMode({ stayOnToday: true });
        showView('today');
        if (!skipped) {
            const lesson = nextLesson();
            if (lesson) startLesson(lesson.id);
        }
    }

    function startLesson(id) {
        const lesson = getLesson(id) || nextLesson();
        if (!lesson) return;
        state.currentLessonId = lesson.id;
        state.videoLoaded = false;
        mergeLessonCards(lesson);
        showView('lesson');
        renderLesson(lesson);
    }

    function draftFor(lessonId) {
        if (!state.progress.drafts[lessonId]) {
            state.progress.drafts[lessonId] = { writing: '', summary: '', fills: {}, mcq: {}, offline: '', spoken: {} };
        }
        if (!state.progress.drafts[lessonId].spoken) state.progress.drafts[lessonId].spoken = {};
        return state.progress.drafts[lessonId];
    }

    function dictationControls(fieldKey) {
        return '<div class="dictation-row">' +
            '<button type="button" class="mic-btn" data-dictate="' + escapeHtml(fieldKey) +
            '" aria-pressed="false">Mic</button>' +
            '<div>' +
            '<p class="speech-status" data-speech-status="' + escapeHtml(fieldKey) + '" hidden></p>' +
            '<p class="speech-detail" data-speech-detail="' + escapeHtml(fieldKey) + '" hidden></p>' +
            '</div></div>';
    }

    function markSpoken(fieldKey) {
        const lessonId = state.currentLessonId;
        if (!lessonId || !fieldKey) return;
        const draft = draftFor(lessonId);
        draft.spoken[fieldKey] = true;
        scheduleSave();
    }

    function spokenNote(draft, fieldKey) {
        return draft.spoken && draft.spoken[fieldKey] ? ' (spoken)' : '';
    }

    function renderLesson(lesson) {
        const root = $('lessonBody');
        const draft = draftFor(lesson.id);
        const answers = state.progress.answers[lesson.id] || {};
        let html = '';
        html += '<button class="exit-study-btn" type="button" id="lessonBackBtn">← Back to Today</button>';
        html += '<div class="glass-card">';
        html += '<div class="section-label">' + escapeHtml(labelForType(lesson.type)) + '</div>';
        html += '<h2 class="lesson-title">' + escapeHtml(lesson.title) + '</h2>';
        html += '<p class="lesson-meta">About ' + escapeHtml(String(lesson.minutes || 20)) + ' minutes';
        if (lesson.topic) html += ' · ' + escapeHtml(lesson.topic);
        html += '</p></div>';

        if (lesson.type === 'grammar') {
            html += '<div class="glass-card"><div class="section-label">Explanation</div>';
            html += '<p class="lesson-copy">' + escapeHtml(lesson.explanation) + '</p></div>';
            html += renderQuestions(lesson, draft, answers);
        }

        if (lesson.type === 'video') {
            html += renderVideoBlock(lesson);
            if (lesson.questions && lesson.questions.length) html += renderQuestions(lesson, draft, answers);
            if (lesson.summaryPrompt) {
                html += '<div class="glass-card"><div class="section-label">Summary</div>';
                html += '<p class="lesson-copy">' + escapeHtml(lesson.summaryPrompt) + '</p>';
                html += '<textarea class="lesson-textarea" id="lessonSummary" data-speech-field="summary" rows="5" placeholder="Write or speak a short summary…">' +
                    escapeHtml(draft.summary || '') + '</textarea>';
                html += dictationControls('summary') + '</div>';
            }
            html += renderOfflineBlock(lesson, draft);
        }

        if (lesson.type === 'writing') {
            html += '<div class="glass-card"><div class="section-label">Prompt</div>';
            html += '<p class="lesson-copy">' + escapeHtml(lesson.prompt) + '</p>';
            if (lesson.starters && lesson.starters.length) {
                html += '<div class="starter-list">';
                lesson.starters.forEach(function (starter) {
                    html += '<button type="button" class="starter-chip" data-starter="' + escapeHtml(starter) + '">' +
                        escapeHtml(starter) + '</button>';
                });
                html += '</div>';
            }
            html += '<textarea class="lesson-textarea" id="lessonWriting" data-speech-field="writing" rows="8" placeholder="Write or speak here…">' +
                escapeHtml(draft.writing || '') + '</textarea>';
            html += dictationControls('writing') + '</div>';
        }

        html += '<div class="glass-card">';
        html += '<div class="section-label">Tutor</div>';
        html += '<p class="lesson-copy">Share or copy a plain-text pack for an external AI tutor, then paste the reply below.</p>';
        html += '<div class="lesson-actions">';
        html += '<button type="button" class="btn-primary" id="shareTutorBtn">Share / Copy</button>';
        html += '</div>';
        html += '<div class="import-result" id="shareResult" style="display:none;"></div>';
        html += '<label class="lesson-label" for="feedbackPaste">Paste tutor feedback</label>';
        html += '<textarea class="lesson-textarea" id="feedbackPaste" rows="6" placeholder="FEEDBACK&#10;…&#10;&#10;NEW CARDS&#10;die Familie, -n | the family | Meine Familie wohnt in Wien.">' +
            escapeHtml((state.progress.feedback[lesson.id] && state.progress.feedback[lesson.id].raw) || '') + '</textarea>';
        html += '<div class="feedback-actions">';
        html += '<button type="button" class="btn-secondary" id="feedbackPasteBtn">Paste</button>';
        html += '<button type="button" class="btn-secondary" id="applyFeedbackBtn">Apply feedback</button>';
        html += '</div>';
        html += '<div class="import-result" id="feedbackResult" style="display:none;"></div>';
        if (state.progress.feedback[lesson.id] && state.progress.feedback[lesson.id].text) {
            html += '<div class="feedback-box"><strong>Saved feedback</strong><p>' +
                escapeHtml(state.progress.feedback[lesson.id].text) + '</p></div>';
        }
        html += '</div>';

        html += '<div class="glass-card">';
        html += '<button type="button" class="study-btn" id="completeLessonBtn">Mark lesson complete</button>';
        html += '<div class="import-result" id="lessonResult" style="display:none;"></div>';
        html += '</div>';

        root.innerHTML = html;
        bindLessonEvents(lesson);
    }

    function renderQuestions(lesson, draft, answers) {
        let html = '<div class="glass-card"><div class="section-label">Questions</div>';
        (lesson.questions || []).forEach(function (question, index) {
            const saved = answers[question.id];
            html += '<div class="question-block" data-qid="' + escapeHtml(question.id) + '">';
            html += '<p class="question-prompt">' + (index + 1) + '. ' + escapeHtml(question.prompt) + '</p>';
            if (question.type === 'mcq') {
                question.choices.forEach(function (choice, choiceIndex) {
                    const checked = String(draft.mcq[question.id]) === String(choiceIndex) ? ' checked' : '';
                    html += '<label class="choice-row"><input type="radio" name="q-' + escapeHtml(question.id) +
                        '" value="' + choiceIndex + '"' + checked + '> <span>' + escapeHtml(choice) + '</span></label>';
                });
            } else {
                html += '<input class="fill-input" type="text" data-fill="' + escapeHtml(question.id) +
                    '" data-speech-field="fill:' + escapeHtml(question.id) +
                    '" value="' + escapeHtml(draft.fills[question.id] || '') + '" autocomplete="off" autocapitalize="off">';
                html += dictationControls('fill:' + question.id);
            }
            html += '<button type="button" class="btn-secondary check-answer-btn" data-check="' +
                escapeHtml(question.id) + '">Check</button>';
            if (saved) {
                html += '<div class="answer-status ' + (saved.correct ? 'ok' : 'bad') + '">' +
                    (saved.correct ? 'Correct' : 'Not quite. Expected: ' + escapeHtml(saved.expected)) + '</div>';
            }
            html += '</div>';
        });
        html += '</div>';
        return html;
    }

    function renderVideoBlock(lesson) {
        const video = lesson.video;
        const watch = youtubeWatchUrl(video);
        let html = '<div class="glass-card"><div class="section-label">Video</div>';
        html += '<p class="lesson-copy">' + escapeHtml(video.title || lesson.title) + '</p>';
        if (video.start || video.end) {
            html += '<p class="lesson-meta">Clip: ' + formatSeconds(video.start || 0) +
                (video.end ? ' – ' + formatSeconds(video.end) : '') + '</p>';
        }
        html += '<div class="video-shell" id="videoShell">';
        html += '<button type="button" class="video-load-btn" id="loadVideoBtn">Tap to load video</button>';
        html += '</div>';
        html += '<p class="lesson-meta"><a id="openYoutubeLink" href="' + escapeHtml(watch) +
            '" target="_blank" rel="noopener noreferrer">Open on YouTube</a></p>';
        if (!navigator.onLine) {
            html += '<p class="lesson-copy">You appear to be offline. Use the fallback exercise below, or open the link when you have a connection.</p>';
        }
        html += '</div>';
        return html;
    }

    function renderOfflineBlock(lesson, draft) {
        if (!lesson.offlineExercise) return '';
        let html = '<div class="glass-card"><div class="section-label">Offline fallback</div>';
        html += '<p class="lesson-copy">' + escapeHtml(lesson.offlineExercise.prompt) + '</p>';
        if (lesson.offlineExercise.starters) {
            html += '<ul class="offline-starters">';
            lesson.offlineExercise.starters.forEach(function (starter) {
                html += '<li>' + escapeHtml(starter) + '</li>';
            });
            html += '</ul>';
        }
        html += '<textarea class="lesson-textarea" id="lessonOffline" data-speech-field="offline" rows="5" placeholder="Write or speak the offline exercise…">' +
            escapeHtml(draft.offline || '') + '</textarea>';
        html += dictationControls('offline') + '</div>';
        return html;
    }

    function formatSeconds(total) {
        const sec = Math.max(0, Number(total) || 0);
        const m = Math.floor(sec / 60);
        const s = sec % 60;
        return m + ':' + String(s).padStart(2, '0');
    }

    function bindLessonEvents(lesson) {
        const back = $('lessonBackBtn');
        if (back) back.addEventListener('click', function () { persistDraft(lesson); showView('today'); });

        const loadBtn = $('loadVideoBtn');
        if (loadBtn) {
            loadBtn.addEventListener('click', function () {
                const shell = $('videoShell');
                if (!shell) return;
                if (!navigator.onLine) {
                    showBanner('lessonResult', 'Video needs a network connection. Use the offline exercise or Open on YouTube later.', 'error');
                    return;
                }
                const iframe = document.createElement('iframe');
                iframe.src = youtubeEmbedUrl(lesson.video);
                iframe.title = lesson.video.title || lesson.title;
                iframe.setAttribute('playsinline', '');
                iframe.setAttribute('allow', 'accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture');
                iframe.setAttribute('allowfullscreen', '');
                iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                shell.innerHTML = '';
                shell.appendChild(iframe);
                state.videoLoaded = true;
            });
        }

        document.querySelectorAll('.starter-chip').forEach(function (chip) {
            chip.addEventListener('click', function () {
                const area = $('lessonWriting');
                if (!area) return;
                const starter = chip.getAttribute('data-starter') || '';
                area.value = area.value ? area.value.replace(/\s*$/, '\n') + starter + ' ' : starter + ' ';
                persistDraft(lesson);
                area.focus();
            });
        });

        ['lessonWriting', 'lessonSummary', 'lessonOffline', 'feedbackPaste'].forEach(function (id) {
            const el = $(id);
            if (el) el.addEventListener('input', function () { persistDraft(lesson); });
        });
        document.querySelectorAll('.fill-input').forEach(function (input) {
            input.addEventListener('input', function () { persistDraft(lesson); });
        });
        document.querySelectorAll('.question-block input[type="radio"]').forEach(function (input) {
            input.addEventListener('change', function () { persistDraft(lesson); });
        });

        document.querySelectorAll('.check-answer-btn').forEach(function (btn) {
            btn.addEventListener('click', function () {
                checkQuestion(lesson, btn.getAttribute('data-check'));
            });
        });

        const shareBtn = $('shareTutorBtn');
        if (shareBtn) shareBtn.addEventListener('click', function () { shareTutorPack(lesson); });
        const applyBtn = $('applyFeedbackBtn');
        if (applyBtn) applyBtn.addEventListener('click', function () { applyFeedback(lesson); });
        const pasteBtn = $('feedbackPasteBtn');
        if (pasteBtn) pasteBtn.addEventListener('click', function () {
            pasteInto('feedbackPaste', 'feedbackResult');
        });
        const completeBtn = $('completeLessonBtn');
        if (completeBtn) completeBtn.addEventListener('click', function () { completeLesson(lesson); });
        if (window.SpeechDictation) window.SpeechDictation.bindLesson();
    }

    function persistDraft(lesson) {
        const draft = draftFor(lesson.id);
        const writing = $('lessonWriting');
        const summary = $('lessonSummary');
        const offline = $('lessonOffline');
        if (writing) draft.writing = writing.value;
        if (summary) draft.summary = summary.value;
        if (offline) draft.offline = offline.value;
        document.querySelectorAll('.fill-input').forEach(function (input) {
            const id = input.getAttribute('data-fill');
            draft.fills[id] = input.value;
            if (!String(input.value || '').trim()) delete draft.spoken['fill:' + id];
        });
        if (writing && !writing.value.trim()) delete draft.spoken.writing;
        if (summary && !summary.value.trim()) delete draft.spoken.summary;
        if (offline && !offline.value.trim()) delete draft.spoken.offline;
        (lesson.questions || []).forEach(function (question) {
            if (question.type !== 'mcq') return;
            const chosen = document.querySelector('input[name="q-' + question.id + '"]:checked');
            if (chosen) draft.mcq[question.id] = Number(chosen.value);
        });
        scheduleSave();
    }

    function expectedText(question) {
        if (question.type === 'mcq') return question.choices[question.answer];
        return (question.answers || []).join(' / ');
    }

    function sameWrongQuestion(item, lessonId, questionId) {
        return item && item.lessonId === lessonId && item.questionId === questionId;
    }

    function rememberWrongAnswer(lesson, question, given, correct) {
        const log = state.progress.wrongLog || [];
        state.progress.wrongLog = log.filter(function (item) {
            return !sameWrongQuestion(item, lesson.id, question.id);
        });
        if (correct) return;
        state.progress.wrongLog.push({
            lessonId: lesson.id,
            lessonTitle: lesson.title,
            questionId: question.id,
            prompt: question.prompt,
            given: given,
            expected: expectedText(question),
            at: new Date().toISOString()
        });
    }

    function latestWrongAnswers(lessonId) {
        const latest = [];
        const seen = {};
        const log = state.progress.wrongLog || [];
        for (let i = log.length - 1; i >= 0; i--) {
            const item = log[i];
            if (!item || item.lessonId !== lessonId) continue;
            const key = item.questionId || item.prompt || String(i);
            if (seen[key]) continue;
            seen[key] = true;
            latest.push(item);
        }
        return latest.reverse();
    }

    function checkQuestion(lesson, questionId) {
        persistDraft(lesson);
        const question = (lesson.questions || []).find(function (item) { return item.id === questionId; });
        if (!question) return;
        const draft = draftFor(lesson.id);
        let given = '';
        let correct = false;
        if (question.type === 'mcq') {
            const index = draft.mcq[question.id];
            given = Number.isInteger(index) ? question.choices[index] : '';
            correct = index === question.answer;
        } else {
            given = draft.fills[question.id] || '';
            correct = answersMatch(given, question.answers);
        }
        if (!state.progress.answers[lesson.id]) state.progress.answers[lesson.id] = {};
        state.progress.answers[lesson.id][question.id] = {
            given: given,
            expected: expectedText(question),
            correct: correct,
            prompt: question.prompt
        };
        rememberWrongAnswer(lesson, question, given, correct);
        saveProgress();
        renderLesson(lesson);
    }

    function learnerText(lesson) {
        const draft = draftFor(lesson.id);
        if (lesson.type === 'writing') return draft.writing || '';
        if (lesson.type === 'video') {
            return [draft.summary, draft.offline].filter(Boolean).join('\n\n');
        }
        return '';
    }

    function buildTutorText(lesson) {
        const lines = [];
        lines.push('Lesson: ' + lesson.id + ' — ' + lesson.title);
        lines.push('Type: ' + lesson.type);
        if (lesson.type === 'writing') lines.push('Prompt: ' + lesson.prompt);
        if (lesson.type === 'grammar') lines.push('Prompt: ' + lesson.explanation);
        if (lesson.summaryPrompt) lines.push('Summary prompt: ' + lesson.summaryPrompt);
        if (lesson.video) {
            lines.push('Video: ' + youtubeWatchUrl(lesson.video));
            lines.push('Time range: ' + formatSeconds(lesson.video.start || 0) +
                (lesson.video.end ? ' – ' + formatSeconds(lesson.video.end) : ' – end'));
        }
        const draft = draftFor(lesson.id);
        const text = learnerText(lesson);
        lines.push('Learner text:');
        if (lesson.type === 'writing') {
            lines.push((text || '(none)') + (text ? spokenNote(draft, 'writing') : ''));
        } else if (lesson.type === 'video') {
            if (draft.summary) lines.push(draft.summary + spokenNote(draft, 'summary'));
            if (draft.offline) lines.push(draft.offline + spokenNote(draft, 'offline'));
            if (!draft.summary && !draft.offline) lines.push('(none)');
        } else {
            const spokenFills = (lesson.questions || []).filter(function (question) {
                return question.type !== 'mcq' && draft.spoken && draft.spoken['fill:' + question.id] &&
                    String(draft.fills[question.id] || '').trim();
            });
            if (!spokenFills.length) {
                lines.push(text || '(none)');
            } else {
                spokenFills.forEach(function (question) {
                    lines.push(draft.fills[question.id] + ' (spoken)');
                });
            }
        }
        const spokenUsed = draft.spoken && Object.keys(draft.spoken).some(function (key) {
            return draft.spoken[key];
        });
        if (spokenUsed) {
            lines.push('Note: spoken. Mistakes may be recognition errors.');
        }
        const wrong = latestWrongAnswers(lesson.id);
        lines.push('Wrong answers:');
        if (!wrong.length) {
            lines.push('(none)');
        } else {
            wrong.forEach(function (item, index) {
                lines.push((index + 1) + '. ' + item.prompt);
                const spokenFill = draft.spoken && draft.spoken['fill:' + item.questionId];
                lines.push('   I wrote: ' + (item.given || '(blank)') + (spokenFill ? ' (spoken)' : ''));
                lines.push('   Expected: ' + item.expected);
            });
        }
        lines.push('');
        lines.push('Please reply in this format:');
        lines.push('FEEDBACK');
        lines.push('(your comments)');
        lines.push('');
        lines.push('NEW CARDS');
        lines.push('German | English | Example');
        return lines.join('\n');
    }

    function rememberSharedLesson(lesson) {
        state.progress.lastSharedLessonId = lesson.id;
        saveProgress();
    }

    async function shareTutorPack(lesson) {
        persistDraft(lesson);
        const text = buildTutorText(lesson);
        try {
            if (navigator.share) {
                await navigator.share({ title: lesson.title, text: text });
                rememberSharedLesson(lesson);
                showBanner('shareResult', 'Shared tutor pack.', 'success');
                return;
            }
        } catch (err) {
            if (err && err.name === 'AbortError') return;
        }
        try {
            await navigator.clipboard.writeText(text);
            rememberSharedLesson(lesson);
            showBanner('shareResult', 'Copied tutor pack to the clipboard.', 'success');
        } catch (err) {
            fallbackCopy(text);
            rememberSharedLesson(lesson);
        }
    }

    function fallbackCopy(text) {
        const area = document.createElement('textarea');
        area.value = text;
        document.body.appendChild(area);
        area.select();
        try {
            document.execCommand('copy');
            showBanner('shareResult', 'Copied tutor pack to the clipboard.', 'success');
        } catch (err) {
            showBanner('shareResult', 'Could not copy. Select the text manually.', 'error');
        }
        document.body.removeChild(area);
    }

    function isFenceLine(line) {
        return /^```/.test(line);
    }

    function isDecorationLine(line) {
        return /^[-*_=~.•\s]+$/.test(line);
    }

    function parseFeedback(text) {
        if (typeof text !== 'string' || !text.trim()) {
            return { ok: false, error: 'Paste tutor feedback first' };
        }
        if (text.length > MAX_IMPORT_CHARS) return { ok: false, error: 'Feedback is too large' };
        if (/<[a-z][\s\S]*>/i.test(text) && /script|onerror|onload|javascript:/i.test(text)) {
            return { ok: false, error: 'Feedback looks unsafe and was rejected' };
        }

        const lines = text.replace(/\r\n/g, '\n').split('\n');
        const hasHeader = lines.some(function (raw) {
            const line = raw.trim();
            return (/^feedback\b/i.test(line) && line.length < 20) || (/^new cards\b/i.test(line) && line.length < 20);
        });
        let mode = hasHeader ? 'preamble' : 'feedback';
        const feedbackLines = [];
        const cards = [];
        let pending = {};
        let skipped = 0;

        function flushPending() {
            if (pending.german || pending.english) {
                cards.push({
                    german: (pending.german || '').trim(),
                    english: (pending.english || '').trim(),
                    example: (pending.example || '').trim()
                });
                pending = {};
            }
        }

        for (let i = 0; i < lines.length; i++) {
            const raw = lines[i];
            const line = raw.trim();
            if (!line || isFenceLine(line)) continue;
            if (/^feedback\b/i.test(line) && line.length < 20) {
                flushPending();
                mode = 'feedback';
                continue;
            }
            if (/^new cards\b/i.test(line) && line.length < 20) {
                flushPending();
                mode = 'cards';
                continue;
            }
            if (mode === 'preamble') continue;
            if (mode === 'feedback') {
                feedbackLines.push(raw);
                continue;
            }
            if (isDecorationLine(line)) continue;
            if (line.indexOf('|') !== -1) {
                flushPending();
                const parts = line.split('|').map(function (part) { return part.trim(); });
                if (parts.length < 2 || !parts[0] || !parts[1]) {
                    skipped++;
                    continue;
                }
                const card = { german: parts[0], english: parts[1], example: parts[2] || '' };
                if (validateCard(card, 'card')) {
                    skipped++;
                    continue;
                }
                cards.push(card);
                continue;
            }
            const labeled = line.match(/^(german|english|example)\s*:\s*(.+)$/i);
            if (labeled) {
                const key = labeled[1].toLowerCase();
                if (key === 'german' && pending.german) flushPending();
                pending[key] = labeled[2];
                continue;
            }
            skipped++;
        }
        flushPending();
        if (pending.german || pending.english) skipped++;

        const kept = [];
        cards.forEach(function (card) {
            if (validateCard(card, 'card')) skipped++;
            else kept.push(card);
        });

        const feedbackText = feedbackLines.join('\n').trim();
        if (!feedbackText && !kept.length) {
            return { ok: false, error: skipped ? 'No usable feedback or cards. Skipped ' + skipped + ' line' + (skipped === 1 ? '' : 's') + '.' : 'No feedback text or cards found' };
        }
        return { ok: true, text: feedbackText, cards: kept, skipped: skipped };
    }

    function feedbackSummary(parsed, added, lesson) {
        const parts = ['Saved feedback'];
        if (lesson) parts[0] += ' for ' + lesson.title;
        else parts[0] += ' as general feedback';
        parts.push('Added ' + added + ' card' + (added === 1 ? '' : 's') + '. They are in the Cards tab.');
        if (parsed.skipped) {
            parts.push('Skipped ' + parsed.skipped + ' line' + (parsed.skipped === 1 ? '' : 's') + '.');
        }
        return parts.join(' ');
    }

    function showFeedbackResult(id, message, kind, offerCards) {
        const el = $(id);
        if (!el) return;
        el.style.display = 'block';
        el.className = 'import-result ' + (kind || '');
        el.textContent = '';
        const text = document.createElement('p');
        text.textContent = message;
        el.appendChild(text);
        if (offerCards) {
            const btn = document.createElement('button');
            btn.type = 'button';
            btn.className = 'btn-secondary';
            btn.textContent = 'Show cards';
            btn.addEventListener('click', function () { showView('cards'); });
            el.appendChild(btn);
        }
        clearTimeout(el._hideTimer);
    }

    async function pasteInto(textareaId, resultId) {
        const area = $(textareaId);
        if (!area) return;
        if (!navigator.clipboard || !navigator.clipboard.readText) {
            showFeedbackResult(resultId, 'Clipboard paste is not available. Paste into the box yourself.', 'error', false);
            area.focus();
            return;
        }
        try {
            const text = await navigator.clipboard.readText();
            area.value = text || '';
            area.dispatchEvent(new Event('input', { bubbles: true }));
            if (textareaId === 'todayFeedbackPaste') renderTodayFeedbackTarget();
            showFeedbackResult(resultId, text ? 'Pasted from the clipboard.' : 'The clipboard was empty.', text ? 'success' : 'error', false);
        } catch (err) {
            showFeedbackResult(resultId, 'Could not read the clipboard. If iPhone asks, confirm Paste, or paste into the box yourself.', 'error', false);
            area.focus();
        }
    }

    function storeAndMergeFeedback(raw, parsed, lesson) {
        parsed.cards.forEach(function (card) { forgetDeletedCard(card.german); });
        const added = mergeCardsIntoDeck(parsed.cards);
        const saved = { raw: raw, text: parsed.text, at: new Date().toISOString() };
        if (lesson) state.progress.feedback[lesson.id] = saved;
        else state.progress.generalFeedback = saved;
        saveProgress();
        return added;
    }

    function applyFeedback(lesson) {
        persistDraft(lesson);
        const raw = ($('feedbackPaste') && $('feedbackPaste').value) || '';
        const parsed = parseFeedback(raw);
        if (!parsed.ok) {
            showFeedbackResult('feedbackResult', parsed.error, 'error', false);
            return;
        }
        const added = storeAndMergeFeedback(raw, parsed, lesson);
        renderLesson(lesson);
        showFeedbackResult('feedbackResult', feedbackSummary(parsed, added, lesson), 'success', true);
    }

    function applyTodayFeedback() {
        const raw = ($('todayFeedbackPaste') && $('todayFeedbackPaste').value) || '';
        const parsed = parseFeedback(raw);
        if (!parsed.ok) {
            showFeedbackResult('todayFeedbackResult', parsed.error, 'error', false);
            return;
        }
        const lesson = resolveFeedbackLesson(raw, null);
        const added = storeAndMergeFeedback(raw, parsed, lesson);
        renderTodayFeedbackTarget();
        renderPastLessons();
        showFeedbackResult('todayFeedbackResult', feedbackSummary(parsed, added, lesson), 'success', true);
    }

    function completeLesson(lesson) {
        persistDraft(lesson);
        if (lesson.type === 'writing') {
            const text = (draftFor(lesson.id).writing || '').trim();
            if (text.length < 20) {
                showBanner('lessonResult', 'Write a bit more before completing this lesson.', 'error');
                return;
            }
        }
        if ((lesson.type === 'grammar' || lesson.type === 'video') && lesson.questions && lesson.questions.length) {
            const answers = state.progress.answers[lesson.id] || {};
            const unanswered = lesson.questions.filter(function (question) { return !answers[question.id]; });
            if (unanswered.length) {
                showBanner('lessonResult', 'Check every question before completing this lesson.', 'error');
                return;
            }
        }
        if (lesson.type === 'video' && lesson.summaryPrompt) {
            const summary = (draftFor(lesson.id).summary || '').trim();
            const offline = (draftFor(lesson.id).offline || '').trim();
            if (summary.length < 12 && offline.length < 12) {
                showBanner('lessonResult', 'Write a short summary or the offline exercise before completing this lesson.', 'error');
                return;
            }
        }
        if (state.progress.completedIds.indexOf(lesson.id) === -1) {
            state.progress.completedIds.push(lesson.id);
        }
        saveProgress();
        showView('today');
    }

    function importPackFromText(text) {
        const parsed = parsePackText(text);
        if (!parsed.ok) return parsed;
        installPack(parsed.pack, { imported: true, mergeCards: true });
        return { ok: true, count: parsed.pack.lessons.length };
    }

    function handlePackFile(event) {
        const file = event.target.files && event.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function () {
            const result = importPackFromText(String(reader.result || ''));
            if (!result.ok) showBanner('packImportResult', result.error, 'error');
            else {
                showBanner('packImportResult', 'Imported ' + result.count + ' lesson' + (result.count === 1 ? '' : 's') + '.', 'success');
                renderToday();
            }
            event.target.value = '';
        };
        reader.onerror = function () {
            showBanner('packImportResult', 'Could not read that file', 'error');
        };
        reader.readAsText(file);
    }

    function handlePackPaste() {
        const text = ($('packPaste') && $('packPaste').value) || '';
        const result = importPackFromText(text);
        if (!result.ok) showBanner('packImportResult', result.error, 'error');
        else {
            showBanner('packImportResult', 'Imported ' + result.count + ' lesson' + (result.count === 1 ? '' : 's') + '.', 'success');
            renderToday();
        }
    }

    function buildBackup() {
        return {
            format: BACKUP_FORMAT,
            version: 1,
            exportedAt: new Date().toISOString(),
            cards: window.FC ? window.FC.cards : [],
            settings: window.FC ? window.FC.settings : {},
            deletedCards: Array.from(loadDeletedSet()),
            lessons: {
                pack: state.pack,
                progress: state.progress
            }
        };
    }

    function downloadBackup() {
        const blob = new Blob([JSON.stringify(buildBackup(), null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = 'german-flashcards-backup.json';
        document.body.appendChild(link);
        link.click();
        document.body.removeChild(link);
        URL.revokeObjectURL(url);
        showBanner('backupResult', 'Backup downloaded.', 'success');
    }

    function validateBackup(data) {
        if (!isPlainObject(data)) return 'Backup must be a JSON object';
        if (data.format && data.format !== BACKUP_FORMAT) return 'Unknown backup format';
        if (!Array.isArray(data.cards)) return 'Backup is missing cards';
        for (let i = 0; i < data.cards.length; i++) {
            const card = data.cards[i];
            if (!isPlainObject(card) || !asString(card.german, 200) || !asString(card.english, 200)) {
                return 'Card ' + (i + 1) + ' is invalid';
            }
        }
        if (data.settings != null && !isPlainObject(data.settings)) return 'Settings must be an object';
        if (data.deletedCards != null && !Array.isArray(data.deletedCards)) return 'deletedCards must be an array';
        if (data.lessons != null) {
            if (!isPlainObject(data.lessons)) return 'lessons must be an object';
            if (data.lessons.pack) {
                const checked = validatePack(data.lessons.pack);
                if (!checked.ok) return checked.error;
            }
        }
        return null;
    }

    function restoreBackupText(text) {
        if (!text || !text.trim()) return { ok: false, error: 'Choose or paste a backup file' };
        if (text.length > MAX_IMPORT_CHARS * 2) return { ok: false, error: 'Backup is too large' };
        let data;
        try {
            data = JSON.parse(text);
        } catch (err) {
            return { ok: false, error: 'Invalid JSON: ' + err.message };
        }
        const error = validateBackup(data);
        if (error) return { ok: false, error: error };
        if (!confirm('Restore this backup? Current cards, settings, and lesson progress on this device will be replaced.')) {
            return { ok: false, error: 'Restore cancelled' };
        }
        window.FC.cards = data.cards.map(function (card) {
            return {
                german: String(card.german).trim(),
                english: String(card.english).trim(),
                example: card.example ? String(card.example) : '',
                level: card.level || 0,
                nextReview: card.nextReview || null,
                lastReview: card.lastReview || null
            };
        });
        window.FC.saveCards();
        if (data.settings) {
            window.FC.replaceSettings(data.settings);
        }
        saveDeletedSet(new Set((data.deletedCards || []).map(cardGermanKey)));
        if (data.lessons) {
            state.pack = data.lessons.pack || state.pack;
            state.progress = Object.assign(defaultProgress(), data.lessons.progress || {});
            saveProgress();
        }
        window.FC.updateDisplay();
        renderToday();
        return { ok: true };
    }

    function handleBackupFile(event) {
        const file = event.target.files && event.target.files[0];
        if (!file) return;
        const reader = new FileReader();
        reader.onload = function () {
            const result = restoreBackupText(String(reader.result || ''));
            if (!result.ok) showBanner('backupResult', result.error, 'error');
            else showBanner('backupResult', 'Backup restored.', 'success');
            event.target.value = '';
        };
        reader.readAsText(file);
    }

    function handleBackupPaste() {
        const result = restoreBackupText(($('backupPaste') && $('backupPaste').value) || '');
        if (!result.ok) showBanner('backupResult', result.error, 'error');
        else showBanner('backupResult', 'Backup restored.', 'success');
    }

    function bindTodayChrome() {
        document.querySelectorAll('.app-nav button').forEach(function (btn) {
            btn.addEventListener('click', function () {
                if (state.todayReviewActive && window.FC && window.FC.studyMode) {
                    window.FC.exitStudyMode({ stayOnToday: btn.dataset.view === 'today' });
                    state.todayReviewActive = false;
                    stopReviewTimer();
                }
                showView(btn.dataset.view);
            });
        });
        $('todayStartReviewBtn').addEventListener('click', startTodayReview);
        $('todaySkipReviewBtn').addEventListener('click', skipTodayReview);
        $('todayStartLessonBtn').addEventListener('click', function () {
            const lesson = nextLesson();
            if (lesson) startLesson(lesson.id);
        });
        const skipDuring = $('todaySkipDuringReview');
        if (skipDuring) skipDuring.addEventListener('click', skipTodayReview);
        const keepGoing = $('reviewCapKeepBtn');
        if (keepGoing) keepGoing.addEventListener('click', function () {
            $('reviewCapBanner').style.display = 'none';
        });
        const capSkip = $('reviewCapSkipBtn');
        if (capSkip) capSkip.addEventListener('click', skipTodayReview);
        $('packFileInput').addEventListener('change', handlePackFile);
        $('packPasteBtn').addEventListener('click', handlePackPaste);
        $('backupDownloadBtn').addEventListener('click', downloadBackup);
        $('backupFileInput').addEventListener('change', handleBackupFile);
        $('backupPasteBtn').addEventListener('click', handleBackupPaste);
        $('todayApplyFeedbackBtn').addEventListener('click', applyTodayFeedback);
        $('todayFeedbackPasteBtn').addEventListener('click', function () {
            pasteInto('todayFeedbackPaste', 'todayFeedbackResult');
        });
        $('todayFeedbackPaste').addEventListener('input', renderTodayFeedbackTarget);
    }

    function onStudyFinishedFromToday() {
        if (!state.todayReviewActive) return false;
        finishTodayReview(false);
        return true;
    }

    async function init() {
        loadProgress();
        bindTodayChrome();
        await loadStarterPack();
        showView('today');
    }

    window.TodayApp = {
        init: init,
        showView: showView,
        rememberDeletedCard: rememberDeletedCard,
        forgetDeletedCard: forgetDeletedCard,
        onStudyFinishedFromToday: onStudyFinishedFromToday,
        isTodayReviewActive: function () { return state.todayReviewActive; },
        skipTodayReview: skipTodayReview,
        parsePackText: parsePackText,
        parseFeedback: parseFeedback,
        foldGerman: foldGerman,
        markSpoken: markSpoken
    };
})();
