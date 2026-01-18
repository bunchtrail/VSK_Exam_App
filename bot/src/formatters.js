const { escapeHtml } = require('./textUtils');

function formatAnswer(result) {
  const { question } = result;
  const lines = [];

  lines.push(`<b>Тема:</b> ${escapeHtml(question.topic)}`);
  lines.push(`<b>Вопрос:</b> ${escapeHtml(question.prompt)}`);

  if (Array.isArray(question.options) && question.options.length) {
    const optionLines = question.options
      .map((opt, idx) => `${idx + 1}. ${escapeHtml(opt.text)}`)
      .join('\n');
    lines.push('');
    lines.push('<b>Варианты:</b>');
    lines.push(optionLines);
  }

  if (question.answers.length) {
    lines.push('');
    if (question.answers.length === 1) {
      lines.push('<b>Правильный ответ:</b>');
      lines.push(`• ${escapeHtml(question.answers[0])}`);
    } else {
      lines.push('<b>Правильные ответы:</b>');
      question.answers.forEach((answer, idx) => {
        lines.push(`${idx + 1}) ${escapeHtml(answer)}`);
        if (idx < question.answers.length - 1) lines.push('');
      });
    }
  } else if (question.answerSummary) {
    lines.push('');
    lines.push('<b>Ответ:</b>');
    lines.push(escapeHtml(question.answerSummary));
  } else {
    lines.push('');
    lines.push('<i>Ответ не найден в данных.</i>');
  }

  if (question.explanation) {
    lines.push('');
    lines.push('<b>Комментарий:</b>');
    lines.push(escapeHtml(question.explanation));
  }

  lines.push('');
  lines.push(`<i>ID:</i> ${escapeHtml(question.uid || '—')}`);

  return lines.join('\n');
}

function formatAlternativeMatches(matches, offset, total) {
  const lines = [];
  lines.push('<b>Другие совпадения:</b>');

  matches.forEach((match, index) => {
    const prompt = match.question.prompt.length > 90
      ? `${match.question.prompt.slice(0, 87)}…`
      : match.question.prompt;

    const hasImageTag = match.question.hasImage ? ' [есть изображение]' : '';
    const number = offset + index + 1;
    lines.push(
      `${number}. ${escapeHtml(prompt + hasImageTag)} <i>(${escapeHtml(match.question.topic)})</i>`
    );
  });

  lines.push('');
  lines.push('Нажмите номер на клавиатуре под сообщением или отправьте цифру.');

  if (matches.length && (total > matches.length || offset > 0)) {
    const from = offset + 1;
    const to = offset + matches.length;
    const base = `Показаны ${from}–${to} из ${total}.`;
    if (to < total) {
      const extra = offset > 0 ? ' Используйте «◀ Назад», чтобы вернуться.' : '';
      lines.push(`${base} Нажмите «Ещё ▶», чтобы увидеть дополнительные варианты.${extra}`);
    } else if (from > 1) {
      lines.push(`${base} Используйте «◀ Назад», чтобы вернуться.`);
    }
  }

  lines.push('');
  lines.push('Отправьте уточнение, чтобы сузить ответ.');

  return lines.join('\n');
}

module.exports = {
  formatAnswer,
  formatAlternativeMatches,
};
