const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const TelegramBot = require('node-telegram-bot-api');
const { loadQuestions } = require('./dataLoader');
const { buildSearchEngine } = require('./searchEngine');
const { formatAnswer, formatAlternativeMatches } = require('./formatters');
const { normalizeWhitespace, escapeHtml } = require('./textUtils');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const IMAGE_CACHE = new Map();
const SELECTION_TTL_MS = 5 * 60 * 1000;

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

  bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const text = typeof msg.text === 'string' ? msg.text : '';

    if (!text || text.startsWith('/')) {
      return;
    }

    const cleaned = normalizeWhitespace(text);
    if (!cleaned) {
      await bot.sendMessage(chatId, 'Пожалуйста, отправьте текст вопроса.');
      return;
    }

    try {
      if (/^\d+$/.test(cleaned)) {
        const selection = pendingSelections.get(chatId);
        if (!selection || !isSelectionActive(selection)) {
          pendingSelections.delete(chatId);
          await bot.sendMessage(chatId, 'Список вариантов устарел. Отправьте новый запрос.');
          return;
        }

        const index = Number.parseInt(cleaned, 10) - 1;
        const match = selection.variants[index];

        if (match) {
          pendingSelections.delete(chatId);
          await respondWithMatch(bot, chatId, match);
        } else {
          await bot.sendMessage(
            chatId,
            'Выберите номер из списка или отправьте новый запрос.'
          );
        }
        return;
      }

      const results = searchEngine.search(cleaned, 3);

      if (!results.length) {
        await bot.sendMessage(
          chatId,
          'Не нашёл совпадений. Попробуйте уточнить или добавить ключевые слова.'
        );
        return;
      }

      const [best, ...others] = results;
      await respondWithMatch(bot, chatId, best);

      if (others.length) {
        const selection = createSelection(cleaned, others);
        pendingSelections.set(chatId, selection);

        await bot.sendMessage(chatId, formatAlternativeMatches(others), {
          parse_mode: 'HTML',
          reply_markup: {
            inline_keyboard: buildAlternativeKeyboard(others, selection.key),
          },
        });
      } else {
        pendingSelections.delete(chatId);
      }
    } catch (error) {
      console.error('Failed to process incoming message', error);
      await bot.sendMessage(
        chatId,
        'Не удалось обработать запрос из-за внутренней ошибки. Попробуйте ещё раз.'
      );
    }
  });

  bot.on('callback_query', async (query) => {
    try {
      const { data, message } = query;
      if (!message || !data) {
        await bot.answerCallbackQuery({ callback_query_id: query.id });
        return;
      }

      if (!data.startsWith('alt:')) {
        await bot.answerCallbackQuery({ callback_query_id: query.id });
        return;
      }

      const [, key = '', indexRaw = ''] = data.split(':');
      const index = Number.parseInt(indexRaw, 10);
      const chatId = message.chat.id;
      const selection = pendingSelections.get(chatId);

      if (!selection || selection.key !== key) {
        await bot.answerCallbackQuery({
          callback_query_id: query.id,
          text: 'Этот список вариантов устарел. Отправьте новый запрос.',
          show_alert: true,
        });
        return;
      }

      if (!isSelectionActive(selection)) {
        pendingSelections.delete(chatId);
        await bot.answerCallbackQuery({
          callback_query_id: query.id,
          text: 'Этот список вариантов устарел. Отправьте новый запрос.',
          show_alert: true,
        });
        return;
      }

      const match = Number.isInteger(index) ? selection.variants[index] : undefined;

      if (!match) {
        await bot.answerCallbackQuery({
          callback_query_id: query.id,
          text: 'Невозможно открыть вариант. Отправьте новый запрос.',
          show_alert: true,
        });
        return;
      }

      pendingSelections.delete(chatId);
      await bot.answerCallbackQuery({ callback_query_id: query.id });
      await respondWithMatch(bot, chatId, match);
    } catch (error) {
      console.error('Failed to process callback query', error);
      await bot.answerCallbackQuery({
        callback_query_id: query.id,
        text: 'Произошла ошибка. Попробуйте ещё раз.',
        show_alert: true,
      });
    }
  });

  return bot;
}

