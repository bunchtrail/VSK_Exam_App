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
    lines.push('<b>Правильный ответ:</b>');
    question.answers.forEach((answer) => {
      lines.push(`• ${escapeHtml(answer)}`);
    });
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

function formatAlternativeMatches(matches) {
  const lines = [];
  lines.push('<b>Другие совпадения:</b>');

  matches.forEach((match, index) => {
    const prompt = match.question.prompt.length > 90
      ? `${match.question.prompt.slice(0, 87)}…`
      : match.question.prompt;

    const hasImageTag = match.question.hasImage ? ' [есть изображение]' : '';

    lines.push(
      `${index + 1}. ${escapeHtml(prompt + hasImageTag)} <i>(${escapeHtml(match.question.topic)})</i>`
    );
  });

  lines.push('');
  lines.push('Нажмите номер на клавиатуре под сообщением или отправьте цифру.');
  lines.push('');
  lines.push('Отправьте уточнение, чтобы сузить ответ.');

  return lines.join('\n');
}

module.exports = {
  formatAnswer,
  formatAlternativeMatches,
};
