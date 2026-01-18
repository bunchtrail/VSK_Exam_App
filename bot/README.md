# Telegram Bot for VVK Q&A

This bot lets you query exam question banks directly from Telegram. Send a fragment of a question — even incomplete — and the bot returns the best matching question with the correct answer and explanation.

## Quick Start

1. Change into the bot directory and install dependencies:
   ```bash
   cd bot
   npm install
   ```
2. Set the Telegram token:
   ```bash
   cp .env.example .env
   # edit .env and add your token
   ```
3. Run the bot:
   ```bash
   BOT_TOKEN=123456:ABC node src/index.js
   # or make sure BOT_TOKEN is defined in .env
   npm start
   ```

## Project Layout

- `src/index.js` – entry point; loads configuration and starts the bot.
- `src/telegramBot.js` – bot wiring, command handling, and search response flow.
- `src/exams/` – exam adapters (one per exam) that load and normalize questions.
- `src/exams/registry.js` – exam registry used by the bot and commands.
- `src/searchEngine.js` – high-performance fuzzy search across questions and answers.
- `src/formatters.js` – Telegram message formatting with HTML escape helpers.
- `src/textUtils.js` – text normalization and Levenshtein distance utilities.

The VVK dataset is read from `../vvk-2018-data.js`, so keep the bot folder next to the web app.

## Environment Variables

- `BOT_TOKEN` – Telegram Bot API token. Required.

## Notes

- The search engine indexes prompts, options, answers, and explanations for better recall on partial queries.
- If you expand the dataset, the bot automatically re-indexes on restart.
- Polling mode is enabled by default; adapt `src/index.js` if you need webhooks.

## Exam Adapter Input Format

Each exam adapter must export `{ id, title, loadQuestions }`. The `loadQuestions()` function returns an array of normalized `Question` objects. This is the structure the bot expects:

```js
// Question
{
  uid: string,                 // unique id for display/debugging
  topic: string,               // topic/title
  prompt: string,              // question text
  kind: string,                // question kind (e.g. multi_choice, text, ordering, matching)
  options: Array<{             // optional: answer options
    id: string,
    text: string
  }>,
  answers: string[],           // normalized correct answers (displayed as list)
  answerSummary: string,       // fallback single answer block (if answers is empty)
  answerTokens: Set<string>,   // tokens for search index (buildSearchEngine expects a Set)
  explanation: string,         // optional explanation
  weight: number,              // optional weight/score
  sourceNumber: number | null, // optional source number
  imagePath: string,           // optional path to image (absolute or relative to repo root)
  hasImage: boolean            // whether imagePath is present
}
```

Minimum required fields: `uid`, `topic`, `prompt`, `kind`, `options`, `answers`, `answerSummary`, `answerTokens`.

See `src/exams/vvk2018.js` for a full reference implementation.