function buildAlternativeKeyboard(matches, key) {
  const buttons = matches.map((_, index) => ({
    text: String(index + 1),
    callback_data: `alt:${key}:${index}`,
  }));

  const rows = [];
  for (let i = 0; i < buttons.length; i += 3) {
    rows.push(buttons.slice(i, i + 3));
  }
  return rows;
}

async function respondWithMatch(bot, chatId, match) {
  await bot.sendMessage(chatId, formatAnswer(match), { parse_mode: 'HTML' });
  try {
    await sendQuestionImage(bot, chatId, match.question);
  } catch (error) {
    console.error('Failed to send question image', error);
  }
}

async function sendQuestionImage(bot, chatId, question) {
  const imagePath = question?.imagePath;
  if (!imagePath) return;

  const resolvedPath = path.isAbsolute(imagePath)
    ? imagePath
    : path.resolve(PROJECT_ROOT, imagePath);
  const cacheKey = resolvedPath;
  const cached = IMAGE_CACHE.get(cacheKey);
  const caption = buildImageCaption(question);

  if (cached === false) return;
  if (typeof cached === 'string' && cached) {
    await bot.sendPhoto(chatId, cached, {
      caption,
      parse_mode: 'HTML',
    });
    return;
  }

  try {
    await fs.access(resolvedPath);
  } catch (error) {
    IMAGE_CACHE.set(cacheKey, false);
    console.warn(`Image file not found at ${resolvedPath} for question ${question?.uid}`);
    await bot.sendMessage(chatId, '⚠️ Не удалось прикрепить изображение.');
    return;
  }

  try {
    const response = await bot.sendPhoto(chatId, resolvedPath, {
      caption,
      parse_mode: 'HTML',
    });

    const photoVariants = Array.isArray(response.photo) ? response.photo : [];
    const bestVariant = selectLargestPhoto(photoVariants);
    if (bestVariant?.file_id) {
      IMAGE_CACHE.set(cacheKey, bestVariant.file_id);
    }
  } catch (error) {
    IMAGE_CACHE.set(cacheKey, false);
    console.error(`Failed to upload image ${resolvedPath}`, error);
    await bot.sendMessage(chatId, '⚠️ Не удалось прикрепить изображение.');
  }
}

function selectLargestPhoto(photos) {
  return photos.reduce((best, current) => {
    if (!current) return best;
    if (!best) return current;
    const bestSize = best.file_size || 0;
    const currentSize = current.file_size || 0;
    return currentSize > bestSize ? current : best;
  }, null);
}

function buildImageCaption(question) {
  const prompt = String(question?.prompt || '');
  const idLine = question?.uid ? `<i>ID:</i> ${escapeHtml(question.uid)}` : '';

  const compose = (promptText) => {
    if (promptText) {
      return idLine
        ? `<b>Вопрос:</b> ${escapeHtml(promptText)}\n${idLine}`
        : `<b>Вопрос:</b> ${escapeHtml(promptText)}`;
    }
    return idLine;
  };

  let truncated = prompt;
  let caption = compose(truncated);

  while (caption && caption.length > 1024 && truncated.length > 0) {
    const nextLength = Math.max(0, truncated.length - 25);
    truncated = truncated.slice(0, nextLength).trimEnd();
    if (!truncated.length) break;
    truncated = `${truncated}…`;
    caption = compose(truncated);
  }

  if (caption && caption.length <= 1024) {
    return caption;
  }

  if (idLine) {
    return idLine.length <= 1024 ? idLine : `${idLine.slice(0, 1019)}…`;
  }

  return '';
}

function createSelection(query, variants) {
  const queryHash = crypto.createHash('sha1').update(query).digest('hex').slice(0, 8);
  const key = `${queryHash}${crypto.randomBytes(2).toString('hex')}`;
  return {
    key,
    queryHash,
    variants,
    createdAt: Date.now(),
  };
}

function isSelectionActive(selection) {
  return Date.now() - selection.createdAt <= SELECTION_TTL_MS;
}

module.exports = { startBot };
