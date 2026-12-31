# 🇩🇪 Ultimate Flashcards — Learn German

A premium, high-performance Progressive Web App (PWA) for German vocabulary and a daily **Today** lesson flow. Everything stays on the device: no backend, no build step.

🚀 **[Open the App](https://vibeuna.github.io/GermanFlashcards/)**

---

## ✨ Features

- **Today flow**: Review due flashcards first (existing SRS, ~10 minute soft cap, skip ahead allowed), then one ~20-minute lesson.
- **3D Flashcard Engine**: Interactive study mode with CSS 3D flip animations. Cards, settings, and review screens stay available from the Cards tab.
- **Spaced Repetition (SRS)**: Six review grades with customizable intervals.
- **Lessons**: Grammar, YouTube video, and writing activities from a documented JSON pack. Progress and drafts autosave locally.
- **Tutor loop**: Share/copy a plain-text pack, then paste feedback and optional new cards.
- **German dictation**: A mic button on lesson free-text fields records on the device, recognizes German only, and inserts the transcript at the cursor.
- **OCR Scanning**: Camera scan with Tesseract.js.
- **Privacy First**: `localStorage` only. Imported weekly packs never leave the device.
- **PWA Support**: Offline app shell. The service worker updates from the network when online and does not cache YouTube.
- **Data Portability**: CSV import/export plus a full JSON backup that includes review progress.

---

## Daily Today flow

1. Open the app. It starts on **Today**.
2. Review due cards with the existing study buttons. After about 10 minutes a banner offers to continue to the lesson. **Skip to lesson** is always available.
3. Study the next unfinished lesson in pack order (not by calendar date).
4. Existing flashcard tools live under **Cards**.

Starter content is bundled in `lessons/starter.json`: seven A1→A2 lessons on verb-second word order, articles, possessives, and the accusative, with family, daily routine, Vienna public transport, shopping, and work.

---

## Lesson pack JSON schema

Weekly packs are imported from a file or paste. Invalid packs are rejected and nothing is stored.

```json
{
  "format": "german-flashcards-lessons",
  "version": 1,
  "packId": "week-2026-01",
  "title": "Week 1",
  "lessons": [
    {
      "id": "week1-verb-second",
      "title": "Verb-second word order",
      "type": "grammar",
      "minutes": 20,
      "topic": "family",
      "cards": [
        {
          "german": "die Familie, -n",
          "english": "the family",
          "example": "Meine Familie wohnt in Wien."
        }
      ],
      "explanation": "In a German main clause the conjugated verb is in position 2.",
      "questions": [
        {
          "id": "q1",
          "type": "mcq",
          "prompt": "Which sentence is correct?",
          "choices": [
            "Heute ich arbeite.",
            "Heute arbeite ich."
          ],
          "answer": 1
        },
        {
          "id": "q2",
          "type": "fill",
          "prompt": "Heute ___ ich. (arbeiten)",
          "answers": ["arbeite"]
        }
      ]
    },
    {
      "id": "week1-video",
      "title": "Introduce yourself",
      "type": "video",
      "minutes": 20,
      "video": {
        "youtubeId": "Yaelm87PTvg",
        "title": "Introduce yourself in German (for absolute beginners)",
        "start": 0,
        "end": 249
      },
      "questions": [
        {
          "id": "v1",
          "type": "mcq",
          "prompt": "What do speakers say when they give their name?",
          "choices": ["Ich wohne …", "Ich heiße …"],
          "answer": 1
        }
      ],
      "summaryPrompt": "Write 4 short German sentences introducing yourself.",
      "offlineExercise": {
        "prompt": "Write a short self-introduction in German.",
        "starters": ["Ich heiße …", "Ich komme aus …"]
      }
    },
    {
      "id": "week1-writing",
      "title": "Write about your day",
      "type": "writing",
      "minutes": 20,
      "prompt": "Write 8 short German sentences about your workday.",
      "starters": ["Am Morgen stehe ich um … Uhr auf.", "Ich fahre mit … zur Arbeit."]
    }
  ]
}
```

Rules:

- `format` must be `german-flashcards-lessons` when present. `version` must be `1` when present.
- Each lesson needs `id` (`A–Z`, `a–z`, `0–9`, `.`, `_`, `-`), `title`, and `type`: `grammar`, `video`, or `writing`.
- Grammar lessons need `explanation` and at least one question.
- Video lessons need `video.youtubeId` (11-character YouTube id). `start` / `end` are optional seconds. Include `questions` and/or `summaryPrompt`. `offlineExercise` is optional.
- Writing lessons need `prompt`. `starters` is optional.
- Questions are `mcq` (`choices` + zero-based `answer`) or `fill` (`answers` array of accepted variants).
- Fill-in grading ignores case and extra whitespace, and treats `ä/ö/ü/ß` as equal to `ae/oe/ue/ss`.
- `cards` are optional. Each card needs `german` and `english`; `example` is optional.
- Lesson text is rendered as plain text. HTML is not interpreted.
- Importing a pack appends new lesson ids and updates lesson content for ids already on the device. Completed ids stay completed.
- Lesson cards merge into the deck only when the German headword is new. Existing cards and review dates are left unchanged. Cards the learner deleted do not come back from a pack.

---

## Tutor share text and feedback paste format

**Share / Copy** produces plain text like:

```
Lesson: starter-07-work-writing — Write about work and your day
Type: writing
Prompt: Write 8–10 short German sentences about a workday or study day.
Learner text:
Am Morgen stehe ich um sieben Uhr auf.
Wrong answers:
(none)
```

Video lessons also include the YouTube link and time range.

Paste the tutor reply in this human-readable format:

```
FEEDBACK
Your verb-second sentences are clear. After heute, put the verb next: Heute fahre ich…

NEW CARDS
die Kollegin, -nen | the colleague (female) | Meine Kollegin kommt aus Wien.
der Feierabend, -e | the end of the workday | Um fünf Uhr habe ich Feierabend.
```

Accepted card lines:

- `German | English | Example` (example optional)
- or labelled blocks:

```
German: die Kollegin, -nen
English: the colleague (female)
Example: Meine Kollegin kommt aus Wien.
```

`NEW CARDS` is optional. Feedback-only pastes are valid. New cards merge with the same duplicate/deleted-card rules as lesson cards.

The paste parser accepts the same reply after a phone copy that turns line breaks into spaces, `\r`, or Unicode line separators, and it still finds `FEEDBACK` and `NEW CARDS` when those headers are not alone on a line. After Apply, the result line reports `added N, duplicates N, unreadable N`.

Paste the reply in the lesson, or in the **Tutor feedback** card on Today after the lesson is finished. Today links the reply to a `Lesson: <id>` line when that id is in the pack, otherwise to the lesson you last shared. **Past lessons** reopens a finished lesson without changing which lesson comes next.

---

## Full JSON backup

**Download backup** writes `german-flashcards-backup.json`:

```json
{
  "format": "german-flashcards-backup",
  "version": 1,
  "exportedAt": "2026-01-01T08:00:00.000Z",
  "cards": [
    {
      "german": "die Familie, -n",
      "english": "the family",
      "example": "Meine Familie wohnt in Wien.",
      "level": 1,
      "nextReview": 1767225600000,
      "lastReview": 1767139200000
    }
  ],
  "settings": {
    "intervalWrong": 1,
    "intervalCorrect": 3,
    "intervalSemiEasy": 7,
    "intervalEasy": 14,
    "intervalOneMonth": 30,
    "intervalTwoMonths": 60,
    "studyDirection": "de-en"
  },
  "deletedCards": ["das alte wort"],
  "lessons": {
    "pack": { "format": "german-flashcards-lessons", "version": 1, "lessons": [] },
    "progress": { "completedIds": [], "drafts": {}, "wrongLog": [] }
  }
}
```

Restore replaces cards, settings, deleted-card memory, and lesson progress on this device after confirmation. Invalid backups are rejected.

---

## German dictation

Writing answers, video summaries, offline exercises, and fill-in answers have a **Mic** button. Recognition is locked to German. The transcript is inserted at the cursor so it can be edited before sharing.

The first use asks before downloading the speech model. The French/German pack `fr-de.tzf.gz` is 32,274,593 bytes and the required Silero voice detector is 1,936,861 bytes, about 32.6 MB together. That download can use mobile data. After it is cached, dictation works offline. The model files are not stored in this repository.

The single-threaded TinyASR WebAssembly runtime is vendored in `vendor/tinyasr/` under the Apache License 2.0. It does not need COOP or COEP headers, so it runs on GitHub Pages. Audio is not uploaded.

If the microphone is denied or the browser cannot run the runtime, the field still accepts typing. Phone keyboard dictation is another way to enter German.

When a field was filled by dictation, the tutor pack marks that text with `(spoken)` and adds: `Note: spoken. Mistakes may be recognition errors.` The lesson JSON schema and the tutor feedback paste format are unchanged.

Speech runtime: [TinyASR](https://github.com/dkaraush/tinyasr). Model files: [TelegramMessenger/TinyASR](https://huggingface.co/TelegramMessenger/TinyASR).

Existing installs keep `germanFlashcards` and `germanFlashcardsSettings`. The new keys are `germanFlashcardsLessons` and `germanFlashcardsDeleted`.

---

## 🛠️ Technical Stack

- **Frontend**: Vanilla HTML5, CSS3, and ES6+ JavaScript. No build step.
- **OCR**: [Tesseract.js](https://tesseract.projectnaptha.com/)
- **Speech**: On-device TinyASR dictation, German only, model cached after the first agreed download
- **PWA**: Service worker with network-first app shell updates and cache fallback offline. The speech-model cache is kept across app updates.
- **Storage**: `localStorage`

---

## 💻 Local Development

1. Clone the repository:
   ```bash
   git clone https://github.com/vibeuna/GermanFlashcards.git
   ```
2. Serve the directory (needed for the service worker and lesson JSON):
   ```bash
   python3 -m http.server 8000
   ```
3. Open `http://localhost:8000`.

---

## 📜 License

MIT License - Feel free to use and adapt this for your own language learning journey!
