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
  const pendingSelections = new Map();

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

    if (/^\d+$/.test(cleaned) && pendingSelections.has(chatId)) {
      const index = Number.parseInt(cleaned, 10) - 1;
      const variants = pendingSelections.get(chatId) || [];
      const match = variants[index];
      if (match) {
        bot.sendMessage(chatId, formatAnswer(match), { parse_mode: 'HTML' });
      } else {
        bot.sendMessage(chatId, 'Выберите номер из списка или отправьте новый запрос.');
      }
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
      pendingSelections.set(chatId, others);
      bot.sendMessage(chatId, formatAlternativeMatches(others), {
        parse_mode: 'HTML',
        reply_markup: {
          inline_keyboard: buildAlternativeKeyboard(others),
        },
      });
    } else {
      pendingSelections.delete(chatId);
    }
  });

  bot.on('callback_query', (query) => {
    const { data, message } = query;
    if (!message || !data) {
      bot.answerCallbackQuery({ callback_query_id: query.id });
      return;
    }

    if (!data.startsWith('alt:')) {
      bot.answerCallbackQuery({ callback_query_id: query.id });
      return;
    }

    const index = Number.parseInt(data.slice(4), 10);
    const chatId = message.chat.id;
    const variants = pendingSelections.get(chatId) || [];
    const match = Number.isInteger(index) ? variants[index] : undefined;

    if (match) {
      bot.answerCallbackQuery({ callback_query_id: query.id });
      bot.sendMessage(chatId, formatAnswer(match), { parse_mode: 'HTML' });
    } else {
      bot.answerCallbackQuery({
        callback_query_id: query.id,
        text: 'Невозможно открыть вариант. Отправьте новый запрос.',
        show_alert: true,
      });
    }
  });

  return bot;
}

function buildAlternativeKeyboard(matches) {
  const buttons = matches.map((_, index) => ({
    text: String(index + 1),
    callback_data: `alt:${index}`,
  }));

  const rows = [];
  for (let i = 0; i < buttons.length; i += 3) {
    rows.push(buttons.slice(i, i + 3));
  }
  return rows;
}

module.exports = { startBot };
