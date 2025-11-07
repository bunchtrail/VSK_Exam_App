// Глобальные переменные и данные
let questionsData = [];
let currentSection = '';
let currentMode = '';
let currentQuestionIndex = 0;
let currentQuestions = [];

// Система отслеживания прогресса (в памяти)
const userProgress = {
    studiedQuestions: new Set(),
    correctAnswers: new Set(),
    wrongAnswers: new Set(),
    difficultQuestions: new Set(),
    sectionProgress: {},
    wrongAttempts: new Map() // Количество ошибок для каждого вопроса
};

// Хранилище прогресса в localStorage
const LOCAL_STORAGE_PROGRESS_KEY = 'app-progress-v1';
const LOCAL_STORAGE_SETTINGS_KEY = 'app-settings-v1';
const LOCAL_STORAGE_SCOPE_KEY = 'app-question-scope';

const QUESTION_SCOPE_DEFAULT = 'all';
const QUESTION_SCOPE_TASKS_FORMULAS = 'tasks-formulas';

const QUESTION_SCOPE_LABELS = {
    [QUESTION_SCOPE_TASKS_FORMULAS]: 'Задачи и формулы'
};

const TASK_SCOPE_TOPIC_MATCHERS = [
    'задач',
    'оценка производительности',
    'надёжность и живучесть',
    'надежность и живучесть',
    'оценка производительности впвс'
];

const TASK_SCOPE_KEYWORDS = [
    'задач',
    'формул',
    'рассчит',
    'расчет',
    'расчёт',
    'вычисл',
    'найд',
    'определ',
    'коэффициент',
    'значение',
    'скорост',
    'пропускн',
    'время',
    'пусть',
    'готовност',
    'производит'
];

const TASK_SCOPE_SYMBOLS = ['=', '+', '-', '×', '∙', '*', '/', '%', ':'];

const SCOPES_IGNORE_SECTION = new Set([QUESTION_SCOPE_TASKS_FORMULAS]);

function serializeProgress(progress) {
    return JSON.stringify({
        studiedQuestions: [...progress.studiedQuestions],
        correctAnswers: [...progress.correctAnswers],
        wrongAnswers: [...progress.wrongAnswers],
        difficultQuestions: [...progress.difficultQuestions],
        wrongAttempts: [...progress.wrongAttempts.entries()],
        sectionProgress: progress.sectionProgress || {}
    });
}

function deserializeProgress(serialized) {
    try {
        const parsed = JSON.parse(serialized);
        userProgress.studiedQuestions = new Set(parsed.studiedQuestions || []);
        userProgress.correctAnswers = new Set(parsed.correctAnswers || []);
        userProgress.wrongAnswers = new Set(parsed.wrongAnswers || []);
        userProgress.difficultQuestions = new Set(parsed.difficultQuestions || []);
        userProgress.wrongAttempts = new Map(parsed.wrongAttempts || []);
        userProgress.sectionProgress = parsed.sectionProgress || {};
    } catch (_) {
        // noop
    }
}

function saveProgress() {
    safeWriteLocalStorage(LOCAL_STORAGE_PROGRESS_KEY, serializeProgress(userProgress));
    updateTasksFormulasStats();
}

function loadProgress() {
   const raw = safeReadLocalStorage(LOCAL_STORAGE_PROGRESS_KEY);
   if (raw) {
       deserializeProgress(raw);
   }
}

function saveAppSettings() {
    safeWriteLocalStorage(LOCAL_STORAGE_SETTINGS_KEY, JSON.stringify(appSettings));
}

function loadAppSettings() {
    Object.assign(appSettings, defaultAppSettings);
    const raw = safeReadLocalStorage(LOCAL_STORAGE_SETTINGS_KEY);
    if (!raw) {
        return;
    }

    try {
        const parsed = JSON.parse(raw);
        if (parsed && typeof parsed === 'object') {
            Object.keys(defaultAppSettings).forEach((key) => {
                if (Object.prototype.hasOwnProperty.call(parsed, key)) {
                    appSettings[key] = Boolean(parsed[key]);
                }
            });
        }
    } catch (error) {
        console.warn('Не удалось загрузить настройки. Используются значения по умолчанию.', error);
    }
}

function initializeQuestionScopePreference() {
    const savedScope = safeReadLocalStorage(LOCAL_STORAGE_SCOPE_KEY);
    if (savedScope === QUESTION_SCOPE_TASKS_FORMULAS) {
        shouldRestoreTasksScopeOnLoad = true;
    } else {
        shouldRestoreTasksScopeOnLoad = false;
        if (savedScope && savedScope !== QUESTION_SCOPE_DEFAULT) {
            safeRemoveLocalStorage(LOCAL_STORAGE_SCOPE_KEY);
        }
    }
}

function setQuestionScope(scope, { persist = true } = {}) {
    const normalizedScope = scope || QUESTION_SCOPE_DEFAULT;
    if (normalizedScope === currentQuestionScope) {
        if (persist) {
            persistQuestionScope(normalizedScope);
        }
        return;
    }

    currentQuestionScope = normalizedScope;

    if (persist) {
        persistQuestionScope(normalizedScope);
    }

    updateScopeBadgeForActiveScreen();
    updateTasksFormulasStats();
}

function persistQuestionScope(scope) {
    if (scope === QUESTION_SCOPE_DEFAULT) {
        safeRemoveLocalStorage(LOCAL_STORAGE_SCOPE_KEY);
    } else {
        safeWriteLocalStorage(LOCAL_STORAGE_SCOPE_KEY, scope);
    }
}

// Настройка поведения подсчета прогресса
const IS_PRACTICE_CORRECT_ANSWER_MARKS_AS_STUDIED = true;
// Настройка перемешивания вариантов
const SEED_SHUFFLE_ENABLED = false; // Включить детерминированное перемешивание вариантов на время сессии
const SESSION_STORAGE_SALT_KEY = 'app-session-salt'; // Ключ sessionStorage для соли сессии
const SESSION_SALT_NUM_BYTES = 8; // Длина соли сессии в байтах

// Временные переменные для текущей сессии
let currentSessionCorrect = 0;
let currentSessionWrong = 0;
let selectedAnswer = null;
let selectedAnswersMulti = new Set();

// Константа атрибута для хранения исходного индекса варианта
const DATA_ATTR_OPTION_ORIGINAL_INDEX = 'data-original-index';
// Текущее перемешанное представление вариантов для отображаемого вопроса
let currentShuffledOptions = [];
let shortcutHelpVisible = false;

// Анти‑повтор перестановок
const ANTI_REPEAT_MAX_ATTEMPTS = 5; // Максимум попыток избежать точного повтора предыдущей перестановки для вопроса
const lastPermutationByUid = new Map(); // uid вопроса -> последняя перестановка (массив исходных индексов)

// Источники данных
const DATA_SOURCE_LOCAL_PATH = '../data/vvk-2018.json';
const DATA_SOURCE_REMOTE_URL = null;
const SHORTCUT_HELP_PANEL_ID = 'shortcut-help-panel';
const SHORTCUT_HELP_TOGGLE_ID = 'shortcut-help-toggle';
const SHORTCUT_HELP_CLOSE_ID = 'shortcut-help-close';

// Идентификаторы элементов интерфейса
const ELEMENT_ID_SECTION_SELECT_SIDEBAR = 'section-select-sidebar';
const ELEMENT_ID_THEME_TOGGLE = 'theme-toggle';
const ELEMENT_ID_PRACTICE_SEQUENTIAL_TOGGLE = 'practice-sequential-toggle';
const ELEMENT_ID_STUDY_SHOW_OPTIONS_TOGGLE = 'study-show-options-toggle';
const ELEMENT_ID_RESET_PROGRESS = 'reset-progress';
const ELEMENT_ID_SIDEBAR_TOGGLE = 'sidebar-toggle';
const ELEMENT_ID_STUDY_ANSWER_SUMMARY = 'study-answer-summary';

// Ключ локального хранилища для состояния сайдбара
const LOCAL_STORAGE_SIDEBAR_COLLAPSED_KEY = 'app-sidebar-collapsed';

// Тема: ключи и значения
const HTML_DATA_ATTRIBUTE_COLOR_SCHEME = 'data-color-scheme';
const LOCAL_STORAGE_THEME_KEY = 'app-theme';
const THEME_LIGHT = 'light';
const THEME_DARK = 'dark';

// Пользовательские настройки приложения
const defaultAppSettings = {
    practiceSequentialOrder: false,
    studyShowAllOptions: true
};

const appSettings = {
    ...defaultAppSettings
};

let currentQuestionScope = QUESTION_SCOPE_DEFAULT;
let lastUsedQuestionScope = QUESTION_SCOPE_DEFAULT;
let shouldRestoreTasksScopeOnLoad = false;

// Fallback данные для демонстрации
const fallbackData = {
    sections: [
        {
            topic: "Системы обработки знаний (средняя сложность)",
            questions: [
                {
                    id: 1,
                    question: "Какие экспертные системы (ЭС) наиболее эффективны для решения задачи прогнозирования?",
                    options: ["продукционные ЭС", "фреймовые ЭС", "семантические ЭС", "нейросетевые ЭС"],
                    correct_answer: 4,
                    explanation: "Нейросетевые ЭС наиболее подходят для задач прогнозирования благодаря их способности к обучению на исторических данных и выявлению сложных нелинейных зависимостей."
                },
                {
                    id: 2,
                    question: "Укажите экспертные системы (ЭС) с наиболее высокой производительностью?",
                    options: ["используют суперЭВМ (например, CRAY)", "используют мейнфреймы (например, IBM System 390)", "используют рабочие станции (например, SUN)", "используют миниЭВМ (например, VAX)"],
                    correct_answer: 1,
                    explanation: "СуперЭВМ обеспечивают максимальную производительность для экспертных систем благодаря высокой вычислительной мощности и параллельной обработке данных."
                },
                {
                    id: 3,
                    question: "Укажите основную функцию машины логического вывода (механизма вывода) экспертной системы?",
                    options: ["решает проблему конфликтов исходных данных", "определяет порядок применения правил и сопоставление с фактами", "осуществляет поиск фактов в БЗ", "управляет вводом исходных данных в БЗ"],
                    correct_answer: 2,
                    explanation: "Машина логического вывода определяет порядок применения правил и их сопоставление с фактами из базы знаний - это её основная функция в экспертной системе."
                },
                {
                    id: 4,
                    question: "Что такое база знаний в экспертной системе?",
                    options: ["набор данных о предметной области", "совокупность правил и фактов", "алгоритм решения задач", "пользовательский интерфейс"],
                    correct_answer: 2,
                    explanation: "База знаний представляет собой совокупность правил (продукций) и фактов, описывающих знания экспертов в конкретной предметной области."
                },
                {
                    id: 5,
                    question: "Какая стратегия поиска используется в экспертных системах прямого вывода?",
                    options: ["от цели к фактам", "от фактов к цели", "смешанная стратегия", "случайный поиск"],
                    correct_answer: 2,
                    explanation: "В системах прямого вывода используется стратегия 'от фактов к цели' - начиная с известных фактов, система применяет правила для достижения цели."
                }
            ]
        },
        {
            topic: "Искусственные нейронные сети",
            questions: [
                {
                    id: 6,
                    question: "Что такое персептрон?",
                    options: ["тип нейронной сети", "алгоритм обучения", "функция активации", "метод оптимизации"],
                    correct_answer: 1,
                    explanation: "Персептрон - это простейший тип искусственной нейронной сети, состоящий из одного или нескольких слоев нейронов."
                },
                {
                    id: 7,
                    question: "Какая функция активации чаще всего используется в современных нейронных сетях?",
                    options: ["сигмоида", "тангенс", "ReLU", "линейная"],
                    correct_answer: 3,
                    explanation: "ReLU (Rectified Linear Unit) является наиболее популярной функцией активации в современных нейронных сетях из-за простоты вычисления и отсутствия проблемы затухающего градиента."
                }
            ]
        }
    ]
};

const EMBEDDED_DATA = typeof window !== 'undefined' ? window.__VVK_VVK2018 || null : null;

// Инициализация приложения
function resolveImagePath(relativePath) {
    if (!relativePath) return null;
    const trimmed = relativePath.trim();
    if (/^https?:\/\//i.test(trimmed)) {
        return trimmed;
    }
    if (trimmed.startsWith('../')) {
        return trimmed;
    }
    let cleaned = trimmed;
    if (cleaned.startsWith('./') || cleaned.startsWith('.\\')) {
        cleaned = cleaned.slice(2);
    }
    if (cleaned.startsWith('/') || cleaned.startsWith('\\')) {
        cleaned = cleaned.slice(1);
    }
    if (cleaned.startsWith('images/')) {
        return cleaned;
    }
    return `../${cleaned}`;
}

