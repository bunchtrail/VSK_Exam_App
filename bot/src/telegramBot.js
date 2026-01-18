const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const TelegramBot = require('node-telegram-bot-api');

const { buildSearchEngine } = require('./searchEngine');
const { formatAnswer, formatAlternativeMatches } = require('./formatters');
const { normalizeWhitespace, escapeHtml } = require('./textUtils');
const { EXAMS, listExams, getExamById, getDefaultExam } = require('./exams/registry');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..'); // как было (для картинок)
const IMAGE_CACHE = new Map();

// можно оставить 5 минут, но для UX лучше 10
const SELECTION_TTL_MS = 10 * 60 * 1000;

const SEARCH_RESULTS_LIMIT = 24;
const ALTERNATIVE_PAGE_SIZE = 6;

function userKeyOf(chatId, userId) {
  return `${chatId}:${userId}`;
}

function sanitizeHtmlMessage(text) {
  const input = String(text || '');
  return input.replace(
    /<(?!\/?(?:b|i|code|pre|u|s)(?:\s|>)|a\s+href=)/g,
    '&lt;'
  );
}

async function startBot({ token, polling = true }) {
  const defaultExam = getDefaultExam();
  if (!defaultExam) {
    throw new Error('В registry нет ни одного экзамена (EXAMS пуст).');
  }

  // 1) Загружаем все экзамены и строим отдельные индексы
  const enginesByExamId = new Map(); // examId -> { exam, engine, questionsCount }
  for (const exam of EXAMS) {
    const questions = await exam.loadQuestions();
    const engine = buildSearchEngine(questions);
    enginesByExamId.set(exam.id, { exam, engine, questionsCount: questions.length });
    console.log(`Loaded ${questions.length} questions for exam "${exam.id}"`);
  }

  const bot = new TelegramBot(token, { polling });

  // 2) Выбор экзамена пользователем
  const selectedExamByUser = new Map(); // userKey -> examId

  // 3) “Другие совпадения” — хранение по ключам (устойчиво и модульно)
  const selections = new Map(); // selectionKey -> Selection
  const lastKeyByUser = new Map(); // userKey -> selectionKey

  function cleanupSelections(now = Date.now()) {
    for (const [key, sel] of selections) {
      if (now - sel.createdAt > SELECTION_TTL_MS) selections.delete(key);
    }
    for (const [uKey, selKey] of lastKeyByUser) {
      if (!selections.has(selKey)) lastKeyByUser.delete(uKey);
    }
  }

  function getUserExam(chatId, userId) {
    const uKey = userKeyOf(chatId, userId);
    const examId = selectedExamByUser.get(uKey) || defaultExam.id;
    const entry = enginesByExamId.get(examId);
    return entry || enginesByExamId.get(defaultExam.id);
  }

  function buildExamMenu() {
    const items = listExams().map((e) => `/exam ${e.id}`);
    const rows = [];
    for (let i = 0; i < items.length; i += 2) {
      rows.push(items.slice(i, i + 2));
    }
    rows.push(['/exams']);

    return {
      reply_markup: {
        keyboard: rows,
        resize_keyboard: true,
        one_time_keyboard: false,
      },
    };
  }

  // Команды
  bot.onText(/^\/start/, (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(
      chatId,
      sanitizeHtmlMessage([
        'Привет! Я бот для поиска ответов по экзаменационным базам.',
        '',
        `Текущий экзамен по умолчанию: <b>${escapeHtml(defaultExam.title)}</b> (${escapeHtml(defaultExam.id)})`,
        '',
        'Команды:',
        '• /exams — список экзаменов',
        '• /exam <id> — выбрать экзамен',
        '• /exam — показать текущий',
        '',
        'Отправьте фрагмент вопроса — я найду лучший ответ.',
      ].join('\n')),
      { parse_mode: 'HTML', ...buildExamMenu() }
    );
  });

  bot.onText(/^\/exams$/, (msg) => {
    const chatId = msg.chat.id;
    const lines = ['<b>Доступные экзамены:</b>'];
    for (const e of listExams()) {
      const count = enginesByExamId.get(e.id)?.questionsCount;
      const suffix = Number.isFinite(count) ? ` — ${count} вопросов` : '';
      lines.push(`• <code>${escapeHtml(e.id)}</code> — ${escapeHtml(e.title)}${suffix}`);
    }
    lines.push('');
    lines.push('Выбор: <code>/exam vvk2018</code>');
    bot.sendMessage(chatId, sanitizeHtmlMessage(lines.join('\n')), {
      parse_mode: 'HTML',
      ...buildExamMenu(),
    });
  });

  bot.onText(/^\/exam(?:\s+([^\s]+))?$/, (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from?.id;
    if (!userId) return;

    const uKey = userKeyOf(chatId, userId);
    const arg = match?.[1]?.trim();

    if (!arg) {
      const currentId = selectedExamByUser.get(uKey) || defaultExam.id;
      const current = enginesByExamId.get(currentId)?.exam || defaultExam;
      bot.sendMessage(
        chatId,
        sanitizeHtmlMessage(
          `Текущий экзамен: <b>${escapeHtml(current.title)}</b> (<code>${escapeHtml(current.id)}</code>)`
        ),
        { parse_mode: 'HTML' }
      );
      return;
    }

    const exam = getExamById(arg);
    if (!exam || !enginesByExamId.has(exam.id)) {
      bot.sendMessage(
        chatId,
        sanitizeHtmlMessage(
          `Неизвестный экзамен: <code>${escapeHtml(arg)}</code>\nПосмотрите список: /exams`
        ),
        { parse_mode: 'HTML' }
      );
      return;
    }

    selectedExamByUser.set(uKey, exam.id);
    bot.sendMessage(
      chatId,
      sanitizeHtmlMessage(
        `Ок. Выбран экзамен: <b>${escapeHtml(exam.title)}</b> (<code>${escapeHtml(exam.id)}</code>)`
      ),
      { parse_mode: 'HTML', ...buildExamMenu() }
    );
  });

  bot.onText(/^\/help/, (msg) => {
    const chatId = msg.chat.id;
    bot.sendMessage(
      chatId,
      [
        'Введите часть вопроса или ключевые слова.',
        'Я сопоставлю запрос с выбранным экзаменом и пришлю ответ.',
        '',
        'Команды:',
        '• /exams — список экзаменов',
        '• /exam <id> — выбрать экзамен',
      ].join('\n')
    );
  });

  // Основной обработчик
  bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from?.id;
    const text = typeof msg.text === 'string' ? msg.text : '';

    if (!userId || !text || text.startsWith('/')) return;

    cleanupSelections();

    const cleaned = normalizeWhitespace(text);
    if (!cleaned) {
      await bot.sendMessage(chatId, 'Пожалуйста, отправьте текст вопроса.');
      return;
    }

    const uKey = userKeyOf(chatId, userId);

    try {
      // 1) Цифровой выбор
      if (/^\d+$/.test(cleaned)) {
        const selKey = lastKeyByUser.get(uKey);
        const selection = selKey ? selections.get(selKey) : null;

        if (!selection || !isSelectionActive(selection)) {
          if (selKey) selections.delete(selKey);
          lastKeyByUser.delete(uKey);
          await bot.sendMessage(chatId, 'Список вариантов устарел. Отправьте новый запрос.');
          return;
        }

        if (!selection.listMessageId) {
          await bot.sendMessage(
            chatId,
            'Чтобы выбрать вариант, сначала нажмите кнопку «Показать другие совпадения».'
          );
          return;
        }

        const index = Number.parseInt(cleaned, 10) - 1;
        const match = selection.variants[index];

        if (match) {
          selections.delete(selection.key);
          if (lastKeyByUser.get(uKey) === selection.key) lastKeyByUser.delete(uKey);
          await respondWithMatch(bot, chatId, match, selection.examTitle);
        } else {
          await bot.sendMessage(chatId, 'Выберите номер из списка или отправьте новый запрос.');
        }
        return;
      }

      // 2) Поиск по выбранному экзамену
      const { exam, engine } = getUserExam(chatId, userId);
      const results = engine.search(cleaned, SEARCH_RESULTS_LIMIT);

      if (!results.length) {
        await bot.sendMessage(chatId, 'Не нашёл совпадений. Попробуйте уточнить запрос.');
        return;
      }

      const [best, ...others] = results;

      const selection = others.length
        ? createSelection({
            query: cleaned,
            variants: others,
            chatId,
            userId,
            examId: exam.id,
            examTitle: exam.title,
          })
        : null;

      const replyMarkup = selection
        ? {
            inline_keyboard: [
              [{ text: 'Показать другие совпадения', callback_data: `altshow:${selection.key}:0` }],
            ],
          }
        : undefined;

      const messageId = await respondWithMatch(bot, chatId, best, exam.title, { replyMarkup });

      if (selection) {
        selection.triggerMessageId = Number.isInteger(messageId) ? messageId : null;
        selections.set(selection.key, selection);
        lastKeyByUser.set(uKey, selection.key);
      } else {
        const prevKey = lastKeyByUser.get(uKey);
        if (prevKey) selections.delete(prevKey);
        lastKeyByUser.delete(uKey);
      }
    } catch (error) {
      console.error('Failed to process incoming message', error);
      await bot.sendMessage(chatId, 'Внутренняя ошибка. Попробуйте ещё раз.');
    }
  });

  // Callback’и для альтернатив
  bot.on('callback_query', async (query) => {
    try {
      const { data, message, from } = query;
      if (!message || !data || !from?.id) {
        await bot.answerCallbackQuery({ callback_query_id: query.id });
        return;
      }

      cleanupSelections();

      const chatId = message.chat.id;
      const userId = from.id;
      const uKey = userKeyOf(chatId, userId);

      const parseKeyOffset = (prefix) => {
        const [, key = '', offsetRaw = '0'] = data.split(':');
        const offset = Number.parseInt(offsetRaw, 10);
        return { key, offset };
      };

      if (data.startsWith('altshow:')) {
        const { key, offset } = parseKeyOffset('altshow:');
        const selection = selections.get(key);

        if (!selection || selection.chatId !== chatId || selection.userId !== userId) {
          await bot.answerCallbackQuery({
            callback_query_id: query.id,
            text: 'Этот список вариантов устарел. Отправьте новый запрос.',
            show_alert: true,
          });
          return;
        }

        if (
          typeof selection.triggerMessageId === 'number' &&
          selection.triggerMessageId !== message.message_id
        ) {
          await bot.answerCallbackQuery({
            callback_query_id: query.id,
            text: 'Этот запрос устарел. Отправьте новый.',
            show_alert: true,
          });
          return;
        }

        if (!isSelectionActive(selection)) {
          selections.delete(key);
          if (lastKeyByUser.get(uKey) === key) lastKeyByUser.delete(uKey);
          await bot.answerCallbackQuery({
            callback_query_id: query.id,
            text: 'Этот список вариантов устарел. Отправьте новый запрос.',
            show_alert: true,
          });
          return;
        }

        const targetMessageId = Number.isInteger(selection.listMessageId)
          ? selection.listMessageId
          : undefined;

        const success = await showAlternativeMatches(
          bot,
          chatId,
          selection,
          offset,
          targetMessageId
        );

        if (!success) {
          await bot.answerCallbackQuery({
            callback_query_id: query.id,
            text: 'Не удалось показать варианты. Отправьте новый запрос.',
            show_alert: true,
          });
          return;
        }

        await bot.answerCallbackQuery({ callback_query_id: query.id });
        return;
      }

      if (data.startsWith('altmore:')) {
        const [, key = '', offsetRaw = ''] = data.split(':');
        const offset = Number.parseInt(offsetRaw, 10);
        const selection = selections.get(key);

        if (
          !selection ||
          selection.chatId !== chatId ||
          selection.userId !== userId ||
          (typeof selection.listMessageId === 'number' &&
            selection.listMessageId !== message.message_id)
        ) {
          await bot.answerCallbackQuery({
            callback_query_id: query.id,
            text: 'Этот список вариантов устарел. Отправьте новый запрос.',
            show_alert: true,
          });
          return;
        }

        if (!isSelectionActive(selection)) {
          selections.delete(key);
          if (lastKeyByUser.get(uKey) === key) lastKeyByUser.delete(uKey);
          await bot.answerCallbackQuery({
            callback_query_id: query.id,
            text: 'Этот список вариантов устарел. Отправьте новый запрос.',
            show_alert: true,
          });
          return;
        }

        const success = await showAlternativeMatches(
          bot,
          chatId,
          selection,
          offset,
          message.message_id
        );

        if (!success) {
          await bot.answerCallbackQuery({
            callback_query_id: query.id,
            text: 'Не удалось показать варианты. Отправьте новый запрос.',
            show_alert: true,
          });
          return;
        }

        await bot.answerCallbackQuery({ callback_query_id: query.id });
        return;
      }

      if (!data.startsWith('alt:')) {
        await bot.answerCallbackQuery({ callback_query_id: query.id });
        return;
      }

      const [, key = '', indexRaw = ''] = data.split(':');
      const index = Number.parseInt(indexRaw, 10);
      const selection = selections.get(key);

      if (
        !selection ||
        selection.chatId !== chatId ||
        selection.userId !== userId ||
        (typeof selection.listMessageId === 'number' &&
          selection.listMessageId !== message.message_id)
      ) {
        await bot.answerCallbackQuery({
          callback_query_id: query.id,
          text: 'Этот список вариантов устарел. Отправьте новый запрос.',
          show_alert: true,
        });
        return;
      }

      if (!isSelectionActive(selection)) {
        selections.delete(key);
        if (lastKeyByUser.get(uKey) === key) lastKeyByUser.delete(uKey);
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

      selections.delete(key);
      if (lastKeyByUser.get(uKey) === key) lastKeyByUser.delete(uKey);

      await bot.answerCallbackQuery({ callback_query_id: query.id });
      await respondWithMatch(bot, chatId, match, selection.examTitle);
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

async function showAlternativeMatches(bot, chatId, selection, requestedOffset, messageId) {
  const total = selection.variants.length;
  if (!total) return false;

  const maxOffset = Math.max(0, total - 1);
  const numericOffset = Number.isFinite(requestedOffset) ? Math.floor(requestedOffset) : 0;
  const offset = Math.min(Math.max(0, numericOffset), maxOffset);
  const matches = selection.variants.slice(offset, offset + ALTERNATIVE_PAGE_SIZE);

  if (!matches.length) return false;

  const replyMarkup = {
    inline_keyboard: buildAlternativeKeyboard(matches, selection.key, offset, total),
  };

  const text = sanitizeHtmlMessage(formatAlternativeMatches(matches, offset, total));

  try {
    if (messageId) {
      await bot.editMessageText(text, {
        chat_id: chatId,
        message_id: messageId,
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
      selection.listMessageId = messageId;
    } else {
      const response = await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
      selection.listMessageId = response.message_id;
    }
    return true;
  } catch (error) {
    console.error('Failed to deliver alternative matches', error);
    return false;
  }
}

function buildAlternativeKeyboard(matches, key, offset, total) {
  const buttons = matches.map((_, index) => ({
    text: String(offset + index + 1),
    callback_data: `alt:${key}:${offset + index}`,
  }));

  const rows = [];
  for (let i = 0; i < buttons.length; i += 3) rows.push(buttons.slice(i, i + 3));

  const navButtons = [];
  if (offset > 0) {
    const prevOffset = Math.max(0, offset - ALTERNATIVE_PAGE_SIZE);
    navButtons.push({ text: '◀ Назад', callback_data: `altmore:${key}:${prevOffset}` });
  }

  const nextOffset = offset + matches.length;
  if (nextOffset < total) navButtons.push({ text: 'Ещё ▶', callback_data: `altmore:${key}:${nextOffset}` });

  if (navButtons.length) rows.push(navButtons);
  return rows;
}

async function respondWithMatch(bot, chatId, match, examTitle, options = {}) {
  const { replyMarkup } = options;

  const header = examTitle ? `<b>Экзамен:</b> ${escapeHtml(examTitle)}\n\n` : '';
  const response = await bot.sendMessage(chatId, sanitizeHtmlMessage(header + formatAnswer(match)), {
    parse_mode: 'HTML',
    reply_markup: replyMarkup,
  });

  try {
    await sendQuestionImage(bot, chatId, match.question);
  } catch (error) {
    console.error('Failed to send question image', error);
  }

  return response?.message_id;
}

async function sendQuestionImage(bot, chatId, question) {
  const imagePath = question?.imagePath;
  if (!imagePath) return;

  const resolvedPath = path.isAbsolute(imagePath)
    ? imagePath
    : path.resolve(PROJECT_ROOT, imagePath);

  const cacheKey = resolvedPath;
  const cached = IMAGE_CACHE.get(cacheKey);
  const caption = sanitizeHtmlMessage(buildImageCaption(question));

  if (cached === false) return;
  if (typeof cached === 'string' && cached) {
    await bot.sendPhoto(chatId, cached, { caption, parse_mode: 'HTML' });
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
    const response = await bot.sendPhoto(chatId, resolvedPath, { caption, parse_mode: 'HTML' });
    const photoVariants = Array.isArray(response.photo) ? response.photo : [];
    const bestVariant = selectLargestPhoto(photoVariants);
    if (bestVariant?.file_id) IMAGE_CACHE.set(cacheKey, bestVariant.file_id);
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

  if (caption && caption.length <= 1024) return caption;
  if (idLine) return idLine.length <= 1024 ? idLine : `${idLine.slice(0, 1019)}…`;
  return '';
}

function createSelection({ query, variants, chatId, userId, examId, examTitle }) {
  const queryHash = crypto.createHash('sha1').update(query).digest('hex').slice(0, 8);
  const key = `${queryHash}${crypto.randomBytes(2).toString('hex')}`;
  return {
    key,
    queryHash,
    variants,
    createdAt: Date.now(),
    listMessageId: null,
    triggerMessageId: null,
    chatId,
    userId,
    examId,
    examTitle,
  };
}

function isSelectionActive(selection) {
  return Date.now() - selection.createdAt <= SELECTION_TTL_MS;
}

module.exports = { startBot };
