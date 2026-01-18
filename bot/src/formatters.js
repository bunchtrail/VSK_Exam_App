const { escapeHtml } = require('./textUtils');

function formatAnswer(result) {
  const { question } = result;
  const lines = [];

  // 1. Тема (курсивом сверху)
  if (question.topic && question.topic !== 'Без темы') {
    lines.push(`📚 <i>${escapeHtml(question.topic)}</i>`);
  }

  // 2. Вопрос (жирным с иконкой)
  lines.push(`❓ <b>${escapeHtml(question.prompt)}</b>`);

  // 3. Варианты ответов (если есть)
  if (Array.isArray(question.options) && question.options.length) {
    lines.push('');
    lines.push('<b>Варианты:</b>');
    question.options.forEach((opt, idx) => {
      // Используем code для выравнивания номеров
      lines.push(`<code>${idx + 1}.</code> ${escapeHtml(opt.text)}`);
    });
  }

  // 4. Ответ (с галочкой)
  lines.push('');
  if (question.answers.length) {
    if (question.answers.length === 1) {
      lines.push('✅ <b>Правильный ответ:</b>');
      lines.push(`${escapeHtml(question.answers[0])}`);
    } else {
      lines.push('✅ <b>Правильные ответы:</b>');
      question.answers.forEach((answer, idx) => {
        lines.push(`• ${escapeHtml(answer)}`);
      });
    }
  } else if (question.answerSummary) {
    lines.push('✅ <b>Ответ:</b>');
    lines.push(escapeHtml(question.answerSummary));
  } else {
    lines.push('🤷‍♂️ <i>Ответ не найден в данных.</i>');
  }

  // 5. Комментарий
  if (question.explanation) {
    lines.push('');
    lines.push('💡 <b>Комментарий:</b>');
    lines.push(`<i>${escapeHtml(question.explanation)}</i>`);
  }

  // 6. ID (техническая информация)
  lines.push('');
  lines.push(`<code>ID: ${escapeHtml(question.uid || '—')}</code>`);

  return lines.join('\n');
}

function formatAlternativeMatches(matches, offset, total) {
  const lines = [];
  lines.push(`🔎 <b>Найдено совпадений: ${total}</b>`);
  lines.push('👇 <i>Нажмите на кнопку с номером:</i>');
  lines.push('');

  matches.forEach((match, index) => {
    const rawPrompt = match.question.prompt;
    // Обрезаем длинные вопросы для компактности списка
    const prompt =
      rawPrompt.length > 75 ? `${rawPrompt.slice(0, 72).trim()}...` : rawPrompt;

    const hasImageTag = match.question.hasImage ? ' 🖼' : '';
    const number = offset + index + 1;

    // Жирный номер связывает строку с кнопкой
    lines.push(`<b>${number}.</b> ${escapeHtml(prompt)}${hasImageTag}`);
  });

  return lines.join('\n');
}

module.exports = {
  formatAnswer,
  formatAlternativeMatches,
};