function determineQuestionMeta(kind) {
    switch (kind) {
        case 'multi_choice':
            return {
                tag: 'Множественный выбор',
                instructions: 'Выберите все правильные варианты ответов'
            };
        case 'weighted_choice':
            return {
                tag: 'Одиночный выбор',
                instructions: 'Выберите наиболее подходящий вариант ответа'
            };
        case 'text':
            return {
                tag: 'Ответ-строка',
                instructions: 'Введите ответ в текстовом поле'
            };
        case 'ordering':
            return {
                tag: 'Расстановка порядка',
                instructions: 'Упорядочите элементы в требуемой последовательности'
            };
        case 'matching':
            return {
                tag: 'Соответствие',
                instructions: 'Соотнесите элементы левого и правого столбцов'
            };
        default:
            return { tag: '', instructions: '' };
    }
}

function transformDataset(data) {
    if (!data || !Array.isArray(data.questions)) {
        return [];
    }
    return data.questions.map(transformQuestion);
}

function transformQuestion(raw) {
    const kind = raw?.interaction?.kind || 'unknown';
    const baseMeta = determineQuestionMeta(kind);

    const question = {
        uid: raw.uid,
        id: String(raw.source_number ?? raw.uid ?? Math.random()),
        topic: raw.topic || 'Без темы',
        section: raw.topic || 'Без темы',
        prompt: (raw.prompt || '').trim(),
        typeRaw: raw.type_raw || '',
        kind,
        type: 'unknown',
        weight: Number(raw.weight || 0),
        image: raw?.assets?.image ? resolveImagePath(raw.assets.image) : null,
        options: [],
        correct_answers: [],
        correct_answer: null,
        weights: {},
        acceptedAnswers: [],
        sequence: [],
        correctOrder: [],
        pairs: [],
        explanation: '',
        tag: baseMeta.tag,
        instructions: baseMeta.instructions,
        practiceSupported: false
    };

    switch (kind) {
        case 'text': {
            question.type = 'text';
            question.acceptedAnswers = Array.isArray(raw.interaction?.accepted_answers)
                ? raw.interaction.accepted_answers.filter(Boolean)
                : [];
            break;
        }
        case 'multi_choice': {
            question.type = 'multi_choice';
            const options = Array.isArray(raw.interaction?.options) ? raw.interaction.options : [];
            question.options = options.map(opt => String(opt?.text ?? '').trim());
            const correct = Array.isArray(raw.solution?.normalized?.correct_options)
                ? raw.solution.normalized.correct_options
                : [];
            question.correct_answers = correct
                .map(value => Number(value))
            .filter(Number.isFinite);
            if (question.correct_answers.length === 1) {
                question.correct_answer = question.correct_answers[0];
            }
            break;
        }
        case 'weighted_choice': {
            question.type = 'single_choice';
            const options = Array.isArray(raw.interaction?.options) ? raw.interaction.options : [];
            question.options = options.map(opt => String(opt?.text ?? '').trim());

            const weightsList = Array.isArray(raw.solution?.normalized?.weights)
                ? raw.solution.normalized.weights
                : [];
            const weights = {};
            let maxScore = -Infinity;

            weightsList.forEach(item => {
                const index = Number(item?.choice_id);
                const score = Number(item?.score);
                if (!Number.isFinite(index)) {
                    return;
                }
                weights[index] = Number.isFinite(score) ? score : 0;
                if (weights[index] > maxScore) {
                    maxScore = weights[index];
                }
            });

            question.weights = weights;

            if (maxScore === -Infinity) {
                maxScore = 0;
            }

            question.correct_answers = Object.entries(weights)
                .filter(([, score]) => score === maxScore)
                .map(([index]) => Number(index))
                .filter(Number.isFinite);

            if (question.correct_answers.length === 1) {
                question.correct_answer = question.correct_answers[0];
            }
            break;
        }
        case 'ordering': {
            question.type = 'ordering';
            question.sequence = Array.isArray(raw.interaction?.sequence)
                ? raw.interaction.sequence.map(item => String(item ?? '').trim())
                : [];
            const order = Array.isArray(raw.solution?.normalized?.order)
                ? raw.solution.normalized.order
                : [];
            question.correctOrder = order
                .map(value => Number(value))
                .filter(Number.isFinite);
            break;
        }
        case 'matching': {
            question.type = 'matching';
            question.pairs = Array.isArray(raw.interaction?.pairs)
                ? raw.interaction.pairs.map(pair => ({
                    left: String(pair?.left ?? '').trim(),
                    right: String(pair?.right ?? '').trim()
                }))
                : [];
            break;
        }
        default: {
            question.type = 'unknown';
            break;
        }
    }

    question.practiceSupported =
        (question.type === 'single_choice' && question.options.length > 0 && question.correct_answers.length > 0) ||
        (question.type === 'multi_choice' && question.options.length > 0 && question.correct_answers.length > 0);

    question.explanation = buildExplanationForQuestion(question);

    return question;
}

const QUESTION_SCOPE_PREDICATES = {
    [QUESTION_SCOPE_TASKS_FORMULAS]: isTaskOrFormulaQuestion
};

function isTaskOrFormulaQuestion(question) {
    if (!question) {
        return false;
    }

    const topic = String(question.topic || question.section || '').toLowerCase();
    if (topic && TASK_SCOPE_TOPIC_MATCHERS.some((token) => topic.includes(token))) {
        return true;
    }

    const promptSource = question.prompt || question.question || '';
    const prompt = String(promptSource).toLowerCase();
    if (!prompt) {
        return false;
    }

    if (prompt.includes('формул')) {
        return true;
    }

    const hasKeyword = TASK_SCOPE_KEYWORDS.some((token) => prompt.includes(token));
    if (!hasKeyword) {
        return false;
    }

    const hasNumbers = /\d/.test(prompt);
    const hasSymbols = TASK_SCOPE_SYMBOLS.some((symbol) => prompt.includes(symbol));

    return hasNumbers || hasSymbols;
}

function applyQuestionScope(questions, scope = currentQuestionScope) {
    const predicate = QUESTION_SCOPE_PREDICATES[scope];
    if (!predicate) {
        return questions;
    }

    return questions.filter((question) => {
        try {
            return predicate(question);
        } catch (error) {
            console.warn('Ошибка фильтрации вопроса по области', scope, error);

            return false;
        }
    });
}

function getQuestionScopeLabel(scope) {
    return QUESTION_SCOPE_LABELS[scope] || '';
}

function scopeIgnoresSection(scope) {
    return Boolean(scope && SCOPES_IGNORE_SECTION.has(scope));
}

function buildExplanationForQuestion(question) {
    switch (question.type) {
        case 'single_choice': {
            const answers = question.correct_answers || [];
            if (!answers.length || !question.options.length) {
                return '';
            }
            const lines = answers.map(index => {
                const text = question.options[index - 1] || '';
                const weight = question.weights?.[index];
                if (question.kind === 'weighted_choice' && Number.isFinite(weight)) {
                    return `• ${text} (балл: ${weight})`;
                }
                return `• ${text}`;
            });
            if (question.kind === 'weighted_choice' && question.options.length) {
                const detail = question.options
                    .map((text, idx) => {
                        const index = idx + 1;
                        const weight = question.weights?.[index];
                        return `${index}. ${text}${Number.isFinite(weight) ? ` — ${weight}` : ''}`;
                    })
                    .join('\n');
                return `Наиболее подходящие варианты:\n${lines.join('\n')}\n\nОценки всех вариантов:\n${detail}`;
            }
            return `Правильный ответ:\n${lines.join('\n')}`;
        }
        case 'multi_choice': {
            const answers = question.correct_answers || [];
            if (!answers.length || !question.options.length) {
                return '';
            }
            const lines = answers.map(index => `• ${question.options[index - 1] || ''}`);
            return `Правильные ответы:\n${lines.join('\n')}`;
        }
        case 'text': {
            const accepted = question.acceptedAnswers || [];
            if (!accepted.length) {
                return 'Ответ вводится вручную.';
            }
            const lines = accepted.map(answer => `• ${answer}`);
            return `Допустимые формулировки ответа:\n${lines.join('\n')}`;
        }
        case 'ordering': {
            const order = question.correctOrder || [];
            const sequence = question.sequence || [];
            if (!order.length || !sequence.length) {
                return '';
            }
            const lines = order.map((position, idx) => {
                const text = sequence[position - 1] || '';
                return `${idx + 1}. ${text}`;
            });
            return `Правильный порядок:\n${lines.join('\n')}`;
        }
        case 'matching': {
            const pairs = question.pairs || [];
            if (!pairs.length) {
                return '';
            }
            const lines = pairs.map(pair => `${pair.left} — ${pair.right}`);
            return `Соответствия:\n${lines.join('\n')}`;
        }
        default:
            return '';
    }
}

function buildSectionsFromQuestions(questions) {
    const map = new Map();
    questions.forEach(question => {
        const topic = question.section || 'Без темы';
        map.set(topic, (map.get(topic) || 0) + 1);
    });
    return Array.from(map.entries())
        .map(([topic, count]) => ({ topic, count }))
        .sort((a, b) => a.topic.localeCompare(b.topic, 'ru'));
}

function legacySectionsToQuestions(sections) {
    if (!Array.isArray(sections)) {
        return [];
    }
    const transformed = [];
    sections.forEach(section => {
        const questions = Array.isArray(section.questions) ? section.questions : [];
        questions.forEach((item, idx) => {
            const uid = `${section.topic}__${String(item.id ?? idx + 1)}`;
            const options = Array.isArray(item.options) ? item.options.map(opt => String(opt)) : [];
            const rawCorrect = Array.isArray(item.correct_answer)
                ? item.correct_answer
                : [item.correct_answer];
            const correct = rawCorrect
                .map(value => Number(value))
                .filter(Number.isFinite);

            const question = {
                uid,
                id: String(item.id ?? idx + 1),
                topic: section.topic,
                section: section.topic,
                prompt: String(item.question || '').trim(),
                typeRaw: String(item.type || 'Выберите ответ'),
                kind: 'weighted_choice',
                type: 'single_choice',
                weight: Number(item.weight || 0),
                image: item.image ? resolveImagePath(item.image) : null,
                options,
                correct_answers: correct,
                correct_answer: correct.length ? correct[0] : null,
                weights: {},
                acceptedAnswers: [],
                sequence: [],
                correctOrder: [],
                pairs: [],
                practiceSupported: options.length > 0 && correct.length > 0
            };

            const meta = determineQuestionMeta('weighted_choice');
            question.tag = meta.tag;
            question.instructions = meta.instructions;
            question.explanation = buildExplanationForQuestion(question);

            transformed.push(question);
        });
    });
    return transformed;
}

function getPracticeSupportedQuestions(questions) {
    return questions.filter(question => question.practiceSupported);
}

