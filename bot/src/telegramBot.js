const TelegramBot = require('node-telegram-bot-api');
const { loadQuestions } = require('./dataLoader');
const { buildSearchEngine } = require('./searchEngine');
const { formatAnswer, formatAlternativeMatches } = require('./formatters');
const { normalizeWhitespace } = require('./textUtils');

async function startBot({ token, polling = true }) {
  const questions = await loadQuestions();
  const searchEngine = buildSearchEngine(questions);

  console.log(`Loaded ${questions.length} questions into search index.`);

  const bot = new TelegramBot(token, { polling });

  bot.onText(/^\/start/, (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(
      chatId,
      [
        'Привет! Отправьте фрагмент вопроса — я найду лучший ответ из базы ВВК-2018.',
        '',
        '• Можно вводить неполный текст вопроса.',
        '• Используйте /help для подсказок.',
      ].join('\n')
    );
  });

  bot.onText(/^\/help/, (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(
      chatId,
      [
        'Введите часть вопроса или ключевые слова.',
        'Я сопоставлю запрос с базой и пришлю ответ.',
        '',
        'Примеры:',
        '• Множественный доступ память',
        '• супер эвм производительность',
      ].join('\n')
    );
  });

  bot.on('message', (msg) => {
    const chatId = msg.chat.id;
    const text = typeof msg.text === 'string' ? msg.text : '';

    if (!text || text.startsWith('/')) {
      return;
    }

    const cleaned = normalizeWhitespace(text);
    if (!cleaned) {
      bot.sendMessage(chatId, 'Пожалуйста, отправьте текст вопроса.');
      return;
    }

    const results = searchEngine.search(cleaned, 3);

    if (!results.length) {
      bot.sendMessage(
        chatId,
        'Не нашёл совпадений. Попробуйте уточнить или добавить ключевые слова.'
      );
      return;
    }

    const [best, ...others] = results;
    bot.sendMessage(chatId, formatAnswer(best), { parse_mode: 'HTML' });

    if (others.length) {
      bot.sendMessage(chatId, formatAlternativeMatches(others), {
        parse_mode: 'HTML',
      });
    }
  });

  return bot;
}

module.exports = { startBot };
