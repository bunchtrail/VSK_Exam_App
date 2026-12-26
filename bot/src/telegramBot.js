const path = require('path');
const fs = require('fs/promises');
const crypto = require('crypto');
const TelegramBot = require('node-telegram-bot-api');

const { buildSearchEngine } = require('./searchEngine');
const { formatAnswer, formatAlternativeMatches } = require('./formatters');
const { normalizeWhitespace, escapeHtml } = require('./textUtils');
const {
  EXAMS,
  listExams,
  getExamById,
  getDefaultExam,
} = require('./exams/registry');

const PROJECT_ROOT = path.resolve(__dirname, '..', '..');
const IMAGE_CACHE = new Map();

// Время жизни сессии выбора (15 минут)
const SELECTION_TTL_MS = 15 * 60 * 1000;
const SEARCH_RESULTS_LIMIT = 24;
const ALTERNATIVE_PAGE_SIZE = 6;

function userKeyOf(chatId, userId) {
  return `${chatId}:${userId}`;
}

function sanitizeHtmlMessage(text) {
  const input = String(text || '');
  return input.replace(
    /<(?!\/?(?:b|i|code|pre|u|s)(?:\s|>)|a\s+href=)/g,
    '&lt;',
  );
}

async function startBot({ token, polling = true }) {
  const registryDefault = getDefaultExam();
  if (!registryDefault) {
    throw new Error('В registry нет ни одного экзамена (EXAMS пуст).');
  }

  // 1. Загрузка данных и построение поисковых индексов
  const enginesByExamId = new Map();
  for (const exam of EXAMS) {
    let questions;
    try {
      questions = await exam.loadQuestions();
    } catch (e) {
      console.warn(
        `Skipping exam "${exam.id}": failed to load questions (${e.message}).`
      );
      continue;
    }
    if (!questions || questions.length === 0) {
      console.warn(`Skipping exam "${exam.id}": empty question set.`);
      continue;
    }
    enginesByExamId.set(exam.id, {
      exam,
      questions,
      engine: null,
      questionsCount: questions.length,
    });
    console.log(`Loaded ${questions.length} questions for exam "${exam.id}"`);
  }

  function ensureEngine(entry) {
    if (!entry.engine) {
      entry.engine = buildSearchEngine(entry.questions);
      entry.questions = null;
    }
    return entry.engine;
  }

  // Экзамены, чьи датасеты недоступны на этом сервере, не загрузятся.
  // Дефолтным считаем первый успешно загруженный (fallback на vvk).
  // Можно переопределить через env DEFAULT_EXAM (id экзамена).
  const envDefaultId = process.env.DEFAULT_EXAM;
  const defaultExam =
    (envDefaultId && enginesByExamId.get(envDefaultId)?.exam) ||
    enginesByExamId.get(registryDefault.id)?.exam ||
    enginesByExamId.values().next().value?.exam;
  if (!defaultExam) {
    throw new Error('Не удалось загрузить ни одного экзамена.');
  }

  const bot = new TelegramBot(token, { polling });

  // 2. Состояние бота
  const selectedExamByUser = new Map();
  const selections = new Map();
  const lastKeyByUser = new Map();

  function cleanupSelections(now = Date.now()) {
    for (const [key, sel] of selections) {
      if (now - sel.createdAt > SELECTION_TTL_MS) selections.delete(key);
    }
  }

  function getUserExam(chatId, userId) {
    const uKey = userKeyOf(chatId, userId);
    const examId = selectedExamByUser.get(uKey) || defaultExam.id;
    return enginesByExamId.get(examId) || enginesByExamId.get(defaultExam.id);
  }

  // --- UX: Клавиатуры ---

  function buildExamInlineKeyboard(currentExamId) {
    // Список экзаменов кнопками (только успешно загруженные)
    const buttons = listExams()
      .filter((e) => enginesByExamId.has(e.id))
      .map((e) => {
        const isSelected = e.id === currentExamId;
        const marker = isSelected ? '✅ ' : '';
        const count = enginesByExamId.get(e.id)?.questionsCount || 0;
        return [
          {
            text: `${marker}${e.title} (${count})`,
            callback_data: `set_exam:${e.id}`,
          },
        ];
      });
    return { inline_keyboard: buttons };
  }

  // --- Команды ---

  bot.onText(/^\/start/, async (msg) => {
    const chatId = msg.chat.id;
    const { exam } = getUserExam(chatId, msg.from?.id);

    await bot.sendMessage(
      chatId,
      sanitizeHtmlMessage(
        [
          '👋 <b>Привет! Я бот для поиска ответов.</b>',
          '',
          `🎓 Текущая база: <b>${escapeHtml(exam.title)}</b>`,
          '',
          '🔎 <b>Как пользоваться:</b>',
          'Отправьте текст вопроса или ключевые слова.',
          '',
          '👇 Для смены экзамена используйте меню ниже:',
        ].join('\n'),
      ),
      {
        parse_mode: 'HTML',
        reply_markup: buildExamInlineKeyboard(exam.id),
      },
    );
  });

  bot.onText(/^\/exams$/, async (msg) => {
    const chatId = msg.chat.id;
    const { exam } = getUserExam(chatId, msg.from?.id);

    await bot.sendMessage(chatId, '📂 <b>Выберите базу вопросов:</b>', {
      parse_mode: 'HTML',
      reply_markup: buildExamInlineKeyboard(exam.id),
    });
  });

  // Поддержка старой команды /exam id (текстовая)
  bot.onText(/^\/exam(?:\s+([^\s]+))?$/, (msg, match) => {
    const chatId = msg.chat.id;
    const userId = msg.from?.id;
    if (!userId) return;

    const uKey = userKeyOf(chatId, userId);
    const arg = match?.[1]?.trim();

    if (!arg) {
      const current = getUserExam(chatId, userId).exam;
      bot.sendMessage(
        chatId,
        `Текущий экзамен: <b>${escapeHtml(current.title)}</b>`,
        { parse_mode: 'HTML' },
      );
      return;
    }

    const examData = getExamById(arg);
    if (!examData) {
      bot.sendMessage(chatId, '❌ Экзамен не найден. Используйте /exams');
      return;
    }

    selectedExamByUser.set(uKey, examData.id);
    bot.sendMessage(
      chatId,
      `✅ Выбран экзамен: <b>${escapeHtml(examData.title)}</b>`,
      { parse_mode: 'HTML' },
    );
  });

  bot.onText(/^\/help/, (msg) => {
    bot.sendMessage(
      msg.chat.id,
      'Просто отправьте часть вопроса. Я найду наиболее похожие варианты.',
    );
  });

  // --- Обработка сообщений (Поиск) ---

  bot.on('message', async (msg) => {
    const chatId = msg.chat.id;
    const userId = msg.from?.id;
    const text = typeof msg.text === 'string' ? msg.text : '';

    if (!userId || !text || text.startsWith('/')) return;

    cleanupSelections();
    const cleaned = normalizeWhitespace(text);
    if (!cleaned) return;

    const uKey = userKeyOf(chatId, userId);

    try {
      // 1. Если пользователь ввел цифру (legacy support)
      if (/^\d+$/.test(cleaned)) {
        const selKey = lastKeyByUser.get(uKey);
        const selection = selKey ? selections.get(selKey) : null;

        if (selection && isSelectionActive(selection)) {
          const index = parseInt(cleaned, 10) - 1;
          const match = selection.variants[index];
          if (match) {
            // Если выбрали цифрой, показываем ответ и кнопку "Назад"
            await respondWithMatch(bot, chatId, match, selection.examTitle, {
              returnToKey: selection.key,
            });
            return;
          }
        }
      }

      // 2. Поиск
      const entry = getUserExam(chatId, userId);
      const { exam } = entry;
      const engine = ensureEngine(entry);
      // UX: Показываем "typing", чтобы пользователь видел реакцию
      bot.sendChatAction(chatId, 'typing').catch(() => {});

      const results = engine.search(cleaned, SEARCH_RESULTS_LIMIT);

      if (!results.length) {
        await bot.sendMessage(
          chatId,
          '🤷‍♂️ <b>Ничего не найдено.</b>\nПопробуйте переформулировать запрос или смените базу (/exams).',
          { parse_mode: 'HTML' },
        );
        return;
      }

      const [best, ...others] = results;

      // Создаем сессию выбора, если есть альтернативы
      const selection = others.length
        ? createSelection({
            query: cleaned,
            variants: results, // Сохраняем ВСЕ результаты для корректной навигации "Назад"
            chatId,
            userId,
            examId: exam.id,
            examTitle: exam.title,
          })
        : null;

      if (selection) {
        selections.set(selection.key, selection);
        lastKeyByUser.set(uKey, selection.key);
      } else {
        lastKeyByUser.delete(uKey);
      }

      const replyMarkup = selection
        ? {
            inline_keyboard: [
              [
                {
                  text: `📂 Показать другие варианты (${others.length})`,
                  callback_data: `altshow:${selection.key}:0`,
                },
              ],
            ],
          }
        : undefined;

      await respondWithMatch(bot, chatId, best, exam.title, { replyMarkup });
    } catch (error) {
      console.error('Error handling message:', error);
      await bot.sendMessage(chatId, '⚠️ Произошла ошибка при поиске.');
    }
  });

  // --- Обработка кнопок (Callbacks) ---

  bot.on('callback_query', async (query) => {
    const { data, message, from } = query;
    if (!message || !data) return;

    const chatId = message.chat.id;
    const uKey = userKeyOf(chatId, from.id);
    const toast = (text) =>
      bot.answerCallbackQuery({ callback_query_id: query.id, text });

    // 1. Смена экзамена
    if (data.startsWith('set_exam:')) {
      const newId = data.split(':')[1];
      const examObj = getExamById(newId);
      if (examObj) {
        selectedExamByUser.set(uKey, examObj.id);
        // Редактируем сообщение с подтверждением, убирая кнопки
        try {
          await bot.editMessageText(
            `✅ Выбрана база: <b>${escapeHtml(examObj.title)}</b>\n👇 Теперь отправьте вопрос.`,
            {
              chat_id: chatId,
              message_id: message.message_id,
              parse_mode: 'HTML',
              reply_markup: { inline_keyboard: [] },
            },
          );
        } catch (e) {
          // Если не удалось отредактировать (например, сообщение старое)
          await bot.sendMessage(chatId, `✅ База: ${examObj.title}`);
        }
      }
      await toast(`Выбрано: ${examObj?.title}`);
      return;
    }

    // 2. Закрытие сообщения (удаление)
    if (data === 'delete_msg') {
      try {
        await bot.deleteMessage(chatId, message.message_id);
      } catch (e) {}
      await toast();
      return;
    }

    // 3. Навигация по поиску
    cleanupSelections();

    const parts = data.split(':');
    const action = parts[0]; // altshow, altmore, alt, back
    const key = parts[1];
    const param = parts[2] ? parseInt(parts[2], 10) : 0;

    const selection = selections.get(key);

    if (!['altshow', 'altmore', 'alt', 'back'].includes(action)) return;

    if (!selection) {
      await toast('⏳ Список устарел. Повторите поиск.');
      return;
    }

    // Показать список (или листать страницы)
    if (action === 'altshow' || action === 'altmore' || action === 'back') {
      const offset = param;
      // Если это "back", мы стараемся отправить новое меню или отредактировать текущее сообщение
      await showAlternativeMatches(
        bot,
        chatId,
        selection,
        offset,
        message.message_id,
      );
      await toast();
      return;
    }

    // Выбор конкретного варианта из списка
    if (action === 'alt') {
      const index = param;
      const match = selection.variants[index];

      if (match) {
        // Рассчитываем оффсет страницы, чтобы кнопка "Назад" вернула нас на ту же страницу списка
        const currentOffset =
          Math.floor(index / ALTERNATIVE_PAGE_SIZE) * ALTERNATIVE_PAGE_SIZE;

        // Показываем ответ. Если возможно, редактируем текущее сообщение (список), превращая его в ответ.
        await respondWithMatch(bot, chatId, match, selection.examTitle, {
          returnToKey: key,
          returnOffset: currentOffset,
          editMessageId: message.message_id,
        });
        await toast();
      } else {
        await toast('Ошибка выбора.');
      }
    }
  });

  return bot;
}