function escapeHTML(value) {
    return String(value ?? '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/\"/g, '&quot;')
        .replace(/'/g, '&#39;');
}

function renderMultilineText(element, text) {
    if (!element) return;
    const normalized = (text || '').trim();
    if (!normalized) {
        element.textContent = '';
        return;
    }
    element.innerHTML = escapeHTML(normalized).replace(/\n/g, '<br>');
}

function renderQuestionPrompt(element, question) {
    if (!element) return;
    const prompt = (question?.prompt || '').trim();
    const html = escapeHTML(prompt).replace(/\n/g, '<br>');
    element.innerHTML = html || '';
}

function renderQuestionMeta(element, question) {
    if (!element) return;
    const parts = [];
    if (question?.tag) {
        parts.push(`<span class="question-tag">${escapeHTML(question.tag)}</span>`);
    }
    if (question?.instructions) {
        parts.push(`<span class="question-instructions">${escapeHTML(question.instructions)}</span>`);
    }
    if (question?.image) {
        parts.push(`<div class="question-figure"><img src="${escapeHTML(question.image)}" alt="Иллюстрация к вопросу ${escapeHTML(question.id)}"></div>`);
    }
    element.innerHTML = parts.join('') || '';
}

function areSetsEqual(a, b) {
    if (a.size !== b.size) {
        return false;
    }
    for (const value of a) {
        if (!b.has(value)) {
            return false;
        }
    }
    return true;
}

function setShortcutHelpVisibility(isVisible) {
    shortcutHelpVisible = Boolean(isVisible);
    const panel = document.getElementById(SHORTCUT_HELP_PANEL_ID);
    const toggleButton = document.getElementById(SHORTCUT_HELP_TOGGLE_ID);
    if (!panel) {
        return;
    }

    panel.setAttribute('aria-hidden', String(!shortcutHelpVisible));
    panel.classList.toggle('shortcut-help--visible', shortcutHelpVisible);

    if (toggleButton) {
        toggleButton.setAttribute('aria-expanded', String(shortcutHelpVisible));
    }

    if (shortcutHelpVisible) {
        const closeBtn = document.getElementById(SHORTCUT_HELP_CLOSE_ID);
        if (closeBtn) {
            closeBtn.focus();
        }
    } else if (toggleButton && document.activeElement && document.activeElement.id === SHORTCUT_HELP_CLOSE_ID) {
        toggleButton.focus();
    }
}

function toggleShortcutHelp() {
    setShortcutHelpVisibility(!shortcutHelpVisible);
}

document.addEventListener('DOMContentLoaded', function() {
    console.log('DOM загружен, инициализация приложения...');
    initializeTheme();
    initializeSidebarVisibility();
    loadProgress();
    loadAppSettings();
    initializeQuestionScopePreference();
    loadQuestionsData();
    initializeApp();
    updateMainStats();
});

// Загрузка данных вопросов (локально → удалённо → встроенный fallback)
async function loadQuestionsData() {
    console.log('Загрузка данных вопросов...');

    // 0) Предпочитаем встроенные данные, если они присутствуют (например, при открытии файла напрямую)
    if (EMBEDDED_DATA) {
        console.log('Использование встроенного набора данных vvk-2018');
        questionsData = transformDataset(EMBEDDED_DATA);
        const sections = buildSectionsFromQuestions(questionsData);
        populateSectionSelector(sections);
        migrateProgressIdsToUids();
        updateMainStats();
        afterQuestionsReady();
        return;
    }

    // 1) Пытаемся загрузить локальный файл
    try {
        const localData = await fetchJson(DATA_SOURCE_LOCAL_PATH);
        questionsData = transformDataset(localData);
        const sections = buildSectionsFromQuestions(questionsData);
        populateSectionSelector(sections);
        migrateProgressIdsToUids();
        updateMainStats();
        afterQuestionsReady();
        console.log('Данные загружены из локального файла:', questionsData.length, 'вопросов');

        return;
    } catch (error) {
        console.warn('Не удалось загрузить локальные данные:', error);
    }

    // 2) Пытаемся загрузить удалённый файл (если задан)
    if (DATA_SOURCE_REMOTE_URL) {
        try {
            const remoteData = await fetchJson(DATA_SOURCE_REMOTE_URL);
            questionsData = transformDataset(remoteData);
            const sections = buildSectionsFromQuestions(questionsData);
            populateSectionSelector(sections);
            migrateProgressIdsToUids();
            updateMainStats();
            afterQuestionsReady();
            console.log('Данные загружены из удалённого источника:', questionsData.length, 'вопросов');

            return;
        } catch (error) {
            console.warn('Не удалось загрузить удалённые данные:', error);
        }
    }

    // 3) Встроенный fallback
    console.log('Использование встроенных fallback данных');
    questionsData = legacySectionsToQuestions(fallbackData.sections || []);
    const sections = buildSectionsFromQuestions(questionsData);
    populateSectionSelector(sections);
    migrateProgressIdsToUids();
    updateMainStats();
    afterQuestionsReady();
    console.log('Fallback данные загружены:', questionsData.length, 'вопросов');
}

function afterQuestionsReady() {
    updateTasksFormulasStats();

    if (shouldRestoreTasksScopeOnLoad) {
        shouldRestoreTasksScopeOnLoad = false;
        console.log('Восстановление режима задач и формул из предыдущей сессии');
        startMode(QUESTION_SCOPE_TASKS_FORMULAS);
    }
}

// Безопасный fetch JSON с проверкой статуса
async function fetchJson(resource) {
    const response = await fetch(resource);
    if (!response.ok) {
        throw new Error(`HTTP ${response.status} при загрузке ${resource}`);
    }

    const json = await response.json();

    return json;
}

// Заполнение селектора разделов
function populateSectionSelector(sections) {
    const selector = document.getElementById(ELEMENT_ID_SECTION_SELECT_SIDEBAR);
    const enhanced = document.getElementById('section-select-enhanced');
    if (!selector) {
        console.error('Селектор разделов не найден');
        return;
    }
    
    selector.innerHTML = '<option value="">Все разделы</option>';
    
    sections.forEach(section => {
        const option = document.createElement('option');
        option.value = section.topic;
        option.textContent = section.count ? `${section.topic} (${section.count})` : section.topic;
        selector.appendChild(option);
    });
    
    console.log('Селектор разделов заполнен');

    // Синхронизация с кастомным выпадающим списком
    if (enhanced) {
        buildEnhancedSelectFromNative(selector, enhanced);
    }
}

// Построение кастомного выпадающего списка на основе native select
function buildEnhancedSelectFromNative(nativeSelect, enhancedRoot) {
    const valueEl = enhancedRoot.querySelector('.select-enhanced__value');
    const listEl = enhancedRoot.querySelector('.select-enhanced__list');
    if (!valueEl || !listEl) return;

    // Очистить список
    listEl.innerHTML = '';

    // Установить текущее значение
    const selectedOption = nativeSelect.options[nativeSelect.selectedIndex] || nativeSelect.options[0];
    valueEl.textContent = selectedOption ? selectedOption.textContent : '';

    // Построить элементы списка
    Array.from(nativeSelect.options).forEach((opt, index) => {
        const item = document.createElement('div');
        item.className = 'select-enhanced__option';
        item.setAttribute('role', 'option');
        item.setAttribute('data-value', opt.value);
        item.setAttribute('aria-selected', String(index === nativeSelect.selectedIndex));
        item.textContent = opt.textContent;

        item.addEventListener('click', () => {
            // Обновить native select
            nativeSelect.value = opt.value;
            nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));

            // Обновить отображение
            valueEl.textContent = opt.textContent;
            listEl.querySelectorAll('.select-enhanced__option').forEach(el => el.setAttribute('aria-selected', 'false'));
            item.setAttribute('aria-selected', 'true');

            // Закрыть список
            enhancedRoot.setAttribute('aria-expanded', 'false');
        });

        listEl.appendChild(item);
    });

    // Тоггл открытия/закрытия
    const toggleOpen = () => {
        const isOpen = enhancedRoot.getAttribute('aria-expanded') === 'true';
        enhancedRoot.setAttribute('aria-expanded', String(!isOpen));
    };

    enhancedRoot.addEventListener('click', (e) => {
        // Клик по корню — открыть/закрыть (кроме кликов по опциям, они уже обработаны)
        if ((e.target).classList && !(e.target).classList.contains('select-enhanced__option')) {
            toggleOpen();
        }
    });

    enhancedRoot.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            toggleOpen();
        } else if (e.key === 'Escape') {
            enhancedRoot.setAttribute('aria-expanded', 'false');
        }
    });

    // Закрытие по клику вне
    document.addEventListener('click', (e) => {
        if (!enhancedRoot.contains(e.target)) {
            enhancedRoot.setAttribute('aria-expanded', 'false');
        }
    });

    // При изменении native select извне — обновляем value и выделение
    nativeSelect.addEventListener('change', () => {
        const current = nativeSelect.options[nativeSelect.selectedIndex];
        if (current) {
            valueEl.textContent = current.textContent;
            listEl.querySelectorAll('.select-enhanced__option').forEach(el => {
                el.setAttribute('aria-selected', String(el.getAttribute('data-value') === current.value));
            });
        }
    });
}

function initializeSettingsControls() {
    const practiceSequentialToggle = document.getElementById(ELEMENT_ID_PRACTICE_SEQUENTIAL_TOGGLE);
    if (practiceSequentialToggle) {
        practiceSequentialToggle.checked = Boolean(appSettings.practiceSequentialOrder);
        practiceSequentialToggle.addEventListener('change', (event) => {
            appSettings.practiceSequentialOrder = Boolean(event.target.checked);
            saveAppSettings();
        });
    }

    const studyShowOptionsToggle = document.getElementById(ELEMENT_ID_STUDY_SHOW_OPTIONS_TOGGLE);
    if (studyShowOptionsToggle) {
        studyShowOptionsToggle.checked = Boolean(appSettings.studyShowAllOptions);
        studyShowOptionsToggle.addEventListener('change', (event) => {
            appSettings.studyShowAllOptions = Boolean(event.target.checked);
            saveAppSettings();
            if (currentMode === 'study') {
                displayStudyQuestion();
            }
        });
    }
}

// Инициализация обработчиков событий
function initializeApp() {
    console.log('Инициализация обработчиков событий...');
    initializeSettingsControls();
    
    // Обработчики для режимов
    document.querySelectorAll('.mode-card').forEach(card => {
        card.addEventListener('click', (e) => {
            e.preventDefault();
            const mode = e.currentTarget.dataset.mode;
            console.log('Выбран режим:', mode);
            startMode(mode);
        });
    });

    // Кнопки "Назад"
    const backButtons = [
        'back-from-study',
        'back-from-practice', 
        'back-from-errors',
        'back-from-review',
        'back-from-no-errors',
        'back-from-no-reviewed',
        'back-from-exam'
    ];
    
    backButtons.forEach(buttonId => {
        const button = document.getElementById(buttonId);
        if (button) {
            button.addEventListener('click', (e) => {
                e.preventDefault();
                console.log('Возврат к предыдущему экрану');
                navigateToHomeScreen();
            });
        }
    });

    const tasksBackBtn = document.getElementById('back-from-tasks');
    if (tasksBackBtn) {
        tasksBackBtn.addEventListener('click', (e) => {
            e.preventDefault();
            console.log('Выход из режима задач и формул');
            exitTasksFormulasHub();
        });
    }

    document.querySelectorAll('[data-task-mode]').forEach((button) => {
        button.addEventListener('click', (e) => {
            e.preventDefault();
            const targetMode = button.getAttribute('data-task-mode');
            if (!targetMode) {
                return;
            }
            startMode(targetMode, { scopeOverride: QUESTION_SCOPE_TASKS_FORMULAS });
        });
    });

    // Контролы режима УЧЕБА
    const studyNext = document.getElementById('study-next');
    if (studyNext) {
        studyNext.addEventListener('click', (e) => {
            e.preventDefault();
            nextStudyQuestion();
        });
    }
    
    const studyPrev = document.getElementById('study-prev');
    if (studyPrev) {
        studyPrev.addEventListener('click', (e) => {
            e.preventDefault();
            previousStudyQuestion();
        });
    }
    
    const markDifficult = document.getElementById('mark-difficult');
    if (markDifficult) {
        markDifficult.addEventListener('click', (e) => {
            e.preventDefault();
            markAsDifficult();
        });
    }

    // Контролы режима ТРЕНИРОВКА
    const practiceSubmit = document.getElementById('practice-submit');
    if (practiceSubmit) {
        practiceSubmit.addEventListener('click', (e) => {
            e.preventDefault();
            submitPracticeAnswer();
        });
    }
    
    const practiceNext = document.getElementById('practice-next');
    if (practiceNext) {
        practiceNext.addEventListener('click', (e) => {
            e.preventDefault();
            nextPracticeQuestion();
        });
    }

    // Контролы режима ИСПРАВЛЕНИЕ ОШИБОК
    const errorsSubmit = document.getElementById('errors-submit');
    if (errorsSubmit) {
        errorsSubmit.addEventListener('click', (e) => {
            e.preventDefault();
            submitErrorAnswer();
        });
    }
    
    const errorsNext = document.getElementById('errors-next');
    if (errorsNext) {
        errorsNext.addEventListener('click', (e) => {
            e.preventDefault();
            nextErrorQuestion();
        });
    }

    // Контролы режима ПОВТОРЕНИЕ
    const reviewKnow = document.getElementById('review-know');
    if (reviewKnow) {
        reviewKnow.addEventListener('click', (e) => {
            e.preventDefault();
            nextReviewQuestion(true);
        });
    }
    
    const reviewDontKnow = document.getElementById('review-dont-know');
    if (reviewDontKnow) {
        reviewDontKnow.addEventListener('click', (e) => {
            e.preventDefault();
            nextReviewQuestion(false);
        });
    }

    // Контролы режима ЭКЗАМЕН
    const examSubmit = document.getElementById('exam-submit');
    if (examSubmit) {
        examSubmit.addEventListener('click', (e) => {
            e.preventDefault();
            submitExamAnswer();
        });
    }
    const examNext = document.getElementById('exam-next');
    if (examNext) {
        examNext.addEventListener('click', (e) => {
            e.preventDefault();
            nextExamQuestion();
        });
    }

    // Сброс прогресса
    const resetBtn = document.getElementById(ELEMENT_ID_RESET_PROGRESS);
    if (resetBtn) {
        resetBtn.addEventListener('click', (e) => {
            e.preventDefault();
            resetProgress();
        });
    }

    // Переключатель сайдбара
    const sidebarToggleButton = document.getElementById(ELEMENT_ID_SIDEBAR_TOGGLE);
    if (sidebarToggleButton) {
        sidebarToggleButton.addEventListener('click', () => {
            const layoutRoot = document.querySelector('.app-layout');
            if (!layoutRoot) {
                return;
            }

            const isCollapsed = layoutRoot.classList.toggle('app-layout--sidebar-collapsed');
            safeWriteLocalStorage(LOCAL_STORAGE_SIDEBAR_COLLAPSED_KEY, String(isCollapsed));

            updateSidebarToggleButtonState(sidebarToggleButton, isCollapsed);

            // Обновляем aria-expanded для лучшей доступности
            sidebarToggleButton.setAttribute('aria-expanded', String(!isCollapsed));
        });
    }

    // Селектор разделов (в сайдбаре)
    const sectionSelect = document.getElementById(ELEMENT_ID_SECTION_SELECT_SIDEBAR);
    if (sectionSelect) {
        sectionSelect.addEventListener('change', (e) => {
            currentSection = e.target.value;
            console.log('Выбран раздел:', currentSection);
            updateMainStats();
        });
    }

    // Переключатель темы
    const themeToggle = document.getElementById(ELEMENT_ID_THEME_TOGGLE);
    if (themeToggle) {
        themeToggle.addEventListener('change', () => {
            const selectedTheme = themeToggle.checked ? THEME_DARK : THEME_LIGHT;
            setTheme(selectedTheme);
        });
    }

    const shortcutToggle = document.getElementById(SHORTCUT_HELP_TOGGLE_ID);
    if (shortcutToggle) {
        shortcutToggle.addEventListener('click', (event) => {
            event.preventDefault();
            toggleShortcutHelp();
        });
    }

    const shortcutClose = document.getElementById(SHORTCUT_HELP_CLOSE_ID);
    if (shortcutClose) {
        shortcutClose.addEventListener('click', (event) => {
            event.preventDefault();
            setShortcutHelpVisibility(false);
        });
    }

    const shortcutPanel = document.getElementById(SHORTCUT_HELP_PANEL_ID);
    if (shortcutPanel) {
        shortcutPanel.addEventListener('click', (event) => {
            if (event.target === shortcutPanel) {
                setShortcutHelpVisibility(false);
            }
        });
    }

    console.log('Инициализация завершена');
}

