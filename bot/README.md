# Telegram Bot for VVK Q&A

This bot lets you query the VVK-2018 question bank directly from Telegram. Send a fragment of a question — even incomplete — and the bot returns the best matching question with the correct answer and explanation.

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
- `src/dataLoader.js` – transforms the exam dataset into a uniform structure.
- `src/searchEngine.js` – high-performance fuzzy search across questions and answers.
- `src/formatters.js` – Telegram message formatting with HTML escape helpers.
- `src/textUtils.js` – text normalization and Levenshtein distance utilities.

The dataset is read from `../vvk-2018-data.js`, so keep the bot folder next to the web app.

## Environment Variables

- `BOT_TOKEN` – Telegram Bot API token. Required.

## Notes

- The search engine indexes prompts, options, answers, and explanations for better recall on partial queries.
- If you expand the dataset, the bot automatically re-indexes on restart.
- Polling mode is enabled by default; adapt `src/index.js` if you need webhooks.