// --- Вспомогательные функции UI ---

async function showAlternativeMatches(
  bot,
  chatId,
  selection,
  requestedOffset,
  messageIdToEdit,
) {
  const total = selection.variants.length;
  const offset = Math.max(0, Math.min(requestedOffset, total - 1));
  const matches = selection.variants.slice(
    offset,
    offset + ALTERNATIVE_PAGE_SIZE,
  );

  if (!matches.length) return false;

  const text = sanitizeHtmlMessage(
    formatAlternativeMatches(matches, offset, total),
  );
  const replyMarkup = {
    inline_keyboard: buildAlternativeKeyboard(
      matches,
      selection.key,
      offset,
      total,
    ),
  };

  try {
    if (messageIdToEdit) {
      // Пытаемся отредактировать
      await bot.editMessageText(text, {
        chat_id: chatId,
        message_id: messageIdToEdit,
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
      selection.listMessageId = messageIdToEdit;
    } else {
      // Отправляем новое, если редактирование невозможно (или это первый показ)
      const res = await bot.sendMessage(chatId, text, {
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
      selection.listMessageId = res.message_id;
    }
    return true;
  } catch (e) {
    // Если редактирование не прошло (например, сообщение слишком старое), шлем новое
    if (messageIdToEdit) {
      return showAlternativeMatches(
        bot,
        chatId,
        selection,
        requestedOffset,
        null,
      );
    }
    return false;
  }
}

function buildAlternativeKeyboard(matches, key, offset, total) {
  // Кнопки с цифрами (сетка 3 в ряд)
  const variantButtons = matches.map((_, index) => {
    const realIndex = offset + index;
    return {
      text: `${realIndex + 1}`,
      callback_data: `alt:${key}:${realIndex}`,
    };
  });

  const rows = [];
  for (let i = 0; i < variantButtons.length; i += 3) {
    rows.push(variantButtons.slice(i, i + 3));
  }

  // Навигация
  const navButtons = [];
  if (offset > 0) {
    const prevOffset = Math.max(0, offset - ALTERNATIVE_PAGE_SIZE);
    navButtons.push({
      text: '⬅️ Назад',
      callback_data: `altmore:${key}:${prevOffset}`,
    });
  }

  // Инфо о страницах (неактивная кнопка)
  const currentPage = Math.floor(offset / ALTERNATIVE_PAGE_SIZE) + 1;
  const totalPages = Math.ceil(total / ALTERNATIVE_PAGE_SIZE);
  if (totalPages > 1) {
    navButtons.push({
      text: `${currentPage}/${totalPages}`,
      callback_data: 'noop',
    });
  }

  const nextOffset = offset + matches.length;
  if (nextOffset < total) {
    navButtons.push({
      text: 'Вперед ➡️',
      callback_data: `altmore:${key}:${nextOffset}`,
    });
  }

  if (navButtons.length) rows.push(navButtons);

  // Кнопка закрытия
  rows.push([{ text: '🗑 Закрыть', callback_data: 'delete_msg' }]);

  return rows;
}

async function respondWithMatch(bot, chatId, match, examTitle, opts = {}) {
  const { replyMarkup, returnToKey, returnOffset, editMessageId } = opts;
  const finalText = formatAnswer(match);

  // Собираем клавиатуру
  let keyboard = [];
  if (replyMarkup && replyMarkup.inline_keyboard) {
    keyboard = [...replyMarkup.inline_keyboard];
  }

  // Если мы "провалились" в ответ из списка, добавляем кнопку "Назад"
  if (returnToKey) {
    keyboard.push([
      {
        text: '🔙 Назад к списку',
        callback_data: `back:${returnToKey}:${returnOffset || 0}`,
      },
    ]);
  }

  // Добавляем кнопку удаления, если её нет
  const hasDelete = keyboard.some((row) =>
    row.some((b) => b.callback_data === 'delete_msg'),
  );
  if (!hasDelete && !replyMarkup) {
    keyboard.push([{ text: '🗑 Закрыть', callback_data: 'delete_msg' }]);
  }

  const finalMarkup = { inline_keyboard: keyboard };

  // Логика отправки (если есть фото, то нельзя редактировать текст -> фото)
  if (match.question.hasImage) {
    if (editMessageId) {
      try {
        await bot.deleteMessage(chatId, editMessageId);
      } catch (e) {}
    }
    await bot.sendMessage(chatId, sanitizeHtmlMessage(finalText), {
      parse_mode: 'HTML',
      reply_markup: finalMarkup,
    });
    await sendQuestionImage(bot, chatId, match.question);
    return;
  }

  // Если фото нет, пробуем редактировать старое сообщение (для плавности интерфейса)
  if (editMessageId) {
    try {
      await bot.editMessageText(sanitizeHtmlMessage(finalText), {
        chat_id: chatId,
        message_id: editMessageId,
        parse_mode: 'HTML',
        reply_markup: finalMarkup,
      });
      return;
    } catch (e) {
      /* ignore edit errors */
    }
  }

  // Иначе просто шлем новое
  await bot.sendMessage(chatId, sanitizeHtmlMessage(finalText), {
    parse_mode: 'HTML',
    reply_markup: finalMarkup,
  });
}

async function sendQuestionImage(bot, chatId, question) {
  const imagePath = question?.imagePath;
  if (!imagePath) return;

  const resolvedPath = path.isAbsolute(imagePath)
    ? imagePath
    : path.resolve(PROJECT_ROOT, imagePath);

  const cacheKey = resolvedPath;
  const cached = IMAGE_CACHE.get(cacheKey);
  const caption = `🖼 Иллюстрация к вопросу ID: ${question.uid}`;

  if (cached === false) return;

  if (typeof cached === 'string' && cached) {
    try {
      await bot.sendPhoto(chatId, cached, { caption });
    } catch (e) {
      IMAGE_CACHE.delete(cacheKey);
    }
    return;
  }

  try {
    await fs.access(resolvedPath);
    const response = await bot.sendPhoto(chatId, resolvedPath, { caption });
    const photoVariants = Array.isArray(response.photo) ? response.photo : [];
    // Берем самое большое фото для кэша
    const bestVariant = photoVariants[photoVariants.length - 1];
    if (bestVariant?.file_id) IMAGE_CACHE.set(cacheKey, bestVariant.file_id);
  } catch (error) {
    IMAGE_CACHE.set(cacheKey, false); // Помечаем как битый файл
    console.warn(`Failed to send image: ${resolvedPath}`);
  }
}

function createSelection({
  query,
  variants,
  chatId,
  userId,
  examId,
  examTitle,
}) {
  const queryHash = crypto
    .createHash('sha1')
    .update(query)
    .digest('hex')
    .slice(0, 8);
  const key = `${queryHash}${crypto.randomBytes(2).toString('hex')}`;
  return {
    key,
    queryHash,
    variants,
    createdAt: Date.now(),
    listMessageId: null,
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