function initializeSidebarVisibility() {
    const collapsedFromStorage = safeReadLocalStorage(LOCAL_STORAGE_SIDEBAR_COLLAPSED_KEY);
    const isCollapsed = collapsedFromStorage === 'true';
    const layoutRoot = document.querySelector('.app-layout');
    const sidebarToggleButton = document.getElementById(ELEMENT_ID_SIDEBAR_TOGGLE);

    if (layoutRoot) {
        if (isCollapsed) {
            layoutRoot.classList.add('app-layout--sidebar-collapsed');
        } else {
            layoutRoot.classList.remove('app-layout--sidebar-collapsed');
        }
    }

    if (sidebarToggleButton) {
        updateSidebarToggleButtonState(sidebarToggleButton, isCollapsed);
        sidebarToggleButton.setAttribute('aria-expanded', String(!isCollapsed));
    }
}

function updateSidebarToggleButtonState(buttonEl, isCollapsed) {
    buttonEl.setAttribute('aria-pressed', String(isCollapsed));
    buttonEl.textContent = isCollapsed ? 'Показать панель' : 'Скрыть панель';
}

// Показ экрана
function showScreen(screenId) {
    console.log('Переход к экрану:', screenId);
    
    document.querySelectorAll('.screen').forEach(screen => {
        screen.classList.remove('active');
    });
    
    const targetScreen = document.getElementById(screenId);
    if (targetScreen) {
        targetScreen.classList.add('active');

        updateScopeBadgeForScreen(screenId);
        // Фокус на заголовок активного экрана
        focusScreenHeading(screenId);
    } else {
        console.error('Экран не найден:', screenId);
    }
}

function updateScopeBadgeForScreen(screenId) {
    const badge = document.querySelector(`#${screenId} .screen-scope-badge`);
    if (!badge) {
        return;
    }

    const isDefaultScope = currentQuestionScope === QUESTION_SCOPE_DEFAULT;
    const scopeLabel = getQuestionScopeLabel(currentQuestionScope);

    if (isDefaultScope || !scopeLabel) {
        badge.classList.add('hidden');
        badge.textContent = '';
        badge.removeAttribute('data-scope');

        return;
    }

    badge.classList.remove('hidden');
    badge.textContent = scopeLabel;
    badge.setAttribute('data-scope', currentQuestionScope);
}

function updateScopeBadgeForActiveScreen() {
    const activeScreen = document.querySelector('.screen.active');
    if (activeScreen) {
        updateScopeBadgeForScreen(activeScreen.id);
    }
}

// Фокусировка заголовка активного экрана для лучшей доступности
function focusScreenHeading(screenId) {
    const heading = document.querySelector(`#${screenId} .screen-header h2`);
    if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus();
    }
}

// Тосты для уведомлений
function showToast(message, { actions = [], timeout = 2500 } = {}) {
    const root = document.getElementById('toast-root');
    if (!root) {
        console.warn('Toast root not found');

        return;
    }

    const toastElement = document.createElement('div');
    toastElement.className = 'toast';
    toastElement.innerHTML = `<div>${message}</div>${actions.length ? `<div class="toast__actions"></div>` : ''}`;
    root.appendChild(toastElement);

    const actionsContainer = toastElement.querySelector('.toast__actions');
    if (actionsContainer && actions.length) {
        actions.forEach(({ label, onClick, className = 'btn btn--outline btn--sm' }) => {
            const button = document.createElement('button');
            button.className = className;
            button.textContent = label;
            button.addEventListener('click', () => {
                try {
                    if (typeof onClick === 'function') {
                        onClick();
                    }
                } finally {
                    if (root.contains(toastElement)) {
                        root.removeChild(toastElement);
                    }
                }
            });
            actionsContainer.appendChild(button);
        });
    }

    if (!actions.length && timeout) {
        setTimeout(() => {
            if (root.contains(toastElement)) {
                root.removeChild(toastElement);
            }
        }, timeout);
    }
}

// Горячие клавиши
const KEYCODES = { ENTER: 'Enter', N: 'n', D: 'd' };
document.addEventListener('keydown', (event) => {
    const activeElement = document.activeElement;
    const tagName = activeElement && activeElement.tagName ? activeElement.tagName.toUpperCase() : '';
    const isTypingContext = ['INPUT', 'TEXTAREA', 'SELECT'].includes(tagName);

    if (event.key === '?' || (event.key === '/' && event.shiftKey)) {
        event.preventDefault();
        toggleShortcutHelp();
        return;
    }

    if (event.key === 'Escape') {
        if (shortcutHelpVisible) {
            event.preventDefault();
            setShortcutHelpVisibility(false);
            return;
        }

        if (!document.getElementById('main-menu')?.classList.contains('active')) {
            event.preventDefault();
            navigateToHomeScreen();
            return;
        }
    }

    if (shortcutHelpVisible) {
        return;
    }

    if (isTypingContext) {
        return;
    }

    if (currentMode === 'study' && (event.key === 'ArrowRight' || event.key === 'ArrowLeft')) {
        const studyScreen = document.getElementById('study-screen');
        if (studyScreen && studyScreen.classList.contains('active')) {
            event.preventDefault();
            if (event.key === 'ArrowRight') {
                nextStudyQuestion();
            } else {
                previousStudyQuestion();
            }
            return;
        }
    }

    const pressedDigit = Number(event.key);
    if (Number.isInteger(pressedDigit) && pressedDigit > 0 && pressedDigit <= 9) {
        const list = document.querySelector('.screen.active .options-container');
        const item = list ? list.querySelectorAll('.option-item')[pressedDigit - 1] : null;
        if (item) {
            event.preventDefault();
            item.click();
            return;
        }
    }

    if (event.key === KEYCODES.ENTER) {
        event.preventDefault();
        const submitButton = document.querySelector(
            '.screen.active #practice-submit:not(.hidden), ' +
            '.screen.active #errors-submit:not(.hidden), ' +
            '.screen.active #exam-submit:not(.hidden)'
        );
        if (submitButton) {
            submitButton.click();
        } else {
            const nextButton = document.querySelector(
                '.screen.active #study-next:not(.hidden), ' +
                '.screen.active #practice-next:not(.hidden), ' +
                '.screen.active #errors-next:not(.hidden), ' +
                '.screen.active #review-know:not(.hidden), ' +
                '.screen.active #exam-next:not(.hidden)'
            );
            if (nextButton) {
                nextButton.click();
            }
        }
        return;
    }

    const lowerKey = event.key.toLowerCase();

    if (lowerKey === KEYCODES.N) {
        const next = document.querySelector(
            '.screen.active #study-next, ' +
            '.screen.active #practice-next, ' +
            '.screen.active #errors-next, ' +
            '.screen.active #review-know, ' +
            '.screen.active #exam-next'
        );
        if (next) {
            event.preventDefault();
            next.click();
        }
        return;
    }

    if (lowerKey === KEYCODES.D) {
        const markDifficult = document.querySelector('.screen.active #mark-difficult');
        if (markDifficult) {
            event.preventDefault();
            markDifficult.click();
        }
        return;
    }

    if (lowerKey === 'm') {
        event.preventDefault();
        handleMainMenuShortcut();
        return;
    }

    if (lowerKey === 't') {
        event.preventDefault();
        startMode(QUESTION_SCOPE_TASKS_FORMULAS);
        return;
    }

    if (lowerKey === 's') {
        event.preventDefault();
        startMode('study');
        return;
    }

    if (lowerKey === 'p') {
        event.preventDefault();
        startMode('practice');
        return;
    }

    if (lowerKey === 'e') {
        event.preventDefault();
        startMode('exam');
        return;
    }

    if (lowerKey === 'r') {
        event.preventDefault();
        startMode('review');
        return;
    }

    if (lowerKey === 'o') {
        event.preventDefault();
        startMode('errors');
        return;
    }
});

// Запуск режима
function startMode(mode, { scopeOverride = null } = {}) {
    console.log('Запуск режима:', mode, scopeOverride ? `(scope: ${scopeOverride})` : '');
    currentMode = mode;

    if (mode === QUESTION_SCOPE_TASKS_FORMULAS) {
        startTasksFormulasHub();
        return;
    }

    const sectionSelectEl = document.getElementById(ELEMENT_ID_SECTION_SELECT_SIDEBAR);
    currentSection = sectionSelectEl ? (sectionSelectEl.value || '') : '';

    const effectiveScope = scopeOverride || currentQuestionScope || QUESTION_SCOPE_DEFAULT;
    if (scopeOverride && scopeOverride !== currentQuestionScope) {
        setQuestionScope(scopeOverride);
    }
    lastUsedQuestionScope = effectiveScope;

    const ignoreSection = scopeIgnoresSection(effectiveScope);

    let filteredQuestions = ignoreSection
        ? [...questionsData]
        : (currentSection
            ? questionsData.filter(q => q.section === currentSection)
            : questionsData);

    filteredQuestions = applyQuestionScope(filteredQuestions, effectiveScope);

    console.log('Отфильтровано вопросов:', filteredQuestions.length, 'для области', effectiveScope);
    
    switch(mode) {
        case 'study':
            startStudyMode(filteredQuestions);
            break;
        case 'practice':
            startPracticeMode(filteredQuestions);
            break;
        case 'errors':
            startErrorsMode();
            break;
        case 'review':
            startReviewMode();
            break;
        case 'exam':
            startExamMode(filteredQuestions);
            break;
        default:
            console.error('Неизвестный режим:', mode);
    }
}

function startTasksFormulasHub() {
    const hasData = Boolean(questionsData.length);
    const tasksCount = getTasksFormulasQuestions().length;
    setQuestionScope(QUESTION_SCOPE_TASKS_FORMULAS);
    if (!hasData) {
        showToast('Данные ещё загружаются, попробуйте позже.');
    } else if (!tasksCount) {
        showToast('В источнике нет задач и формул. Проверьте обновления данных.');
    }
    showScreen('tasks-formulas-screen');
    const scopeLabelEl = document.getElementById('tasks-scope-label');
    if (scopeLabelEl) {
        scopeLabelEl.textContent = getQuestionScopeLabel(QUESTION_SCOPE_TASKS_FORMULAS) || 'Специальный фильтр';
    }
    updateTasksFormulasStats();
}

