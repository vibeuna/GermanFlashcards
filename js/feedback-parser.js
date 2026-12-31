/* Tutor feedback paste parser. Tolerates iOS/chat copies that lose normal newlines. */
(function (root) {
    'use strict';

    const MAX_IMPORT_CHARS = 500000;

    function normalizeFeedbackText(text) {
        return String(text || '')
            .replace(/^\uFEFF/, '')
            .replace(/\r\n/g, '\n')
            .replace(/[\r\u2028\u2029\u0085]/g, '\n')
            .replace(/[\u00A0\u202F\u2007\u3000]/g, ' ')
            .replace(/[\u200B\u200C\u200D\u2060]/g, '')
            .replace(/[\uFF5C\u2502\u2503\u00A6\u01C0\u2223\u2016\uFFE8]/g, '|');
    }

    function isFenceLine(line) {
        return /^```/.test(line);
    }

    function isDecorationLine(line) {
        return /^[-*_=~.•\s]+$/.test(line);
    }

    function stripListMarker(line) {
        return String(line || '').replace(/^\s*(?:[-*•]|\d+[.)])\s+/, '').trim();
    }

    function cardError(card) {
        if (!card || typeof card !== 'object') return 'card must be an object';
        const german = typeof card.german === 'string' ? card.german.trim() : '';
        const english = typeof card.english === 'string' ? card.english.trim() : '';
        if (!german) return 'german is required';
        if (!english) return 'english is required';
        if (german.length > 200 || english.length > 200) return 'card text is too long';
        if (card.example != null && typeof card.example !== 'string') return 'example must be text';
        if (typeof card.example === 'string' && card.example.length > 400) return 'example is too long';
        return null;
    }

    function isTemplateCard(parts) {
        return /^german$/i.test(parts[0] || '') && /^english$/i.test(parts[1] || '');
    }

    function splitGluedTail(text) {
        const value = String(text || '').trim();
        if (!value) return null;
        const punct = value.match(/^(.*[.!?])\s*(\S[\s\S]*)$/);
        if (punct && punct[2] && !/^[.!?]+$/.test(punct[2])) {
            return { head: punct[1].trim(), tail: punct[2].trim() };
        }
        const article = value.match(/^(.*\S)\s+((?:der|die|das|ein|eine)\s+\S[\s\S]*)$/i);
        if (article) return { head: article[1].trim(), tail: article[2].trim() };
        return null;
    }

    function recoverWithExamples(parts) {
        if (parts.length < 5 || parts.length % 2 === 0) return null;
        const count = (parts.length - 1) / 2;
        const cards = [];
        let german = parts[0];
        for (let i = 0; i < count; i++) {
            const english = parts[2 * i + 1];
            if (i < count - 1) {
                const split = splitGluedTail(parts[2 * i + 2]);
                if (!split) return null;
                cards.push({ german: german, english: english, example: split.head });
                german = split.tail;
            } else {
                cards.push({ german: german, english: english, example: parts[2 * i + 2] || '' });
            }
        }
        return cards.every(function (card) { return !cardError(card); }) ? cards : null;
    }

    function recoverWithoutExamples(parts) {
        if (parts.length < 3) return null;
        const count = parts.length - 1;
        const cards = [];
        let german = parts[0];
        for (let i = 0; i < count; i++) {
            if (i < count - 1) {
                const split = splitGluedTail(parts[i + 1]);
                if (!split) return null;
                cards.push({ german: german, english: split.head, example: '' });
                german = split.tail;
            } else {
                cards.push({ german: german, english: parts[i + 1], example: '' });
            }
        }
        return cards.every(function (card) { return !cardError(card); }) ? cards : null;
    }

    function recoverGrouped(parts, size) {
        if (parts.length < size * 2 || parts.length % size !== 0) return null;
        const cards = [];
        for (let i = 0; i < parts.length; i += size) {
            const card = {
                german: parts[i],
                english: parts[i + 1],
                example: size === 3 ? (parts[i + 2] || '') : ''
            };
            if (cardError(card)) return null;
            cards.push(card);
        }
        return cards;
    }

    function cardsFromPipeLine(line) {
        const cleaned = stripListMarker(line);
        if (cleaned.indexOf('|') === -1) return { cards: [], skipped: 0, matched: false };
        const parts = cleaned.split('|').map(function (part) { return part.trim(); }).filter(function (part, index, all) {
            if (part) return true;
            return index !== 0 && index !== all.length - 1;
        });
        if (parts.length < 2 || !parts[0] || !parts[1]) return { cards: [], skipped: 1, matched: true };
        if (isTemplateCard(parts)) return { cards: [], skipped: 0, matched: true };
        if (parts.length === 2 || parts.length === 3) {
            const card = { german: parts[0], english: parts[1], example: parts[2] || '' };
            if (cardError(card)) return { cards: [], skipped: 1, matched: true };
            return { cards: [card], skipped: 0, matched: true };
        }
        const recovered = recoverWithExamples(parts)
            || recoverWithoutExamples(parts)
            || recoverGrouped(parts, 3)
            || recoverGrouped(parts, 2);
        if (recovered && recovered.length) return { cards: recovered, skipped: 0, matched: true };
        return { cards: [], skipped: 1, matched: true };
    }

    function findHeaders(text) {
        const re = /(^|[^A-Za-z0-9])((?:\*\*|__|`|#+[ \t]*)*)(FEEDBACK|NEW[ \t]+CARDS)((?:\*\*|__|`)*)[ \t]*:?/gi;
        const matches = [];
        let match;
        while ((match = re.exec(text))) {
            const token = match[3].replace(/\s+/g, ' ').toUpperCase();
            matches.push({
                kind: token === 'FEEDBACK' ? 'feedback' : 'cards',
                start: match.index + match[1].length,
                end: match.index + match[0].length
            });
            if (match[0].length === 0) re.lastIndex++;
        }
        return matches;
    }

    function parseCardsSection(section) {
        const cards = [];
        let skipped = 0;
        let pending = {};
        const lines = String(section || '').split('\n');

        function flushPending() {
            if (pending.german || pending.english) {
                const card = {
                    german: (pending.german || '').trim(),
                    english: (pending.english || '').trim(),
                    example: (pending.example || '').trim()
                };
                if (cardError(card)) skipped++;
                else cards.push(card);
                pending = {};
            }
        }

        for (let i = 0; i < lines.length; i++) {
            const line = stripListMarker(lines[i]);
            if (!line || isFenceLine(line) || isDecorationLine(line)) continue;
            const piped = cardsFromPipeLine(line);
            if (piped.matched) {
                flushPending();
                cards.push.apply(cards, piped.cards);
                skipped += piped.skipped;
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
        return { cards: cards, skipped: skipped };
    }

    function looksLikeCardOnlyPaste(text) {
        const lines = String(text || '').split('\n').map(function (line) {
            return stripListMarker(line);
        }).filter(function (line) {
            return line && !isFenceLine(line) && !isDecorationLine(line);
        });
        if (!lines.length) return false;
        return lines.every(function (line) {
            return line.indexOf('|') !== -1 || /^(german|english|example)\s*:/i.test(line);
        });
    }

    function parseFeedback(text) {
        if (typeof text !== 'string' || !text.trim()) {
            return { ok: false, error: 'Paste tutor feedback first' };
        }
        if (text.length > MAX_IMPORT_CHARS) return { ok: false, error: 'Feedback is too large' };
        if (/<[a-z][\s\S]*>/i.test(text) && /script|onerror|onload|javascript:/i.test(text)) {
            return { ok: false, error: 'Feedback looks unsafe and was rejected' };
        }

        const normalized = normalizeFeedbackText(text);
        const headers = findHeaders(normalized);
        let feedbackText = '';
        let cardSection = '';
        let skipped = 0;

        if (!headers.length) {
            if (looksLikeCardOnlyPaste(normalized)) {
                cardSection = normalized;
            } else {
                feedbackText = normalized.replace(/```/g, '').trim();
            }
        } else {
            const first = headers[0];
            let feedbackStart = -1;
            let cardsStart = -1;
            headers.forEach(function (header) {
                if (header.kind === 'feedback' && feedbackStart < 0) feedbackStart = header.end;
                if (header.kind === 'cards' && cardsStart < 0) cardsStart = header.end;
            });
            if (cardsStart >= 0) {
                cardSection = normalized.slice(cardsStart);
                const cardsHeader = headers.filter(function (header) { return header.kind === 'cards'; })[0];
                if (feedbackStart >= 0 && feedbackStart < cardsHeader.start) {
                    feedbackText = normalized.slice(feedbackStart, cardsHeader.start);
                } else if (first.kind === 'cards') {
                    feedbackText = normalized.slice(0, cardsHeader.start);
                }
            } else if (feedbackStart >= 0) {
                feedbackText = normalized.slice(feedbackStart);
            }
            feedbackText = feedbackText.replace(/```/g, '').trim();
        }

        const parsedCards = parseCardsSection(cardSection);
        skipped += parsedCards.skipped;
        const kept = parsedCards.cards;

        if (!feedbackText && !kept.length) {
            return {
                ok: false,
                error: skipped
                    ? 'No usable feedback or cards. Unreadable ' + skipped + '.'
                    : 'No feedback text or cards found'
            };
        }
        return { ok: true, text: feedbackText, cards: kept, skipped: skipped };
    }

    const api = {
        normalizeFeedbackText: normalizeFeedbackText,
        parseFeedback: parseFeedback
    };
    root.FeedbackParser = api;
    if (typeof module !== 'undefined' && module.exports) module.exports = api;
})(typeof window !== 'undefined' ? window : globalThis);
