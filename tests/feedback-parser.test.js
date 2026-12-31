const assert = require('assert');
const { parseFeedback, normalizeFeedbackText } = require('../js/feedback-parser.js');

const EXACT = `FEEDBACK
Very good!

NEW CARDS
das Hobby, -s | the hobby | Mein Hobby ist Fliegenfischen.
das Fliegenfischen | fly fishing | Am Wochenende mache ich gern Fliegenfischen.
der Beruf, -e | the job, profession | Was sind Sie von Beruf? Ich bin Ingenieur.
unterrichten | to teach (a subject) | Sie unterrichtet Geschichte und Geografie.
die Geschichte, -n | history; story | Mein Sohn lernt Geschichte in der Schule.`;

const GERMANS = [
    'das Hobby, -s',
    'das Fliegenfischen',
    'der Beruf, -e',
    'unterrichten',
    'die Geschichte, -n'
];

function germans(parsed) {
    return parsed.cards.map(function (card) { return card.german; });
}

function assertFive(parsed, label) {
    assert.strictEqual(parsed.ok, true, label + ' should parse');
    assert.deepStrictEqual(germans(parsed), GERMANS, label + ' cards');
    assert.match(parsed.text, /Very good!/);
    assert.strictEqual(parsed.skipped, 0, label + ' skipped');
}

assertFive(parseFeedback(EXACT), 'exact multiline');

assertFive(parseFeedback(EXACT.replace(/\n/g, '\u2028')), 'unicode line separator');
assertFive(parseFeedback(EXACT.replace(/\n/g, '\u2029')), 'unicode paragraph separator');
assertFive(parseFeedback(EXACT.replace(/\n/g, '\r')), 'lone carriage return');
assertFive(parseFeedback(EXACT.replace(/ /g, '\u00A0')), 'non-breaking spaces');
assertFive(parseFeedback(EXACT.replace(/\|/g, '\uFF5C')), 'full-width pipes');
assertFive(parseFeedback(EXACT.replace(/\|/g, '\u2502')), 'box-drawing pipes');

const oneLine = EXACT.replace(/\n+/g, ' ');
assert.ok(oneLine.indexOf('\n') === -1);
assert.ok(oneLine.indexOf('NEW CARDS') > 0);
assertFive(parseFeedback(oneLine), 'whole message as one line');

assertFive(parseFeedback('Here is the reply:\n\n**FEEDBACK**\nVery good!\n\n**NEW CARDS**\n' + EXACT.split('NEW CARDS\n')[1]), 'markdown headers');
assertFive(parseFeedback('feedback\nVery good!\n\nnew cards\n' + EXACT.split('NEW CARDS\n')[1]), 'lowercase headers');

const fenced = 'Tutor reply from chat:\n\n```\nLesson: starter-01-verb-second\n' + EXACT + '\n```\n';
assertFive(parseFeedback(fenced), 'fenced paste with preamble');

const joinedNoExample = 'FEEDBACK Nice. NEW CARDS das Hobby, -s | the hobby das Fliegenfischen | fly fishing der Beruf, -e | the job';
const noExample = parseFeedback(joinedNoExample);
assert.strictEqual(noExample.ok, true);
assert.deepStrictEqual(germans(noExample), ['das Hobby, -s', 'das Fliegenfischen', 'der Beruf, -e']);

const mixed = parseFeedback(EXACT + '\nnot a card line\nonly-one-side |');
assert.strictEqual(mixed.ok, true);
assert.strictEqual(mixed.cards.length, 5);
assert.strictEqual(mixed.skipped, 2);

const feedbackOnly = parseFeedback('FEEDBACK\nKeep practicing verb-second.');
assert.strictEqual(feedbackOnly.ok, true);
assert.strictEqual(feedbackOnly.cards.length, 0);
assert.match(feedbackOnly.text, /verb-second/);

assert.strictEqual(normalizeFeedbackText('a\u2028b\u00A0c\uFF5Cd').includes('\n'), true);
assert.strictEqual(normalizeFeedbackText('a\u00A0c\uFF5Cd'), 'a c|d');

console.log('feedback parser tests passed');