function exitTasksFormulasHub() {
    setQuestionScope(QUESTION_SCOPE_DEFAULT);
    showScreen('main-menu');
}

function navigateToHomeScreen() {
    if (currentQuestionScope === QUESTION_SCOPE_TASKS_FORMULAS) {
        showScreen('tasks-formulas-screen');
        updateTasksFormulasStats();

        return;
    }

    showScreen('main-menu');
}

function handleMainMenuShortcut() {
    if (currentQuestionScope === QUESTION_SCOPE_TASKS_FORMULAS) {
        const tasksScreen = document.getElementById('tasks-formulas-screen');
        if (tasksScreen && tasksScreen.classList.contains('active')) {
            exitTasksFormulasHub();
        } else {
            showScreen('tasks-formulas-screen');
            updateTasksFormulasStats();
        }

        return;
    }

    showScreen('main-menu');
}

function getEmptyQuestionPoolMessage({ requireVariants = false } = {}) {
    const sectionMessage = 'Нет доступных вопросов в выбранном разделе.';
    const genericMessage = 'Нет доступных вопросов для этого режима.';

    if (lastUsedQuestionScope === QUESTION_SCOPE_TASKS_FORMULAS) {
        return requireVariants
            ? 'В подборке задач и формул нет вопросов с вариантами ответов. Попробуйте режим «Учёба» или отключите фильтр.'
            : 'Нет задач и формул, подходящих под текущий фильтр.';
    }

    if (requireVariants) {
        return currentSection
            ? 'В выбранном разделе нет вопросов с вариантами ответов. Попробуйте другой раздел или режим.'
            : 'Нет вопросов с вариантами ответов для этого режима.';
    }

    return currentSection ? sectionMessage : genericMessage;
}

// РЕЖИМ УЧЕБА
function startStudyMode(questions) {
    console.log('Старт режима УЧЕБА с', questions.length, 'вопросами');
    currentQuestions = [...questions];
    currentQuestionIndex = 0;
    
    if (currentQuestions.length === 0) {
        showToast(getEmptyQuestionPoolMessage());
        return;
    }
    
    showScreen('study-screen');
    displayStudyQuestion();
}

function displayStudyQuestion() {
    if (currentQuestionIndex >= currentQuestions.length) {
        console.error('Индекс вопроса превышает количество вопросов');
        return;
    }
    
    const question = currentQuestions[currentQuestionIndex];
    console.log('Отображение вопроса для изучения:', question.id);
    
    // Обновить счетчики
    const currentEl = document.getElementById('study-current');
    const totalEl = document.getElementById('study-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;
    
    // Показать вопрос
    renderQuestionPrompt(document.getElementById('study-question'), question);
    renderQuestionMeta(document.getElementById('study-question-meta'), question);
    renderStudyAnswerSummary(document.getElementById(ELEMENT_ID_STUDY_ANSWER_SUMMARY), question);
    updateStudyNavigationControls();
    
    // Показать объяснение
    renderMultilineText(document.getElementById('study-explanation'), question.explanation);
    
    // Отображение вариантов ответов (перемешанных)
    const container = document.getElementById('study-options');
    if (container) {
        container.innerHTML = '';
        currentShuffledOptions = [];

        if (question.type === 'single_choice' || question.type === 'multi_choice') {
            const correctSet = new Set(question.correct_answers || []);
            currentShuffledOptions = buildShuffledOptionsForQuestion(question);
            const showAllOptions = Boolean(appSettings.studyShowAllOptions);
            let optionsToRender = showAllOptions
                ? currentShuffledOptions
                : currentShuffledOptions.filter(({ originalIndex }) => correctSet.has(originalIndex));

            if (!showAllOptions && optionsToRender.length === 0) {
                optionsToRender = currentShuffledOptions;
            }

            optionsToRender.forEach(({ optionText, originalIndex, score }) => {
                const isCorrect = correctSet.has(originalIndex);
                const optionDiv = document.createElement('div');
                optionDiv.className = `option-item ${isCorrect ? 'study-correct' : ''}`;
                optionDiv.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

                const extraScore = question.kind === 'weighted_choice' && Number.isFinite(score)
                    ? `<span class="option-score">(${score})</span>`
                    : '';

                optionDiv.innerHTML = `
                    <span class="option-text">${optionText}${extraScore}</span>
                `;

                container.appendChild(optionDiv);
            });
        } else if (question.type === 'text') {
            const info = document.createElement('div');
            info.className = 'study-text-answer';
            renderMultilineText(info, question.explanation || 'Ответ вводится вручную.');
            container.appendChild(info);
        } else if (question.type === 'ordering') {
            const list = document.createElement('ol');
            list.className = 'ordering-list ordering-list--study';
            const order = question.correctOrder.length ? question.correctOrder : question.sequence.map((_, idx) => idx + 1);
            order.forEach((position, idx) => {
                const item = document.createElement('li');
                const text = question.sequence[position - 1] || question.sequence[idx] || '';
                item.textContent = text;
                list.appendChild(item);
            });
            container.appendChild(list);
        } else if (question.type === 'matching') {
            const grid = document.createElement('div');
            grid.className = 'matching-grid';
            question.pairs.forEach(pair => {
                const row = document.createElement('div');
                row.className = 'matching-row';

                const left = document.createElement('div');
                left.className = 'matching-cell matching-cell--left';
                left.textContent = pair.left;

                const right = document.createElement('div');
                right.className = 'matching-cell matching-cell--right';
                right.textContent = pair.right;

                row.append(left, right);
                grid.appendChild(row);
            });
            container.appendChild(grid);
        }
    }
    
    // Обновить кнопку "Сложный вопрос"
    const difficultBtn = document.getElementById('mark-difficult');
    if (difficultBtn) {
        if (userProgress.difficultQuestions.has(question.uid)) {
            difficultBtn.textContent = '⭐ Убрать из сложных';
            difficultBtn.classList.add('btn--primary');
            difficultBtn.classList.remove('btn--secondary');
        } else {
            difficultBtn.textContent = '⭐ Сложный вопрос';
            difficultBtn.classList.add('btn--secondary');
            difficultBtn.classList.remove('btn--primary');
        }
    }
    
    scrollQuestionTop();
}

function updateStudyNavigationControls() {
    const prevButton = document.getElementById('study-prev');
    const nextButton = document.getElementById('study-next');

    if (prevButton) {
        prevButton.disabled = currentQuestionIndex === 0;
    }

    if (nextButton) {
        const isLastQuestion = currentQuestionIndex >= currentQuestions.length - 1;
        nextButton.textContent = isLastQuestion ? 'Завершить →' : 'Понял →';
    }
}

function renderStudyAnswerSummary(element, question) {
    if (!element) {
        return;
    }

    let values = [];

    if (question.type === 'single_choice' || question.type === 'multi_choice') {
        const options = Array.isArray(question.options) ? question.options : [];
        values = (question.correct_answers || [])
            .map((rawIndex) => {
                const normalizedIndex = Number(rawIndex);
                if (!Number.isFinite(normalizedIndex)) {
                    return null;
                }
                const optionIdx = normalizedIndex - 1;
                return options[optionIdx] || null;
            })
            .filter(Boolean);
    } else if (question.type === 'text') {
        values = Array.isArray(question.acceptedAnswers)
            ? question.acceptedAnswers.filter(Boolean)
            : [];
    } else {
        values = [];
    }

    const normalizedValues = Array.from(
        new Set(values.map((value) => String(value).trim()).filter(Boolean))
    );

    if (normalizedValues.length === 0) {
        element.textContent = '';
        element.classList.add('hidden');
        return;
    }

    element.classList.remove('hidden');
    element.innerHTML = '';

    const label = document.createElement('span');
    label.className = 'answer-summary__label';
    label.textContent = 'Правильный ответ:';
    element.appendChild(label);

    const value = document.createElement('span');
    value.className = 'answer-summary__value';
    value.textContent = ` ${normalizedValues.join(', ')}`;
    element.appendChild(value);
}

function nextStudyQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    userProgress.studiedQuestions.add(question.uid);
    console.log('Вопрос изучен:', question.id);
    saveProgress();
    
    currentQuestionIndex++;
    
    if (currentQuestionIndex >= currentQuestions.length) {
        showToast('Режим изучения завершен!');
        updateMainStats();
        saveProgress();
        navigateToHomeScreen();
        return;
    }
    
    displayStudyQuestion();
}

function previousStudyQuestion() {
    if (currentQuestionIndex === 0) {
        showToast('Это первый вопрос');
        return;
    }

    currentQuestionIndex = Math.max(0, currentQuestionIndex - 1);
    displayStudyQuestion();
}

function markAsDifficult() {
    const question = currentQuestions[currentQuestionIndex];
    
    if (userProgress.difficultQuestions.has(question.uid)) {
        userProgress.difficultQuestions.delete(question.uid);
        console.log('Вопрос убран из сложных:', question.id);
    } else {
        userProgress.difficultQuestions.add(question.uid);
        console.log('Вопрос отмечен как сложный:', question.id);
    }
    saveProgress();
    
    displayStudyQuestion();
}

// РЕЖИМ ТРЕНИРОВКА
function startPracticeMode(questions) {
    const supported = getPracticeSupportedQuestions(questions);
    console.log('Старт режима ТРЕНИРОВКА с', supported.length, 'поддерживаемыми вопросами');
    const sequentialMode = Boolean(appSettings.practiceSequentialOrder);
    currentQuestions = sequentialMode ? [...supported] : shuffleArray([...supported]);
    if (sequentialMode) {
        console.log('Режим последовательных вопросов включен для тренировки');
    }
    currentQuestionIndex = 0;
    currentSessionCorrect = 0;
    currentSessionWrong = 0;
    selectedAnswer = null;
    selectedAnswersMulti = new Set();
    
    if (currentQuestions.length === 0) {
        showToast(getEmptyQuestionPoolMessage({ requireVariants: true }));
        return;
    }
    
    showScreen('practice-screen');
    displayPracticeQuestion();
    updatePracticeStats();
}

function displayPracticeQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    selectedAnswer = null;
    selectedAnswersMulti = new Set();
    console.log('Отображение вопроса для тренировки:', question.id);
    
    // Обновить счетчики
    const currentEl = document.getElementById('practice-current');
    const totalEl = document.getElementById('practice-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;
    
    // Показать вопрос
    renderQuestionPrompt(document.getElementById('practice-question'), question);
    renderQuestionMeta(document.getElementById('practice-question-meta'), question);
    
    // Скрыть объяснение и показать кнопку ответа
    const explanationContainer = document.getElementById('practice-explanation-container');
    const submitBtn = document.getElementById('practice-submit');
    const nextBtn = document.getElementById('practice-next');
    
    if (explanationContainer) explanationContainer.classList.add('hidden');
    if (submitBtn) submitBtn.classList.remove('hidden');
    if (nextBtn) nextBtn.classList.add('hidden');
    
    // Отображение вариантов ответов (перемешанных)
    const container = document.getElementById('practice-options');
    if (container) {
        container.innerHTML = '';

        currentShuffledOptions = buildShuffledOptionsForQuestion(question);

        if (question.type === 'single_choice') {
            currentShuffledOptions.forEach(({ optionText, originalIndex }) => {
                const optionDiv = document.createElement('div');
                optionDiv.className = 'option-item';
                optionDiv.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

                optionDiv.innerHTML = `
                    <input type="radio" name="practice-answer" value="${originalIndex}" class="option-radio">
                    <span class="option-text">${optionText}</span>
                `;

                optionDiv.addEventListener('click', () => {
                    const radio = optionDiv.querySelector('input[type="radio"]');
                    if (radio) {
                        radio.checked = true;
                    }
                    selectedAnswer = originalIndex;

                    container.querySelectorAll('.option-item').forEach(item => {
                        item.classList.remove('selected');
                    });
                    optionDiv.classList.add('selected');

                    console.log('Выбран ответ:', selectedAnswer);
                });

                container.appendChild(optionDiv);
            });
        } else if (question.type === 'multi_choice') {
            currentShuffledOptions.forEach(({ optionText, originalIndex }) => {
                const optionDiv = document.createElement('div');
                optionDiv.className = 'option-item option-item--checkbox';
                optionDiv.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

                optionDiv.innerHTML = `
                    <input type="checkbox" name="practice-answer" value="${originalIndex}" class="option-checkbox">
                    <span class="option-text">${optionText}</span>
                `;

                const checkbox = optionDiv.querySelector('input[type="checkbox"]');
                const toggleSelection = (checked) => {
                    if (checked) {
                        selectedAnswersMulti.add(originalIndex);
                        optionDiv.classList.add('selected');
                    } else {
                        selectedAnswersMulti.delete(originalIndex);
                        optionDiv.classList.remove('selected');
                    }
                };

                if (checkbox) {
                    checkbox.addEventListener('change', () => {
                        toggleSelection(checkbox.checked);
                    });
                }

                optionDiv.addEventListener('click', (event) => {
                    if (event.target instanceof HTMLInputElement) {
                        return;
                    }
                    if (checkbox) {
                        if (checkbox.disabled) {
                            return;
                        }
                        checkbox.checked = !checkbox.checked;
                        toggleSelection(checkbox.checked);
                    }
                });

                container.appendChild(optionDiv);
            });
        } else {
            const info = document.createElement('div');
            info.className = 'practice-unsupported';
            info.textContent = 'Этот тип вопроса пока доступен только в режиме изучения.';
            container.appendChild(info);
        }
    }
    
    updatePracticeProgress();

    scrollQuestionTop();
}

function submitPracticeAnswer() {
    const question = currentQuestions[currentQuestionIndex];
    const correctSet = new Set(question.correct_answers || []);
    let isCorrect = false;
    let answered = false;

    if (question.type === 'single_choice') {
        if (selectedAnswer === null) {
            showToast('Пожалуйста, выберите ответ');
            return;
        }
        answered = true;
        isCorrect = correctSet.has(Number(selectedAnswer));
    } else if (question.type === 'multi_choice') {
        if (!selectedAnswersMulti.size) {
            showToast('Выберите хотя бы один вариант');
            return;
        }
        answered = true;
        isCorrect = areSetsEqual(
            new Set(Array.from(selectedAnswersMulti, value => Number(value))),
            new Set(Array.from(correctSet, value => Number(value)))
        );
    } else {
        showToast('Этот тип вопроса пока не поддерживается в тренировке');
        return;
    }

    if (!answered) {
        showToast('Пожалуйста, выберите ответ');
        return;
    }
    
    console.log('Ответ отправлен:', { selectedAnswer, selectedAnswersMulti: Array.from(selectedAnswersMulti) }, 'Корректно:', isCorrect);
    
    // Обновить статистику
    if (isCorrect) {
        currentSessionCorrect++;
        userProgress.correctAnswers.add(question.uid);
        userProgress.wrongAnswers.delete(question.uid);

        if (IS_PRACTICE_CORRECT_ANSWER_MARKS_AS_STUDIED) {
            userProgress.studiedQuestions.add(question.uid);
        }
    } else {
        currentSessionWrong++;
        userProgress.wrongAnswers.add(question.uid);
        
        // Увеличить счетчик ошибок
        const attempts = userProgress.wrongAttempts.get(question.uid) || 0;
        userProgress.wrongAttempts.set(question.uid, attempts + 1);
    }
    
    saveProgress();
    
    // Показать результаты
    const container = document.getElementById('practice-options');
    if (container) {
        container.querySelectorAll('.option-item').forEach((item) => {
            const control = item.querySelector('input');
            if (control) control.disabled = true;
            const itemOriginalIndex = Number(item.getAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX));

            if (correctSet.has(itemOriginalIndex)) {
                item.classList.add('correct');
            }

            if (question.type === 'single_choice') {
                if (itemOriginalIndex === Number(selectedAnswer) && !isCorrect) {
                    item.classList.add('incorrect');
                }
            } else if (question.type === 'multi_choice') {
                if (selectedAnswersMulti.has(itemOriginalIndex) && !correctSet.has(itemOriginalIndex)) {
                    item.classList.add('incorrect');
                }
            }
        });
    }
    
    // Показать объяснение и кнопку "Далее"
    const explanationEl = document.getElementById('practice-explanation');
    const explanationContainer = document.getElementById('practice-explanation-container');
    const submitBtn = document.getElementById('practice-submit');
    const nextBtn = document.getElementById('practice-next');
    
    renderMultilineText(explanationEl, question.explanation);
    if (explanationContainer) explanationContainer.classList.remove('hidden');
    if (submitBtn) submitBtn.classList.add('hidden');
    if (nextBtn) nextBtn.classList.remove('hidden');
    
    updatePracticeStats();
}

function nextPracticeQuestion() {
    currentQuestionIndex++;
    
    if (currentQuestionIndex >= currentQuestions.length) {
        const accuracy = currentSessionCorrect + currentSessionWrong > 0 ? 
            Math.round((currentSessionCorrect / (currentSessionCorrect + currentSessionWrong)) * 100) : 0;
        showToast(`Тренировка завершена. Точность: ${accuracy}%`);
        updateMainStats();
        saveProgress();
        navigateToHomeScreen();
        return;
    }
    
    displayPracticeQuestion();
}

function updatePracticeStats() {
    const correctEl = document.getElementById('practice-correct');
    const wrongEl = document.getElementById('practice-wrong');
    
    if (correctEl) correctEl.textContent = currentSessionCorrect;
    if (wrongEl) wrongEl.textContent = currentSessionWrong;
}

function updatePracticeProgress() {
    const progress = ((currentQuestionIndex) / currentQuestions.length) * 100;
    const progressEl = document.getElementById('practice-progress');
    if (progressEl) progressEl.style.width = progress + '%';
}

// ───────────────────────────────
// РЕЖИМ ЭКЗАМЕН
// ───────────────────────────────
function startExamMode(questions) {
    const supported = getPracticeSupportedQuestions(questions);
    console.log('Старт режима ЭКЗАМЕН с', supported.length, 'поддерживаемыми вопросами');

    currentQuestions = shuffleArray([...supported]);
    currentQuestionIndex = 0;
    currentSessionCorrect = 0;
    currentSessionWrong = 0;
    selectedAnswer = null;
    selectedAnswersMulti = new Set();

    if (currentQuestions.length === 0) {
        showToast(getEmptyQuestionPoolMessage({ requireVariants: true }));
        return;
    }

    showScreen('exam-screen');
    displayExamQuestion();
    updateExamProgress();
}

function displayExamQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    selectedAnswer = null;
    selectedAnswersMulti = new Set();

    // Счётчики
    const currentEl = document.getElementById('exam-current');
    const totalEl = document.getElementById('exam-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;

    // Текст вопроса
    renderQuestionPrompt(document.getElementById('exam-question'), question);
    renderQuestionMeta(document.getElementById('exam-question-meta'), question);

    // Кнопки
    const submitBtn = document.getElementById('exam-submit');
    const nextBtn = document.getElementById('exam-next');
    if (submitBtn) submitBtn.classList.remove('hidden');
    if (nextBtn) nextBtn.classList.add('hidden');

    // Опции (перемешанные), без подсказок правильности
    const container = document.getElementById('exam-options');
    if (container) {
        container.innerHTML = '';

        currentShuffledOptions = buildShuffledOptionsForQuestion(question);

        if (question.type === 'single_choice') {
            currentShuffledOptions.forEach(({ optionText, originalIndex }) => {
                const optionDiv = document.createElement('div');
                optionDiv.className = 'option-item';
                optionDiv.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

                optionDiv.innerHTML = `
                    <input type="radio" name="exam-answer" value="${originalIndex}" class="option-radio">
                    <span class="option-text">${optionText}</span>
                `;

                optionDiv.addEventListener('click', () => {
                    const radio = optionDiv.querySelector('input[type="radio"]');
                    if (radio) {
                        radio.checked = true;
                    }
                    selectedAnswer = originalIndex;

                    container.querySelectorAll('.option-item').forEach(item => item.classList.remove('selected'));
                    optionDiv.classList.add('selected');
                });

                container.appendChild(optionDiv);
            });
        } else if (question.type === 'multi_choice') {
            currentShuffledOptions.forEach(({ optionText, originalIndex }) => {
                const optionDiv = document.createElement('div');
                optionDiv.className = 'option-item option-item--checkbox';
                optionDiv.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

                optionDiv.innerHTML = `
                    <input type="checkbox" name="exam-answer" value="${originalIndex}" class="option-checkbox">
                    <span class="option-text">${optionText}</span>
                `;

                const checkbox = optionDiv.querySelector('input[type="checkbox"]');
                const toggleSelection = (checked) => {
                    if (checked) {
                        selectedAnswersMulti.add(originalIndex);
                        optionDiv.classList.add('selected');
                    } else {
                        selectedAnswersMulti.delete(originalIndex);
                        optionDiv.classList.remove('selected');
                    }
                };

                if (checkbox) {
                    checkbox.addEventListener('change', () => {
                        toggleSelection(checkbox.checked);
                    });
                }

                optionDiv.addEventListener('click', (event) => {
                    if (event.target instanceof HTMLInputElement) {
                        return;
                    }
                    if (checkbox) {
                        if (checkbox.disabled) {
                            return;
                        }
                        checkbox.checked = !checkbox.checked;
                        toggleSelection(checkbox.checked);
                    }
                });

                container.appendChild(optionDiv);
            });
        } else {
            const info = document.createElement('div');
            info.className = 'practice-unsupported';
            info.textContent = 'Этот тип вопроса пока доступен только в режиме изучения.';
            container.appendChild(info);
        }
    }

    scrollQuestionTop();
}

function submitExamAnswer() {
    const question = currentQuestions[currentQuestionIndex];
    const correctSet = new Set(question.correct_answers || []);
    let isCorrect = false;

    if (question.type === 'single_choice') {
        if (selectedAnswer === null) {
            showToast('Пожалуйста, выберите ответ');
            return;
        }
        isCorrect = correctSet.has(Number(selectedAnswer));
    } else if (question.type === 'multi_choice') {
        if (!selectedAnswersMulti.size) {
            showToast('Выберите хотя бы один вариант');
            return;
        }
        isCorrect = areSetsEqual(
            new Set(Array.from(selectedAnswersMulti, value => Number(value))),
            new Set(Array.from(correctSet, value => Number(value)))
        );
    } else {
        showToast('Этот тип вопроса пока не поддерживается в экзамене');
        return;
    }

    // Обновляем прогресс пользователя, но НЕ подсвечиваем правильность сейчас
    if (isCorrect) {
        currentSessionCorrect++;
        userProgress.correctAnswers.add(question.uid);
        userProgress.wrongAnswers.delete(question.uid);
        if (IS_PRACTICE_CORRECT_ANSWER_MARKS_AS_STUDIED) {
            userProgress.studiedQuestions.add(question.uid);
        }
    } else {
        currentSessionWrong++;
        userProgress.wrongAnswers.add(question.uid);
        const attempts = userProgress.wrongAttempts.get(question.uid) || 0;
        userProgress.wrongAttempts.set(question.uid, attempts + 1);
    }

    saveProgress();

    // Блокируем выбор до перехода далее
    const container = document.getElementById('exam-options');
    if (container) {
        container.querySelectorAll('.option-item').forEach((item) => {
            const input = item.querySelector('input');
            if (input) input.disabled = true;
        });
    }

    // Переключаем кнопки
    const submitBtn = document.getElementById('exam-submit');
    const nextBtn = document.getElementById('exam-next');
    if (submitBtn) submitBtn.classList.add('hidden');
    if (nextBtn) nextBtn.classList.remove('hidden');

    updateExamProgress();
}

function nextExamQuestion() {
    currentQuestionIndex++;

    if (currentQuestionIndex >= currentQuestions.length) {
        const total = currentSessionCorrect + currentSessionWrong;
        const accuracy = total > 0 ? Math.round((currentSessionCorrect / total) * 100) : 0;

        showToast(`Экзамен завершен. Верных: ${currentSessionCorrect}/${total} (${accuracy}%)`, {
            actions: [
                {
                    label: 'Разобрать ошибки',
                    className: 'btn btn--primary btn--sm',
                    onClick: () => startMode('errors')
                }
            ],
            timeout: 0
        });

        updateMainStats();
        saveProgress();
        navigateToHomeScreen();
        return;
    }

    displayExamQuestion();
}

function updateExamProgress() {
    const progress = (currentQuestionIndex / (currentQuestions.length || 1)) * 100;
    const progressEl = document.getElementById('exam-progress');
    if (progressEl) progressEl.style.width = progress + '%';
}
// ───────────────────────────────
// Тема: инициализация и управление
function initializeTheme() {
    const savedTheme = safeReadLocalStorage(LOCAL_STORAGE_THEME_KEY);
    const preferredTheme = savedTheme || detectPreferredTheme();

    setTheme(preferredTheme);

    const themeToggle = document.getElementById(ELEMENT_ID_THEME_TOGGLE);
    if (themeToggle) {
        themeToggle.checked = preferredTheme === THEME_DARK;
    }
}

function detectPreferredTheme() {
    const prefersDark = window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;

    return prefersDark ? THEME_DARK : THEME_LIGHT;
}

function setTheme(theme) {
    const normalizedTheme = theme === THEME_DARK ? THEME_DARK : THEME_LIGHT;
    document.documentElement.setAttribute(HTML_DATA_ATTRIBUTE_COLOR_SCHEME, normalizedTheme);
    safeWriteLocalStorage(LOCAL_STORAGE_THEME_KEY, normalizedTheme);
}

function safeReadLocalStorage(key) {
    try {
        const value = localStorage.getItem(key);

        return value;
    } catch (_) {
        
        return null;
    }
}

function safeWriteLocalStorage(key, value) {
    try {
        localStorage.setItem(key, value);
    } catch (_) {
        // noop
    }
}

function safeRemoveLocalStorage(key) {
    try {
        localStorage.removeItem(key);
    } catch (_) {
        // noop
    }
}

// РЕЖИМ ИСПРАВЛЕНИЕ ОШИБОК
function startErrorsMode() {
    const mismatchedQuestions = questionsData.filter(q => userProgress.wrongAnswers.has(q.uid) && q.practiceSupported);
    const errorQuestions = applyQuestionScope(mismatchedQuestions);
    console.log('Старт режима ИСПРАВЛЕНИЕ ОШИБОК с', errorQuestions.length, 'вопросами при области', currentQuestionScope);
    
    if (errorQuestions.length === 0) {
        showNoErrorsMessage();
        return;
    }
    
    hideNoErrorsMessage();
    currentQuestions = shuffleArray(errorQuestions);
    currentQuestionIndex = 0;
    selectedAnswer = null;
    
    showScreen('errors-screen');
    displayErrorQuestion();
}

function showNoErrorsMessage() {
    const messageEl = document.getElementById('no-errors-message');
    if (messageEl) messageEl.classList.remove('hidden');
    
    const elements = [
        '#errors-screen .screen-header',
        '#errors-screen .errors-info', 
        '#errors-screen .question-container',
        '#errors-screen .errors-controls'
    ];
    
    elements.forEach(selector => {
        const el = document.querySelector(selector);
        if (el) el.style.display = 'none';
    });
    
    showScreen('errors-screen');
}

function hideNoErrorsMessage() {
    const messageEl = document.getElementById('no-errors-message');
    if (messageEl) messageEl.classList.add('hidden');
    
    const elements = [
        { selector: '#errors-screen .screen-header', display: 'flex' },
        { selector: '#errors-screen .errors-info', display: 'block' },
        { selector: '#errors-screen .question-container', display: 'block' },
        { selector: '#errors-screen .errors-controls', display: 'flex' }
    ];
    
    elements.forEach(({ selector, display }) => {
        const el = document.querySelector(selector);
        if (el) el.style.display = display;
    });
}

function displayErrorQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    selectedAnswer = null;
    selectedAnswersMulti = new Set();
    console.log('Отображение вопроса с ошибкой:', question.id);
    
    // Обновить счетчики
    const currentEl = document.getElementById('errors-current');
    const totalEl = document.getElementById('errors-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;
    
    // Показать вопрос
    renderQuestionPrompt(document.getElementById('errors-question'), question);
    renderQuestionMeta(document.getElementById('errors-question-meta'), question);
    
    // Показать количество ошибок
    const attempts = userProgress.wrongAttempts.get(question.uid) || 0;
    const attemptsEl = document.getElementById('error-attempts');
    if (attemptsEl) attemptsEl.textContent = attempts;
    
    // Скрыть объяснение и показать кнопку ответа
    const explanationContainer = document.getElementById('errors-explanation-container');
    const submitBtn = document.getElementById('errors-submit');
    const nextBtn = document.getElementById('errors-next');
    
    if (explanationContainer) explanationContainer.classList.add('hidden');
    if (submitBtn) submitBtn.classList.remove('hidden');
    if (nextBtn) nextBtn.classList.add('hidden');
    
    // Отображение вариантов ответов (перемешанных)
    const container = document.getElementById('errors-options');
    if (container) {
        container.innerHTML = '';

        currentShuffledOptions = buildShuffledOptionsForQuestion(question);

        if (question.type === 'single_choice') {
            currentShuffledOptions.forEach(({ optionText, originalIndex }) => {
                const optionDiv = document.createElement('div');
                optionDiv.className = 'option-item';
                optionDiv.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

                optionDiv.innerHTML = `
                    <input type="radio" name="errors-answer" value="${originalIndex}" class="option-radio">
                    <span class="option-text">${optionText}</span>
                `;

                optionDiv.addEventListener('click', () => {
                    const radio = optionDiv.querySelector('input[type="radio"]');
                    if (radio) {
                        radio.checked = true;
                    }
                    selectedAnswer = originalIndex;

                    container.querySelectorAll('.option-item').forEach(item => item.classList.remove('selected'));
                    optionDiv.classList.add('selected');
                });

                container.appendChild(optionDiv);
            });
        } else if (question.type === 'multi_choice') {
            currentShuffledOptions.forEach(({ optionText, originalIndex }) => {
                const optionDiv = document.createElement('div');
                optionDiv.className = 'option-item option-item--checkbox';
                optionDiv.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

                optionDiv.innerHTML = `
                    <input type="checkbox" name="errors-answer" value="${originalIndex}" class="option-checkbox">
                    <span class="option-text">${optionText}</span>
                `;

                const checkbox = optionDiv.querySelector('input[type="checkbox"]');
                const toggleSelection = (checked) => {
                    if (checked) {
                        selectedAnswersMulti.add(originalIndex);
                        optionDiv.classList.add('selected');
                    } else {
                        selectedAnswersMulti.delete(originalIndex);
                        optionDiv.classList.remove('selected');
                    }
                };

                if (checkbox) {
                    checkbox.addEventListener('change', () => {
                        toggleSelection(checkbox.checked);
                    });
                }

                optionDiv.addEventListener('click', (event) => {
                    if (event.target instanceof HTMLInputElement) {
                        return;
                    }
                    if (checkbox) {
                        if (checkbox.disabled) {
                            return;
                        }
                        checkbox.checked = !checkbox.checked;
                        toggleSelection(checkbox.checked);
                    }
                });

                container.appendChild(optionDiv);
            });
        } else {
            const info = document.createElement('div');
            info.className = 'practice-unsupported';
            info.textContent = 'Этот тип вопроса пока доступен только в режиме изучения.';
            container.appendChild(info);
        }
    }

    scrollQuestionTop();
}

function submitErrorAnswer() {
    const question = currentQuestions[currentQuestionIndex];
    const correctSet = new Set(question.correct_answers || []);
    let isCorrect = false;

    if (question.type === 'single_choice') {
        if (selectedAnswer === null) {
            showToast('Пожалуйста, выберите ответ');
            return;
        }
        isCorrect = correctSet.has(Number(selectedAnswer));
    } else if (question.type === 'multi_choice') {
        if (!selectedAnswersMulti.size) {
            showToast('Выберите хотя бы один вариант');
            return;
        }
        isCorrect = areSetsEqual(
            new Set(Array.from(selectedAnswersMulti, value => Number(value))),
            new Set(Array.from(correctSet, value => Number(value)))
        );
    } else {
        showToast('Этот тип вопроса пока не поддерживается здесь');
        return;
    }
    
    console.log('Ответ на ошибку отправлен:', { selectedAnswer, selectedAnswersMulti: Array.from(selectedAnswersMulti) }, 'Корректно:', isCorrect);
    
    // Если ответ правильный, убрать из ошибок
    if (isCorrect) {
        userProgress.wrongAnswers.delete(question.uid);
        userProgress.correctAnswers.add(question.uid);
    } else {
        // Увеличить счетчик ошибок
        const attempts = userProgress.wrongAttempts.get(question.uid) || 0;
        userProgress.wrongAttempts.set(question.uid, attempts + 1);
    }
    
    saveProgress();
    
    // Показать результаты
    const container = document.getElementById('errors-options');
    if (container) {
        container.querySelectorAll('.option-item').forEach((item) => {
            const input = item.querySelector('input');
            if (input) input.disabled = true;

            const itemOriginalIndex = Number(item.getAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX));

            if (correctSet.has(itemOriginalIndex)) {
                item.classList.add('correct');
            }

            if (question.type === 'single_choice') {
                if (itemOriginalIndex === Number(selectedAnswer) && !isCorrect) {
                    item.classList.add('incorrect');
                }
            } else if (question.type === 'multi_choice') {
                if (selectedAnswersMulti.has(itemOriginalIndex) && !correctSet.has(itemOriginalIndex)) {
                    item.classList.add('incorrect');
                }
            }
        });
    }
    
    // Показать объяснение и кнопку "Далее"
    const explanationEl = document.getElementById('errors-explanation');
    const explanationContainer = document.getElementById('errors-explanation-container');
    const submitBtn = document.getElementById('errors-submit');
    const nextBtn = document.getElementById('errors-next');
    
    renderMultilineText(explanationEl, question.explanation);
    if (explanationContainer) explanationContainer.classList.remove('hidden');
    if (submitBtn) submitBtn.classList.add('hidden');
    if (nextBtn) nextBtn.classList.remove('hidden');
}

function nextErrorQuestion() {
    currentQuestionIndex++;
    
    if (currentQuestionIndex >= currentQuestions.length) {
        showToast('Исправление ошибок завершено!');
        updateMainStats();
        saveProgress();
        navigateToHomeScreen();
        return;
    }
    
    displayErrorQuestion();
}

// РЕЖИМ ПОВТОРЕНИЕ
function startReviewMode() {
    const baseQuestions = questionsData.filter(q => 
        userProgress.studiedQuestions.has(q.uid) || 
        userProgress.correctAnswers.has(q.uid) || 
        userProgress.wrongAnswers.has(q.uid)
    );
    
    const reviewQuestions = applyQuestionScope(baseQuestions);
    
    console.log('Старт режима ПОВТОРЕНИЕ с', reviewQuestions.length, 'вопросами');
    
    if (reviewQuestions.length === 0) {
        showNoReviewedMessage();
        return;
    }
    
    hideNoReviewedMessage();
    currentQuestions = shuffleArray(reviewQuestions);
    currentQuestionIndex = 0;
    
    showScreen('review-screen');
    displayReviewQuestion();
}

function showNoReviewedMessage() {
    const messageEl = document.getElementById('no-reviewed-message');
    if (messageEl) messageEl.classList.remove('hidden');
    
    const elements = [
        '#review-screen .screen-header',
        '#review-screen .question-container',
        '#review-screen .review-controls'
    ];
    
    elements.forEach(selector => {
        const el = document.querySelector(selector);
        if (el) el.style.display = 'none';
    });
    
    showScreen('review-screen');
}

function hideNoReviewedMessage() {
    const messageEl = document.getElementById('no-reviewed-message');
    if (messageEl) messageEl.classList.add('hidden');
    
    const elements = [
        { selector: '#review-screen .screen-header', display: 'flex' },
        { selector: '#review-screen .question-container', display: 'block' },
        { selector: '#review-screen .review-controls', display: 'flex' }
    ];
    
    elements.forEach(({ selector, display }) => {
        const el = document.querySelector(selector);
        if (el) el.style.display = display;
    });
}

function displayReviewQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    console.log('Отображение вопроса для повторения:', question.id);
    
    // Обновить счетчики
    const currentEl = document.getElementById('review-current');
    const totalEl = document.getElementById('review-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;
    
    // Показать вопрос
    renderQuestionPrompt(document.getElementById('review-question'), question);
    renderQuestionMeta(document.getElementById('review-question-meta'), question);
    
    // Показать правильный ответ
    renderMultilineText(document.getElementById('review-explanation'), question.explanation);
    
    // Отображение вариантов ответов (перемешанных, только для показа)
    const container = document.getElementById('review-options');
    if (container) {
        container.innerHTML = '';
        currentShuffledOptions = [];

        if (question.type === 'single_choice' || question.type === 'multi_choice') {
            const correctSet = new Set(question.correct_answers || []);
            currentShuffledOptions = buildShuffledOptionsForQuestion(question);

            currentShuffledOptions.forEach(({ optionText, originalIndex, score }) => {
                const isCorrect = correctSet.has(originalIndex);
                const optionDiv = document.createElement('div');
                optionDiv.className = `option-item ${isCorrect ? 'study-correct' : ''}`;
                optionDiv.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

                const extraScore = question.kind === 'weighted_choice' && Number.isFinite(score)
                    ? `<span class="option-score">(${score})</span>`
                    : '';

                optionDiv.innerHTML = `
                    <span class="option-text">${optionText}${extraScore}</span>
                `;

                container.appendChild(optionDiv);
            });
        } else if (question.type === 'text') {
            const info = document.createElement('div');
            info.className = 'study-text-answer';
            renderMultilineText(info, question.explanation || 'Ответ вводится вручную.');
            container.appendChild(info);
        } else if (question.type === 'ordering') {
            const list = document.createElement('ol');
            list.className = 'ordering-list ordering-list--study';
            const order = question.correctOrder.length ? question.correctOrder : question.sequence.map((_, idx) => idx + 1);
            order.forEach((position, idx) => {
                const item = document.createElement('li');
                const text = question.sequence[position - 1] || question.sequence[idx] || '';
                item.textContent = text;
                list.appendChild(item);
            });
            container.appendChild(list);
        } else if (question.type === 'matching') {
            const grid = document.createElement('div');
            grid.className = 'matching-grid';
            question.pairs.forEach(pair => {
                const row = document.createElement('div');
                row.className = 'matching-row';

                const left = document.createElement('div');
                left.className = 'matching-cell matching-cell--left';
                left.textContent = pair.left;

                const right = document.createElement('div');
                right.className = 'matching-cell matching-cell--right';
                right.textContent = pair.right;

                row.append(left, right);
                grid.appendChild(row);
            });
            container.appendChild(grid);
        }
    }

    scrollQuestionTop();
}

function nextReviewQuestion(remembered) {
    const question = currentQuestions[currentQuestionIndex];
    
    // Если не помнит, добавить в сложные вопросы
    if (!remembered) {
        userProgress.difficultQuestions.add(question.uid);
        console.log('Вопрос добавлен в сложные:', question.id);
    } else {
        console.log('Вопрос помнит:', question.id);
    }
    saveProgress();
    
    currentQuestionIndex++;
    
    if (currentQuestionIndex >= currentQuestions.length) {
        showToast('Повторение завершено!');
        navigateToHomeScreen();
        return;
    }
    
    displayReviewQuestion();
}

function getTasksFormulasQuestions() {
    if (!questionsData.length) {
        return [];
    }

    return applyQuestionScope(questionsData, QUESTION_SCOPE_TASKS_FORMULAS);
}

function updateTasksFormulasStats() {
    const targetsPresent = Boolean(
        document.getElementById('tasks-total') ||
        document.getElementById('tasks-mode-count') ||
        document.getElementById('tasks-progress')
    );

    if (!targetsPresent) {
        return;
    }

    const tasksQuestions = getTasksFormulasQuestions();
    const total = tasksQuestions.length;

    const learnedSet = new Set();
    tasksQuestions.forEach((question) => {
        const isLearned = userProgress.studiedQuestions.has(question.uid) || userProgress.correctAnswers.has(question.uid);
        if (isLearned) {
            learnedSet.add(question.uid);
        }
    });

    const studiedCount = learnedSet.size;
    const correctCount = tasksQuestions.filter((q) => userProgress.correctAnswers.has(q.uid)).length;
    const progressPercent = total > 0 ? Math.round((studiedCount / total) * 100) : 0;

    const updates = [
        { id: 'tasks-total', value: total },
        { id: 'tasks-studied', value: studiedCount },
        { id: 'tasks-correct', value: correctCount }
    ];

    updates.forEach(({ id, value }) => {
        const element = document.getElementById(id);
        if (element) {
            element.textContent = value;
        }
    });

    const progressEl = document.getElementById('tasks-progress');
    const progressTextEl = document.getElementById('tasks-progress-percent');
    if (progressEl) {
        progressEl.style.width = `${progressPercent}%`;
    }
    if (progressTextEl) {
        progressTextEl.textContent = `${progressPercent}%`;
    }

    const chipEl = document.getElementById('tasks-mode-count');
    if (chipEl) {
        chipEl.textContent = total ? `${total}` : '0';
        chipEl.classList.toggle('hidden', total === 0);
    }

    const emptyNote = document.getElementById('tasks-empty-note');
    if (emptyNote) {
        emptyNote.classList.toggle('hidden', total > 0);
    }

    document.querySelectorAll('[data-task-mode]').forEach((button) => {
        if (!(button instanceof HTMLButtonElement)) {
            return;
        }
        const isDisabled = total === 0;
        button.disabled = isDisabled;
        button.setAttribute('aria-disabled', String(isDisabled));
        button.classList.toggle('tasks-mode-action--disabled', isDisabled);
    });
}

// Обновление основной статистики
function updateMainStats() {
    const isSectionSelected = Boolean(currentSection);
    const scopedQuestions = isSectionSelected
        ? questionsData.filter(q => q.section === currentSection)
        : questionsData;

    const totalQuestions = scopedQuestions.length;

    const learnedIds = new Set();
    scopedQuestions.forEach(q => {
        const isLearned = userProgress.studiedQuestions.has(q.uid) || userProgress.correctAnswers.has(q.uid);
        if (isLearned) {
            learnedIds.add(q.uid);
        }
    });

    const studiedCount = learnedIds.size;
    const correctCount = scopedQuestions.filter(q => userProgress.correctAnswers.has(q.uid)).length;
    const errorCount = scopedQuestions.filter(q => userProgress.wrongAnswers.has(q.uid)).length;
    
    const elements = [
        { id: 'total-questions', value: totalQuestions },
        { id: 'studied-count', value: studiedCount },
        { id: 'correct-count', value: correctCount },
        { id: 'error-count', value: errorCount }
    ];
    
    elements.forEach(({ id, value }) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    });
    
    // Прогресс-бар
    const progressPercent = totalQuestions > 0 ? Math.round((studiedCount / totalQuestions) * 100) : 0;
    const progressEl = document.getElementById('main-progress');
    const progressTextEl = document.getElementById('progress-percent');
    
    if (progressEl) progressEl.style.width = progressPercent + '%';
    if (progressTextEl) progressTextEl.textContent = progressPercent + '%';
    
    console.log('Статистика обновлена:', { totalQuestions, studiedCount, correctCount, errorCount, progressPercent });
    updateTasksFormulasStats();
}

// Сброс прогресса
function resetProgress() {
    showToast('Сбросить весь прогресс?', {
        actions: [
            { label: 'Отмена' },
            {
                label: 'Сбросить',
                className: 'btn btn--primary btn--sm',
                onClick: () => {
                    userProgress.studiedQuestions.clear();
                    userProgress.correctAnswers.clear();
                    userProgress.wrongAnswers.clear();
                    userProgress.difficultQuestions.clear();
                    userProgress.wrongAttempts.clear();
                    userProgress.sectionProgress = {};

                    saveProgress();
                    updateMainStats();
                    showToast('Прогресс сброшен');
                    console.log('Прогресс сброшен');
                }
            }
        ],
        timeout: 0
    });
}

// Утилиты
function shuffleArray(array) {
    const shuffled = [...array];
    for (let i = shuffled.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [shuffled[i], shuffled[j]] = [shuffled[j], shuffled[i]];
    }
    return shuffled;
}

// Детерминированное перемешивание на основе seed
function xmur3(str) {
    let hash = 1779033703 ^ str.length;
    for (let i = 0; i < str.length; i++) {
        hash = Math.imul(hash ^ str.charCodeAt(i), 3432918353);
    }
    hash = (hash << 13) | (hash >>> 19);

    return function next() {
        hash = Math.imul(hash ^ (hash >>> 16), 2246822507);
        hash = Math.imul(hash ^ (hash >>> 13), 3266489909);

        return (hash ^ (hash >>> 16)) >>> 0;
    };
}

function mulberry32(seed) {
    let a = seed >>> 0;

    return function random() {
        a = (a + 0x6D2B79F5) >>> 0;
        let t = Math.imul(a ^ (a >>> 15), (a | 1));
        t ^= t + Math.imul(t ^ (t >>> 7), (t | 61));

        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

function generateSessionSalt() {
    try {
        if (window.crypto && window.crypto.getRandomValues) {
            const bytes = new Uint8Array(SESSION_SALT_NUM_BYTES);
            window.crypto.getRandomValues(bytes);

            return Array.from(bytes).map((b) => b.toString(16).padStart(2, '0')).join('');
        }
    } catch (_) {
        // fallback ниже
    }

    return String(Date.now()) + Math.random().toString(16).slice(2);
}

function getSessionSalt() {
    try {
        const existing = sessionStorage.getItem(SESSION_STORAGE_SALT_KEY);
        if (existing) {
            return existing;
        }

        const fresh = generateSessionSalt();
        sessionStorage.setItem(SESSION_STORAGE_SALT_KEY, fresh);

        return fresh;
    } catch (_) {
        // Если sessionStorage недоступен, используем volatile значение на время жизни страницы
        if (!getSessionSalt.fallback) {
            getSessionSalt.fallback = generateSessionSalt();
        }

        return getSessionSalt.fallback;
    }
}

function seededShuffle(array, seedString) {
    const seeded = [...array];
    const rand = mulberry32(xmur3(seedString)());
    for (let i = seeded.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [seeded[i], seeded[j]] = [seeded[j], seeded[i]];
    }

    return seeded;
}

function migrateProgressIdsToUids() {
    // Сопоставление "старый id" -> [uid...]
    const byId = new Map();
    questionsData.forEach(q => {
        const key = q.id; // исходный id из данных
        if (!byId.has(key)) byId.set(key, []);
        byId.get(key).push(q.uid);
    });

    const migrateSet = (set) => {
        const add = [], del = [];
        set.forEach(key => {
            // если уже uid (содержит "__"), пропускаем
            if (typeof key === 'string' && key.includes('__')) return;
            const candidates = byId.get(key);
            if (candidates && candidates.length === 1) {
                add.push(candidates[0]);
                del.push(key);
            }
        });
        del.forEach(k => set.delete(k));
        add.forEach(k => set.add(k));
    };

    migrateSet(userProgress.studiedQuestions);
    migrateSet(userProgress.correctAnswers);
    migrateSet(userProgress.wrongAnswers);
    migrateSet(userProgress.difficultQuestions);

    // Map с попытками
    const wa = userProgress.wrongAttempts;
    const toSet = [], toDel = [];
    wa.forEach((val, key) => {
        if (typeof key === 'string' && key.includes('__')) return;
        const candidates = byId.get(key);
        if (candidates && candidates.length === 1) {
            toSet.push([candidates[0], val]);
            toDel.push(key);
        }
    });
    toDel.forEach(k => wa.delete(k));
    toSet.forEach(([k, v]) => wa.set(k, v));

    saveProgress();
}

// Построить перемешанный список вариантов для вопроса с сохранением исходных индексов
function buildShuffledOptionsForQuestion(question) {
    const options = Array.isArray(question.options) ? question.options : [];
    const base = options.map((optionText, index) => {
        const keyNumber = index + 1;
        const weights = question.weights || {};
        const score = weights[keyNumber] ?? weights[String(keyNumber)];
        return {
            optionText,
            originalIndex: keyNumber,
            score: Number.isFinite(score) ? Number(score) : undefined
        };
    });

    if (SEED_SHUFFLE_ENABLED) {
        const seedString = `${question.uid}:${currentMode}:${getSessionSalt()}`;
        const seeded = seededShuffle(base, seedString);

        // Даже при seed — постараемся избежать точного повтора прошлой перестановки
        const last = lastPermutationByUid.get(question.uid) || [];
        if (
            last.length === seeded.length &&
            last.every((v, i) => v === seeded[i].originalIndex)
        ) {
            // Однократный сдвиг как простая декорация против полного совпадения
            const rotated = [...seeded];
            if (rotated.length > 1) {
                const first = rotated.shift();
                rotated.push(first);
            }

            lastPermutationByUid.set(question.uid, rotated.map(x => x.originalIndex));

            return rotated;
        }

        lastPermutationByUid.set(question.uid, seeded.map(x => x.originalIndex));

        return seeded;
    }

    let shuffled;
    let attempts = 0;
    const last = lastPermutationByUid.get(question.uid) || [];
    do {
        shuffled = shuffleArray(base);
        attempts++;
    } while (
        attempts < ANTI_REPEAT_MAX_ATTEMPTS &&
        last.length === shuffled.length &&
        last.every((v, i) => v === shuffled[i].originalIndex)
    );

    lastPermutationByUid.set(question.uid, shuffled.map(x => x.originalIndex));

    return shuffled;
}

// Прокрутка к началу карточки вопроса при смене
function scrollQuestionTop() {
    const card = document.querySelector('.question-card');
    if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
}
