// Глобальные переменные и данные
let questionsData = [];
let currentSection = '';
let currentMode = '';
let currentQuestionIndex = 0;
let currentQuestions = [];

function createEmptyLengthBias() {
    return {
        longestTotal: 0,
        longestCorrect: 0,
        notLongestTotal: 0,
        notLongestCorrect: 0,
        pickedLongest: 0,
        pickedTotal: 0
    };
}

function normalizeLengthBiasObject(raw) {
    const src = raw && typeof raw === 'object' ? raw : {};
    return {
        longestTotal: Number(src.longestTotal || 0),
        longestCorrect: Number(src.longestCorrect || 0),
        notLongestTotal: Number(src.notLongestTotal || 0),
        notLongestCorrect: Number(src.notLongestCorrect || 0),
        pickedLongest: Number(src.pickedLongest || 0),
        pickedTotal: Number(src.pickedTotal || 0)
    };
}

// Система отслеживания прогресса (в памяти)
const userProgress = {
    studiedQuestions: new Set(),
    correctAnswers: new Set(),
    wrongAnswers: new Set(),
    difficultQuestions: new Set(),
    guessedQuestions: new Set(),
    sectionProgress: {},
    wrongAttempts: new Map(),
    lengthBiasByExam: {}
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

const TASK_EXPLICIT_FORMULA_RE = /формул|(?:^|[^а-яёa-z])(?:вычислит[ье]|рассчита(?:ть|йте)|найдите|определите\s+значен)(?=$|[^а-яёa-z])/i;

const TASK_CALC_STEMS = [
    'вычисл',
    'рассчита',
    'расчёт',
    'расчет',
    'формул',
    'найдите',
    'определите значен',
    'подстав',
    'вероятност',
    'матриц',
    'свёртк',
    'свертк',
    'градиент',
    'надежност',
    'надёжност'
];

const TASK_MATH_MARKERS_RE = /[=≈∑∫√^×÷∙]|\\[a-z]+|\$[^$]+\$/;
const TASK_UNIT_WITH_DIGIT_RE = /\d+(?:[.,]\d+)?\s*(?:МПа|кПа|Па|кг|г\/см|Вт|кВт|Гц|кГц|МГц|ГГц|бит|байт|КБ|МБ|ГБ|мс|сек|ч(?=$|[^а-яёa-z])|%|мм|см|м(?=$|[^а-яёa-z])|°C|°С|К(?=$|[^а-яёa-z]))/i;
const TASK_QUANTITATIVE_QUESTION_RE = /(?:^|[^а-яёa-z])(?:сколько|чему|каков[ао]?|определит[ье]|найти)(?=$|[^а-яёa-z])/i;

const SCOPES_IGNORE_SECTION = new Set([QUESTION_SCOPE_TASKS_FORMULAS]);

function serializeProgress(progress) {
    return JSON.stringify({
        studiedQuestions: [...progress.studiedQuestions],
        correctAnswers: [...progress.correctAnswers],
        wrongAnswers: [...progress.wrongAnswers],
        difficultQuestions: [...progress.difficultQuestions],
        guessedQuestions: [...progress.guessedQuestions],
        wrongAttempts: [...progress.wrongAttempts.entries()],
        sectionProgress: progress.sectionProgress || {},
        lengthBiasByExam: progress.lengthBiasByExam || {}
    });
}

function deserializeProgress(serialized) {
    try {
        const parsed = JSON.parse(serialized);
        userProgress.studiedQuestions = new Set(parsed.studiedQuestions || []);
        userProgress.correctAnswers = new Set(parsed.correctAnswers || []);
        userProgress.wrongAnswers = new Set(parsed.wrongAnswers || []);
        userProgress.difficultQuestions = new Set(parsed.difficultQuestions || []);
        userProgress.guessedQuestions = new Set(parsed.guessedQuestions || []);
        userProgress.wrongAttempts = new Map(parsed.wrongAttempts || []);
        userProgress.sectionProgress = parsed.sectionProgress || {};

        const byExam = {};
        if (parsed.lengthBiasByExam && typeof parsed.lengthBiasByExam === 'object') {
            Object.entries(parsed.lengthBiasByExam).forEach(([examId, stats]) => {
                if (examId) {
                    byExam[examId] = normalizeLengthBiasObject(stats);
                }
            });
        } else if (parsed.lengthBias && typeof parsed.lengthBias === 'object') {
            const legacy = normalizeLengthBiasObject(parsed.lengthBias);
            const hasLegacyData = legacy.longestTotal > 0 || legacy.notLongestTotal > 0 || legacy.pickedTotal > 0;
            if (hasLegacyData) {
                const targetExamId = currentExamId || DEFAULT_EXAM_ID;
                byExam[targetExamId] = legacy;
            }
        }
        userProgress.lengthBiasByExam = byExam;
    } catch (_) {
        // noop
    }
}

function getCurrentLengthBias({ create = false } = {}) {
    if (!userProgress.lengthBiasByExam || typeof userProgress.lengthBiasByExam !== 'object') {
        userProgress.lengthBiasByExam = {};
    }
    const key = currentExamId || DEFAULT_EXAM_ID;
    if (!userProgress.lengthBiasByExam[key] && create) {
        userProgress.lengthBiasByExam[key] = createEmptyLengthBias();
    }
    return userProgress.lengthBiasByExam[key] || createEmptyLengthBias();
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

function recordLengthBiasEvent(question, isCorrect, selected) {
    if (!question || !question.lengthCue) return;
    const lb = getCurrentLengthBias({ create: true });

    if (question.lengthCue.correctIsLongest) {
        lb.longestTotal++;
        if (isCorrect) lb.longestCorrect++;
    } else {
        lb.notLongestTotal++;
        if (isCorrect) lb.notLongestCorrect++;
    }

    const longestLen = question.lengthCue.longestLen || 0;
    if (longestLen > 0 && Array.isArray(selected) && selected.length) {
        const lens = Array.isArray(question.options) ? question.options : [];
        const pickedLongest = selected.some(idx => {
            const text = String(lens[idx - 1] ?? '');
            return text.length === longestLen;
        });
        lb.pickedTotal++;
        if (pickedLongest) lb.pickedLongest++;
    }
}

function resetLengthBiasStats(examId = null) {
    if (!userProgress.lengthBiasByExam || typeof userProgress.lengthBiasByExam !== 'object') {
        userProgress.lengthBiasByExam = {};
    }
    if (examId) {
        delete userProgress.lengthBiasByExam[examId];
    } else {
        userProgress.lengthBiasByExam = {};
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

// Настройка поведения подсчёта прогресса
const IS_PRACTICE_CORRECT_ANSWER_MARKS_AS_STUDIED = true;
// Настройка перемешивания вариантов
const SEED_SHUFFLE_ENABLED = false;
const SESSION_STORAGE_SALT_KEY = 'app-session-salt';
const SESSION_SALT_NUM_BYTES = 8;

// Временные переменные для текущей сессии
let currentSessionCorrect = 0;
let currentSessionWrong = 0;
let examAnsweredCount = 0;
let selectedAnswer = null;
let selectedAnswersMulti = new Set();
let reviewRequeuedUids = new Set();

// Константа атрибута для хранения исходного индекса варианта
const DATA_ATTR_OPTION_ORIGINAL_INDEX = 'data-original-index';
// Текущее перемешанное представление вариантов для отображаемого вопроса
let currentShuffledOptions = [];
let shortcutHelpVisible = false;
let shortcutHelpReturnFocusEl = null;

// Защита от гонок при асинхронной загрузке экзаменов
let examLoadRequestId = 0;
let antiBiasWaitTimer = null;
let antiBiasWaitTimeout = null;

// Очередь активных закрываемых тостов (для приоритетной обработки Escape)
const activeDismissibleToasts = [];

// Анти-повтор перестановок
const ANTI_REPEAT_MAX_ATTEMPTS = 5;
const lastPermutationByUid = new Map();

// Источники данных и реестр экзаменов
const EXAM_REGISTRY = [
    { id: 'vvk-2018', label: 'ВСС-2018 (вступительный)', embeddedKey: '__VVK_VVK2018', fetchPath: '../data/vvk-2018.json' },
    { id: 'cv-exam', label: 'Компьютерное зрение', embeddedKey: '__CV_EXAM', fetchPath: '../data/cv-exam.json' },
    { id: 'cv-exam-anti-bias', label: 'Компьютерное зрение (анти-подсказка)', embeddedKey: '__CV_EXAM_ANTI_BIAS', fetchPath: '../data/cv-exam-anti-bias.json' },
    { id: 'residual-module-5', label: 'Остаточные знания (5 модуль)', embeddedKey: '__RESIDUAL_MODULE_5', fetchPath: '../data/residual-module-5.json' },
    { id: 'building-materials-tickets', label: 'Строительные материалы (билеты)', embeddedKey: '__BUILDING_MATERIALS_TICKETS', fetchPath: '../data/building-materials-tickets.json' },
    { id: 'building-materials-tests', label: 'Строительные материалы (тесты)', embeddedKey: '__BUILDING_MATERIALS_TESTS', fetchPath: '../data/building-materials-tests.json' }
];
const DEFAULT_EXAM_ID = 'vvk-2018';
const LOCAL_STORAGE_EXAM_KEY = 'app-exam-id';
let currentExamId = DEFAULT_EXAM_ID;
const SHORTCUT_HELP_PANEL_ID = 'shortcut-help-panel';
const SHORTCUT_HELP_TOGGLE_ID = 'shortcut-help-toggle';
const SHORTCUT_HELP_CLOSE_ID = 'shortcut-help-close';

// Идентификаторы элементов интерфейса
const ELEMENT_ID_EXAM_SELECT_SIDEBAR = 'exam-select-sidebar';
const ELEMENT_ID_SECTION_SELECT_SIDEBAR = 'section-select-sidebar';
const ELEMENT_ID_THEME_TOGGLE = 'theme-toggle';
const ELEMENT_ID_PRACTICE_SEQUENTIAL_TOGGLE = 'practice-sequential-toggle';
const ELEMENT_ID_PRACTICE_HIDE_LENGTH_TOGGLE = 'practice-hide-length-toggle';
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

// Медиа-запрос мобильного макета
const mobileSidebarMediaQuery = typeof window !== 'undefined' && window.matchMedia
    ? window.matchMedia('(max-width: 768px)')
    : null;

function isMobileViewport() {
    return Boolean(mobileSidebarMediaQuery && mobileSidebarMediaQuery.matches);
}

// Пользовательские настройки приложения
const defaultAppSettings = {
    practiceSequentialOrder: false,
    studyShowAllOptions: true,
    practiceHideLengthCue: false
};

const appSettings = {
    ...defaultAppSettings
};

let currentQuestionScope = QUESTION_SCOPE_DEFAULT;
let lastUsedQuestionScope = QUESTION_SCOPE_DEFAULT;
let shouldRestoreTasksScopeOnLoad = false;
let antiBiasPreviousExamId = null;

// Состояние кастомного комбобокса выбора раздела
let enhancedSectionActiveIndex = -1;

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
                    explanation: "Машина логического вывода определяет порядок применения правил и их сопоставление с фактами из базы знаний: это её основная функция в экспертной системе."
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
                    explanation: "В системах прямого вывода используется стратегия «от фактов к цели»: начиная с известных фактов, система применяет правила для достижения цели."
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
                    explanation: "Персептрон является простейшим типом искусственной нейронной сети, состоящим из одного или нескольких слоёв нейронов."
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

function determineQuestionMeta(kind, typeRaw = '') {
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
            if (String(typeRaw || '').trim() === 'Экзаменационный билет') {
                return {
                    tag: 'Экзаменационный билет',
                    instructions: 'Изучите конспект и проверьте себя в режиме «Повторение»'
                };
            }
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

function medianNumber(values) {
    if (!values.length) return 0;
    const sorted = [...values].sort((a, b) => a - b);
    const mid = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
}

function computeLengthCue(question) {
    const options = Array.isArray(question.options) ? question.options : [];
    const correct = Array.isArray(question.correct_answers) ? question.correct_answers : [];
    const result = { correctIsLongest: false, lengthVulnerable: false, longestLen: 0 };

    if (!options.length || !correct.length) return result;

    const lens = options.map(opt => String(opt ?? '').length);
    const maxLen = Math.max(...lens);
    result.longestLen = maxLen;

    const correctLens = correct.map(idx => lens[idx - 1]).filter(Number.isFinite);
    if (!correctLens.length) return result;

    const correctHasLongest = correctLens.some(len => len === maxLen);
    result.correctIsLongest = correctHasLongest;

    const correctSet = new Set(correct.map(Number));
    const distractorLens = lens.filter((_, idx) => !correctSet.has(idx + 1));
    const distractorMed = distractorLens.length ? medianNumber(distractorLens) : 0;

    if (correctHasLongest && distractorMed > 0) {
        const correctMean = correctLens.reduce((s, x) => s + x, 0) / correctLens.length;
        const longestCount = lens.filter(l => l === maxLen).length;
        const ratio = correctMean / distractorMed;
        if (longestCount === 1 && ratio >= 1.5) {
            result.lengthVulnerable = true;
        } else if (ratio >= 1.8) {
            result.lengthVulnerable = true;
        }
    }

    return result;
}

function hasNonBinaryWeights(question) {
    if (!question || question.kind !== 'weighted_choice') {
        return false;
    }
    const values = Object.values(question.weights || {}).filter(Number.isFinite);
    return new Set(values).size > 2;
}

function transformQuestion(raw) {
    const kind = raw?.interaction?.kind || 'unknown';
    const typeRaw = String(raw?.type_raw || '');
    const isTicket = kind === 'text' && typeRaw.trim() === 'Экзаменационный билет';
    const baseMeta = determineQuestionMeta(kind, typeRaw);

    const question = {
        uid: raw.uid,
        id: String(raw.source_number ?? raw.uid ?? Math.random()),
        topic: raw.topic || 'Без темы',
        section: raw.topic || 'Без темы',
        prompt: (raw.prompt || '').trim(),
        typeRaw,
        isTicket,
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
        customExplanation: typeof raw?.explanation === 'string' ? raw.explanation.trim() : '',
        explanation: '',
        tag: baseMeta.tag,
        instructions: baseMeta.instructions,
        practiceSupported: false,
        lengthCue: { correctIsLongest: false, lengthVulnerable: false, longestLen: 0 }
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
    question.lengthCue = computeLengthCue(question);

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

    const rawPrompt = String(question.prompt || question.question || '').trim();
    if (!rawPrompt) {
        return false;
    }

    // Убираем префиксную нумерацию билетов и вопросов до проверки на наличие чисел
    const cleaned = rawPrompt
        .replace(/^Билет\s*№?\s*\d+[\s.:)-]*/i, '')
        .replace(/^\d+[.)]\s*/, '');
    const prompt = cleaned.toLowerCase();
    if (!prompt) {
        return false;
    }

    if (TASK_EXPLICIT_FORMULA_RE.test(prompt)) {
        return true;
    }

    if (TASK_MATH_MARKERS_RE.test(cleaned)) {
        return true;
    }

    const hasUnitWithDigit = TASK_UNIT_WITH_DIGIT_RE.test(cleaned);
    const hasDigit = /\d/.test(cleaned);

    // Исключаем прилагательные «вычислительная система» и «рассчитанное на...»
    const stemTarget = prompt
        .replace(/вычислительн[а-яё]*/g, '')
        .replace(/рассчитанн[а-яё]*/g, '');
    const hasCalcStem = TASK_CALC_STEMS.some((token) => stemTarget.includes(token));

    if (hasCalcStem && (hasDigit || hasUnitWithDigit)) {
        return true;
    }

    if (hasUnitWithDigit && (hasCalcStem || TASK_QUANTITATIVE_QUESTION_RE.test(prompt))) {
        return true;
    }

    return false;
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

function buildExplanationForQuestion(question, { includeAllWeightedOptions = (appSettings.studyShowAllOptions !== false) } = {}) {
    if (!question) {
        return '';
    }
    if (question.customExplanation) {
        return question.customExplanation;
    }

    switch (question.type) {
        case 'single_choice': {
            const answers = question.correct_answers || [];
            if (!answers.length || !question.options.length) {
                return '';
            }
            const nonBinary = hasNonBinaryWeights(question);
            const lines = answers.map(index => {
                const text = question.options[index - 1] || '';
                const weight = question.weights?.[index];
                if (nonBinary && Number.isFinite(weight)) {
                    return `• ${text} (балл: ${weight})`;
                }
                return `• ${text}`;
            });
            if (nonBinary) {
                if (includeAllWeightedOptions && question.options.length) {
                    const detail = question.options
                        .map((text, idx) => {
                            const index = idx + 1;
                            const weight = question.weights?.[index];
                            return `${index}. ${text}${Number.isFinite(weight) ? ` (${weight})` : ''}`;
                        })
                        .join('\n');
                    return `Наиболее подходящие варианты:\n${lines.join('\n')}\n\nОценки всех вариантов:\n${detail}`;
                }
                return `Наиболее подходящие варианты:\n${lines.join('\n')}`;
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
            if (question.isTicket) {
                return accepted.join('\n\n');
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
            const lines = pairs.map(pair => `${pair.left}: ${pair.right}`);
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
            const rawExplanation = typeof item.explanation === 'string' ? item.explanation.trim() : '';

            const question = {
                uid,
                id: String(item.id ?? idx + 1),
                topic: section.topic,
                section: section.topic,
                prompt: String(item.question || '').trim(),
                typeRaw: String(item.type || 'Выберите ответ'),
                isTicket: false,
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
                customExplanation: rawExplanation,
                practiceSupported: options.length > 0 && correct.length > 0,
                lengthCue: { correctIsLongest: false, lengthVulnerable: false, longestLen: 0 }
            };

            const meta = determineQuestionMeta('weighted_choice');
            question.tag = meta.tag;
            question.instructions = meta.instructions;
            question.explanation = buildExplanationForQuestion(question);
            question.lengthCue = computeLengthCue(question);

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

function renderQuestionMeta(element, question, { extraTags = [] } = {}) {
    if (!element) return;
    const parts = [];
    if (question?.tag) {
        parts.push(`<span class="question-tag">${escapeHTML(question.tag)}</span>`);
    }
    if (Array.isArray(extraTags) && extraTags.length) {
        extraTags.forEach((tag) => {
            if (!tag || !tag.text) return;
            const cls = tag.className ? `question-tag ${tag.className}` : 'question-tag';
            parts.push(`<span class="${cls}">${escapeHTML(tag.text)}</span>`);
        });
    }
    if (question?.instructions) {
        parts.push(`<span class="question-instructions">${escapeHTML(question.instructions)}</span>`);
    }
    if (question?.image) {
        parts.push(`<div class="question-figure"><img src="${escapeHTML(question.image)}" alt="Иллюстрация к вопросу ${escapeHTML(question.id)}" loading="lazy" decoding="async"></div>`);
    }
    element.innerHTML = parts.join('') || '';
}

function setButtonLabelWithIcon(buttonEl, labelText, iconId, iconPosition = 'right') {
    if (!buttonEl) return;
    const safeLabel = escapeHTML(labelText);
    const svg = `<svg class="icon" aria-hidden="true"><use href="#${iconId}"></use></svg>`;
    buttonEl.innerHTML = iconPosition === 'left'
        ? `${svg}<span>${safeLabel}</span>`
        : `<span>${safeLabel}</span>${svg}`;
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

function getFocusableElements(container) {
    if (!container) return [];
    const selector = 'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';
    return Array.from(container.querySelectorAll(selector)).filter((el) => el.offsetParent !== null);
}

function setShortcutHelpVisibility(isVisible) {
    const nextState = Boolean(isVisible);
    const panel = document.getElementById(SHORTCUT_HELP_PANEL_ID);
    const toggleButton = document.getElementById(SHORTCUT_HELP_TOGGLE_ID);
    if (!panel) {
        shortcutHelpVisible = false;
        return;
    }

    if (nextState && !shortcutHelpVisible) {
        shortcutHelpReturnFocusEl = document.activeElement instanceof HTMLElement ? document.activeElement : toggleButton;
    }

    shortcutHelpVisible = nextState;
    panel.classList.toggle('shortcut-help--open', shortcutHelpVisible);
    panel.setAttribute('aria-hidden', String(!shortcutHelpVisible));
    panel.inert = !shortcutHelpVisible;

    if (toggleButton) {
        toggleButton.setAttribute('aria-expanded', String(shortcutHelpVisible));
    }

    if (shortcutHelpVisible) {
        const closeBtn = document.getElementById(SHORTCUT_HELP_CLOSE_ID);
        if (closeBtn) {
            closeBtn.focus();
        }
    } else {
        const targetToFocus = shortcutHelpReturnFocusEl && document.body.contains(shortcutHelpReturnFocusEl)
            ? shortcutHelpReturnFocusEl
            : toggleButton;
        shortcutHelpReturnFocusEl = null;
        if (targetToFocus && typeof targetToFocus.focus === 'function') {
            targetToFocus.focus();
        }
    }
}

function toggleShortcutHelp() {
    setShortcutHelpVisibility(!shortcutHelpVisible);
}

document.addEventListener('DOMContentLoaded', function() {
    console.log('DOM загружен, инициализация приложения...');
    initializeTheme();
    initializeSidebarVisibility();

    const urlExamId = getExamIdFromUrl();
    const savedExamId = safeReadLocalStorage(LOCAL_STORAGE_EXAM_KEY);
    currentExamId = getExamConfig(urlExamId || savedExamId).id;
    if (urlExamId) {
        persistExamId(currentExamId);
    }

    loadProgress();
    loadAppSettings();
    initializeQuestionScopePreference();
    initializeApp();
    updateExamHeaderContext();
    loadQuestionsData(currentExamId);
    updateMainStats();
});

// Реестр и переключение экзаменов
function getExamConfig(examId) {
    return EXAM_REGISTRY.find((exam) => exam.id === examId) || EXAM_REGISTRY[0];
}

function getEmbeddedExamData(exam) {
    if (typeof window === 'undefined' || !exam || !exam.embeddedKey) {
        return null;
    }
    return window[exam.embeddedKey] || null;
}

function getExamIdFromUrl() {
    try {
        const params = new URLSearchParams(window.location.search);
        const raw = params.get('exam');
        if (!raw) {
            return null;
        }
        return EXAM_REGISTRY.some((exam) => exam.id === raw) ? raw : null;
    } catch (_) {
        return null;
    }
}

function syncExamUrlParam(examId) {
    try {
        const url = new URL(window.location.href);
        if (url.searchParams.has('exam')) {
            url.searchParams.set('exam', examId);
            window.history.replaceState(null, '', url.toString());
        }
    } catch (_) {
        // noop
    }
}

function persistExamId(id) {
    safeWriteLocalStorage(LOCAL_STORAGE_EXAM_KEY, id);
}

function updateExamHeaderContext() {
    const exam = getExamConfig(currentExamId);
    const sectionLabel = currentSection || 'Все разделы';
    const contextText = `${exam.label} · ${sectionLabel}`;

    const topbarName = document.getElementById('topbar-exam-name');
    if (topbarName) {
        topbarName.textContent = contextText;
        topbarName.title = contextText;
    }

    const subtitleEl = document.getElementById('main-exam-subtitle');
    if (subtitleEl) {
        subtitleEl.textContent = contextText;
    }
}

function populateExamSelector() {
    const select = document.getElementById(ELEMENT_ID_EXAM_SELECT_SIDEBAR);
    if (!select) {
        return;
    }
    select.innerHTML = '';
    EXAM_REGISTRY.forEach((exam) => {
        const option = document.createElement('option');
        option.value = exam.id;
        option.textContent = exam.label;
        select.appendChild(option);
    });
    syncExamSelectorValue();
}

function syncExamSelectorValue() {
    const select = document.getElementById(ELEMENT_ID_EXAM_SELECT_SIDEBAR);
    if (select) {
        select.value = currentExamId;
    }
}

function initializeExamSwitcher() {
    const select = document.getElementById(ELEMENT_ID_EXAM_SELECT_SIDEBAR);
    if (!select) {
        return;
    }
    select.addEventListener('change', (e) => {
        const id = e.target.value;
        console.log('Переключение экзамена:', id);
        switchExam(id);
    });
}

function clearAntiBiasWaitTimers() {
    if (antiBiasWaitTimer) {
        clearInterval(antiBiasWaitTimer);
        antiBiasWaitTimer = null;
    }
    if (antiBiasWaitTimeout) {
        clearTimeout(antiBiasWaitTimeout);
        antiBiasWaitTimeout = null;
    }
}

function resetEnhancedSectionDisplay() {
    const sectionSelect = document.getElementById(ELEMENT_ID_SECTION_SELECT_SIDEBAR);
    if (sectionSelect) {
        sectionSelect.value = '';
    }
    const enhanced = document.getElementById('section-select-enhanced');
    if (enhanced) {
        const valueEl = enhanced.querySelector('.select-enhanced__value');
        if (valueEl) {
            valueEl.textContent = 'Все разделы';
        }
        closeEnhancedSectionSelect({ restoreFocus: false });
    }
}

function switchExam(examId) {
    const target = getExamConfig(examId);
    if (!target) {
        return;
    }

    clearAntiBiasWaitTimers();

    if (target.id === currentExamId && questionsData.length) {
        syncExamSelectorValue();
        updateExamHeaderContext();
        return;
    }

    if (target.id !== 'cv-exam-anti-bias') {
        antiBiasPreviousExamId = null;
    }

    currentExamId = target.id;
    persistExamId(target.id);
    syncExamUrlParam(target.id);

    questionsData = [];
    currentSection = '';
    currentMode = '';
    examAnsweredCount = 0;
    lastUsedQuestionScope = QUESTION_SCOPE_DEFAULT;
    shouldRestoreTasksScopeOnLoad = false;
    setQuestionScope(QUESTION_SCOPE_DEFAULT);

    resetEnhancedSectionDisplay();
    syncExamSelectorValue();
    updateExamHeaderContext();
    showScreen('main-menu');
    loadQuestionsData(target.id);
}

// Загрузка данных вопросов (встроенные -> локальный файл -> fallback)
async function loadQuestionsData(examId) {
    const exam = getExamConfig(examId);
    const requestId = ++examLoadRequestId;
    currentExamId = exam.id;
    console.log('Загрузка данных вопросов для экзамена:', exam.id);

    setDatasetErrorState(false);

    const embedded = getEmbeddedExamData(exam);
    if (embedded) {
        console.log(`Использование встроенного набора данных (${exam.id})`);
        questionsData = transformDataset(embedded);
        setDatasetLoadingState(false);
        afterDatasetLoaded();
        return;
    }

    setDatasetLoadingState(true);

    if (exam.fetchPath) {
        try {
            const localData = await fetchJson(exam.fetchPath);
            if (requestId !== examLoadRequestId) {
                return;
            }
            questionsData = transformDataset(localData);
            setDatasetLoadingState(false);
            afterDatasetLoaded();
            console.log('Данные загружены из локального файла:', exam.fetchPath, questionsData.length, 'вопросов');
            return;
        } catch (error) {
            if (requestId !== examLoadRequestId) {
                return;
            }
            console.warn('Не удалось загрузить локальные данные:', error);
        }
    }

    if (requestId !== examLoadRequestId) {
        return;
    }

    if (exam.id === 'vvk-2018') {
        console.log('Использование встроенных fallback данных');
        questionsData = legacySectionsToQuestions(fallbackData.sections || []);
        setDatasetLoadingState(false);
        afterDatasetLoaded();
        console.log('Fallback данные загружены:', questionsData.length, 'вопросов');
        return;
    }

    console.warn('Источник данных экзамена недоступен:', exam.id);
    questionsData = [];
    setDatasetLoadingState(false);
    setDatasetErrorState(true, 'Не удалось загрузить вопросы. Проверьте подключение или источник данных.');
    afterDatasetLoaded();
}

function setDatasetLoadingState(isLoading) {
    const loadingEl = document.getElementById('main-loading');
    const statsSection = document.querySelector('#main-menu .stats-section');
    if (loadingEl) {
        loadingEl.classList.toggle('hidden', !isLoading);
    }
    if (statsSection) {
        statsSection.setAttribute('aria-busy', String(isLoading));
    }
}

function setDatasetErrorState(hasError, message) {
    const errorEl = document.getElementById('main-load-error');
    const errorText = document.getElementById('main-load-error-text');
    if (errorEl) {
        errorEl.classList.toggle('hidden', !hasError);
    }
    if (errorText) {
        errorText.textContent = message || 'Не удалось загрузить вопросы.';
    }
}

function afterDatasetLoaded() {
    const sections = buildSectionsFromQuestions(questionsData);
    populateSectionSelector(sections);
    migrateProgressIdsToUids();
    updateExamHeaderContext();
    updateMainStats();
    afterQuestionsReady();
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
    return response.json();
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

    selector.value = currentSection || '';

    if (enhanced) {
        selector.classList.add('hidden');
        enhanced.classList.remove('hidden');
        buildEnhancedSelectFromNative(selector, enhanced);
    }
}

function getEnhancedSectionListbox() {
    return document.getElementById('section-select-listbox') ||
        document.querySelector('#section-select-enhanced .select-enhanced__list');
}

function getEnhancedSectionWrap(enhancedRoot) {
    if (!enhancedRoot) return null;
    return enhancedRoot.closest('.select-enhanced-wrap') || enhancedRoot;
}

function isEnhancedSectionSelectOpen() {
    const enhanced = document.getElementById('section-select-enhanced');
    return Boolean(enhanced && enhanced.getAttribute('aria-expanded') === 'true');
}

function setEnhancedSectionActiveIndex(index) {
    const enhanced = document.getElementById('section-select-enhanced');
    const listEl = getEnhancedSectionListbox();
    if (!enhanced || !listEl) return;
    const options = Array.from(listEl.querySelectorAll('.select-enhanced__option'));
    if (!options.length) {
        enhancedSectionActiveIndex = -1;
        enhanced.removeAttribute('aria-activedescendant');
        return;
    }
    const clamped = Math.max(0, Math.min(index, options.length - 1));
    enhancedSectionActiveIndex = clamped;

    options.forEach((opt, idx) => {
        opt.classList.toggle('select-enhanced__option--active', idx === clamped);
    });

    const activeOpt = options[clamped];
    if (activeOpt) {
        enhanced.setAttribute('aria-activedescendant', activeOpt.id);
        activeOpt.scrollIntoView({ block: 'nearest' });
    }
}

function openEnhancedSectionSelect(initialIndex = null) {
    const enhanced = document.getElementById('section-select-enhanced');
    const nativeSelect = document.getElementById(ELEMENT_ID_SECTION_SELECT_SIDEBAR);
    if (!enhanced) return;

    enhanced.setAttribute('aria-expanded', 'true');
    const defaultIndex = nativeSelect && nativeSelect.selectedIndex >= 0 ? nativeSelect.selectedIndex : 0;
    const targetIndex = initialIndex !== null ? initialIndex : defaultIndex;
    setEnhancedSectionActiveIndex(targetIndex);
}

function closeEnhancedSectionSelect({ restoreFocus = false } = {}) {
    const enhanced = document.getElementById('section-select-enhanced');
    if (!enhanced) return;

    enhanced.setAttribute('aria-expanded', 'false');
    enhanced.removeAttribute('aria-activedescendant');
    enhancedSectionActiveIndex = -1;
    const listEl = getEnhancedSectionListbox();
    if (listEl) {
        listEl.querySelectorAll('.select-enhanced__option--active').forEach((opt) => {
            opt.classList.remove('select-enhanced__option--active');
        });
    }

    if (restoreFocus && typeof enhanced.focus === 'function') {
        enhanced.focus();
    }
}

function commitEnhancedSectionOption(index) {
    const nativeSelect = document.getElementById(ELEMENT_ID_SECTION_SELECT_SIDEBAR);
    const enhanced = document.getElementById('section-select-enhanced');
    const listEl = getEnhancedSectionListbox();
    if (!nativeSelect || !enhanced || !listEl) return;

    const options = Array.from(listEl.querySelectorAll('.select-enhanced__option'));
    const chosenItem = options[index];
    const nativeOption = nativeSelect.options[index];
    if (!chosenItem || !nativeOption) return;

    const valueEl = enhanced.querySelector('.select-enhanced__value');
    const changed = nativeSelect.value !== nativeOption.value;
    nativeSelect.value = nativeOption.value;

    if (valueEl) {
        valueEl.textContent = nativeOption.textContent;
    }
    options.forEach((el, idx) => {
        el.setAttribute('aria-selected', String(idx === index));
    });

    closeEnhancedSectionSelect({ restoreFocus: true });

    if (changed) {
        nativeSelect.dispatchEvent(new Event('change', { bubbles: true }));
    }
}

// Построение доступного комбобокса на основе native select
function buildEnhancedSelectFromNative(nativeSelect, enhancedRoot) {
    const valueEl = enhancedRoot.querySelector('.select-enhanced__value');
    const listEl = getEnhancedSectionListbox();
    if (!valueEl || !listEl) return;

    listEl.innerHTML = '';

    const selectedIndex = nativeSelect.selectedIndex >= 0 ? nativeSelect.selectedIndex : 0;
    const selectedOption = nativeSelect.options[selectedIndex] || nativeSelect.options[0];
    valueEl.textContent = selectedOption ? selectedOption.textContent : 'Все разделы';

    Array.from(nativeSelect.options).forEach((opt, index) => {
        const item = document.createElement('div');
        item.id = `section-opt-${index}`;
        item.className = 'select-enhanced__option';
        item.setAttribute('role', 'option');
        item.setAttribute('data-value', opt.value);
        item.setAttribute('aria-selected', String(index === selectedIndex));
        item.textContent = opt.textContent;

        // Предотвращаем потерю фокуса комбобоксом до срабатывания click по пункту
        item.addEventListener('mousedown', (event) => {
            event.preventDefault();
        });

        item.addEventListener('click', (event) => {
            event.stopPropagation();
            commitEnhancedSectionOption(index);
        });

        item.addEventListener('mouseenter', () => {
            if (isEnhancedSectionSelectOpen()) {
                setEnhancedSectionActiveIndex(index);
            }
        });

        listEl.appendChild(item);
    });

    if (enhancedRoot.dataset.enhancedWired === 'true') {
        return;
    }
    enhancedRoot.dataset.enhancedWired = 'true';

    const sectionLabel = document.getElementById('section-select-label');
    if (sectionLabel) {
        sectionLabel.addEventListener('click', (event) => {
            if (!enhancedRoot.classList.contains('hidden')) {
                event.preventDefault();
                enhancedRoot.focus();
            }
        });
    }

    enhancedRoot.addEventListener('click', (e) => {
        if (e.target instanceof Element && e.target.closest('.select-enhanced__option')) {
            return;
        }
        if (isEnhancedSectionSelectOpen()) {
            closeEnhancedSectionSelect({ restoreFocus: false });
        } else {
            openEnhancedSectionSelect();
        }
    });

    enhancedRoot.addEventListener('keydown', (e) => {
        const activeListEl = getEnhancedSectionListbox();
        const options = activeListEl ? Array.from(activeListEl.querySelectorAll('.select-enhanced__option')) : [];
        const isOpen = isEnhancedSectionSelectOpen();

        if (e.key === 'Tab' && isOpen) {
            closeEnhancedSectionSelect({ restoreFocus: false });
            return;
        }

        if (e.key === 'ArrowDown') {
            e.preventDefault();
            e.stopPropagation();
            if (!isOpen) {
                openEnhancedSectionSelect();
            } else if (options.length) {
                setEnhancedSectionActiveIndex(Math.min(enhancedSectionActiveIndex + 1, options.length - 1));
            }
            return;
        }

        if (e.key === 'ArrowUp') {
            e.preventDefault();
            e.stopPropagation();
            if (!isOpen) {
                openEnhancedSectionSelect();
            } else if (options.length) {
                setEnhancedSectionActiveIndex(Math.max(enhancedSectionActiveIndex - 1, 0));
            }
            return;
        }

        if (e.key === 'Home') {
            e.preventDefault();
            e.stopPropagation();
            if (!isOpen) {
                openEnhancedSectionSelect(0);
            } else {
                setEnhancedSectionActiveIndex(0);
            }
            return;
        }

        if (e.key === 'End') {
            e.preventDefault();
            e.stopPropagation();
            const lastIdx = Math.max(0, options.length - 1);
            if (!isOpen) {
                openEnhancedSectionSelect(lastIdx);
            } else {
                setEnhancedSectionActiveIndex(lastIdx);
            }
            return;
        }

        if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            e.stopPropagation();
            if (isOpen) {
                const idxToCommit = enhancedSectionActiveIndex >= 0
                    ? enhancedSectionActiveIndex
                    : Math.max(0, nativeSelect.selectedIndex);
                commitEnhancedSectionOption(idxToCommit);
            } else {
                openEnhancedSectionSelect();
            }
            return;
        }

        if (e.key === 'Escape' && isOpen) {
            e.preventDefault();
            e.stopPropagation();
            closeEnhancedSectionSelect({ restoreFocus: true });
        }
    });

    const wrapEl = getEnhancedSectionWrap(enhancedRoot);
    if (wrapEl) {
        wrapEl.addEventListener('focusout', (e) => {
            if (!isEnhancedSectionSelectOpen()) {
                return;
            }
            const nextFocused = e.relatedTarget;
            const currentList = getEnhancedSectionListbox();
            if (
                nextFocused instanceof Node &&
                (wrapEl.contains(nextFocused) || (currentList && currentList.contains(nextFocused)))
            ) {
                return;
            }
            closeEnhancedSectionSelect({ restoreFocus: false });
        });
    }

    document.addEventListener('click', (e) => {
        if (!isEnhancedSectionSelectOpen() || !(e.target instanceof Node)) {
            return;
        }
        const wrap = getEnhancedSectionWrap(enhancedRoot);
        const currentList = getEnhancedSectionListbox();
        const insideWrap = wrap && wrap.contains(e.target);
        const insideRoot = enhancedRoot.contains(e.target);
        const insideList = currentList && currentList.contains(e.target);
        if (!insideWrap && !insideRoot && !insideList) {
            closeEnhancedSectionSelect({ restoreFocus: false });
        }
    });

    nativeSelect.addEventListener('change', () => {
        const current = nativeSelect.options[nativeSelect.selectedIndex];
        const currentList = getEnhancedSectionListbox();
        if (current) {
            valueEl.textContent = current.textContent;
            if (currentList) {
                currentList.querySelectorAll('.select-enhanced__option').forEach(el => {
                    el.setAttribute('aria-selected', String(el.getAttribute('data-value') === current.value));
                });
            }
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

    const practiceHideLengthToggle = document.getElementById(ELEMENT_ID_PRACTICE_HIDE_LENGTH_TOGGLE);
    if (practiceHideLengthToggle) {
        practiceHideLengthToggle.checked = Boolean(appSettings.practiceHideLengthCue);
        practiceHideLengthToggle.addEventListener('change', (event) => {
            appSettings.practiceHideLengthCue = Boolean(event.target.checked);
            saveAppSettings();
            applyLengthCueHidingToActiveScreen();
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

function isExamExitConfirmationRequired() {
    const examScreen = document.getElementById('exam-screen');
    return Boolean(
        examScreen &&
        examScreen.classList.contains('active') &&
        examAnsweredCount > 0 &&
        currentQuestionIndex < currentQuestions.length
    );
}

function promptExamExitConfirmation() {
    showToast('Завершить экзамен и выйти в меню?', {
        dismissible: true,
        timeout: 0,
        actions: [
            {
                label: 'Остаться',
                variant: 'secondary'
            },
            {
                label: 'Выйти',
                variant: 'danger',
                onClick: () => {
                    examAnsweredCount = 0;
                    navigateToHomeScreen();
                }
            }
        ]
    });
}

// Инициализация обработчиков событий
function initializeApp() {
    console.log('Инициализация обработчиков событий...');
    populateExamSelector();
    initializeExamSwitcher();
    initializeSettingsControls();

    // Изначально гарантируем inert и aria-hidden на закрытом модальном окне подсказок
    const initialShortcutPanel = document.getElementById(SHORTCUT_HELP_PANEL_ID);
    if (initialShortcutPanel) {
        initialShortcutPanel.classList.remove('shortcut-help--open');
        initialShortcutPanel.setAttribute('aria-hidden', 'true');
        initialShortcutPanel.inert = true;
    }

    // Обработчики для режимов
    document.querySelectorAll('.mode-card').forEach(card => {
        card.addEventListener('click', (e) => {
            e.preventDefault();
            if (card.disabled) {
                return;
            }
            const mode = e.currentTarget.dataset.mode;
            console.log('Выбран режим:', mode);
            startMode(mode);
        });
    });

    // Кнопки возврата в меню
    const backButtons = [
        'back-from-study',
        'back-from-practice',
        'back-from-errors',
        'back-from-review',
        'back-from-no-errors',
        'back-from-no-reviewed'
    ];

    backButtons.forEach(buttonId => {
        const button = document.getElementById(buttonId);
        if (button) {
            button.addEventListener('click', (e) => {
                e.preventDefault();
                navigateToHomeScreen();
            });
        }
    });

    const examBackBtn = document.getElementById('back-from-exam');
    if (examBackBtn) {
        examBackBtn.addEventListener('click', (e) => {
            e.preventDefault();
            if (isExamExitConfirmationRequired()) {
                promptExamExitConfirmation();
                return;
            }
            navigateToHomeScreen();
        });
    }

    const tasksBackBtn = document.getElementById('back-from-tasks');
    if (tasksBackBtn) {
        tasksBackBtn.addEventListener('click', (e) => {
            e.preventDefault();
            exitTasksFormulasHub();
        });
    }

    document.querySelectorAll('[data-task-mode]').forEach((button) => {
        button.addEventListener('click', (e) => {
            e.preventDefault();
            if (button.disabled) {
                return;
            }
            const targetMode = button.getAttribute('data-task-mode');
            if (!targetMode) {
                return;
            }
            startMode(targetMode, { scopeOverride: QUESTION_SCOPE_TASKS_FORMULAS });
        });
    });

    // Контролы режима Учёба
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

    // Контролы режима Тренировка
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

    const practiceGuessed = document.getElementById('practice-guessed');
    if (practiceGuessed) {
        practiceGuessed.addEventListener('click', (e) => {
            e.preventDefault();
            markAsGuessed();
        });
    }

    // Контролы режима Исправление ошибок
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

    const errorsGuessed = document.getElementById('errors-guessed');
    if (errorsGuessed) {
        errorsGuessed.addEventListener('click', (e) => {
            e.preventDefault();
            markAsGuessed();
        });
    }

    // Контролы режима Повторение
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

    // Контролы режима Экзамен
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
    const examGuessed = document.getElementById('exam-guessed');
    if (examGuessed) {
        examGuessed.addEventListener('click', (e) => {
            e.preventDefault();
            markAsGuessed();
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

    // Повтор загрузки данных после ошибки
    const retryLoadBtn = document.getElementById('retry-load');
    if (retryLoadBtn) {
        retryLoadBtn.addEventListener('click', (e) => {
            e.preventDefault();
            console.log('Повторная загрузка данных экзамена:', currentExamId);
            loadQuestionsData(currentExamId);
        });
    }

    // Переключатель и закрытие сайдбара
    const sidebarToggleButton = document.getElementById(ELEMENT_ID_SIDEBAR_TOGGLE);
    if (sidebarToggleButton) {
        sidebarToggleButton.addEventListener('click', () => {
            setSidebarCollapsed(!isSidebarCollapsed(), { persist: true, manageFocus: true });
        });
    }

    const sidebarCloseButton = document.getElementById('sidebar-close');
    if (sidebarCloseButton) {
        sidebarCloseButton.addEventListener('click', () => {
            setSidebarCollapsed(true, { persist: !isMobileViewport(), manageFocus: true });
        });
    }

    const sidebarBackdrop = document.getElementById('sidebar-backdrop');
    if (sidebarBackdrop) {
        sidebarBackdrop.addEventListener('click', () => {
            if (!isSidebarCollapsed()) {
                setSidebarCollapsed(true, { persist: false, manageFocus: true });
            }
        });
    }

    // Селектор разделов (в сайдбаре)
    const sectionSelect = document.getElementById(ELEMENT_ID_SECTION_SELECT_SIDEBAR);
    if (sectionSelect) {
        sectionSelect.addEventListener('change', (e) => {
            currentSection = e.target.value;
            console.log('Выбран раздел:', currentSection);
            updateExamHeaderContext();
            updateMainStats();

            const activeScreen = document.querySelector('.screen.active');
            const activeScreenId = activeScreen ? activeScreen.id : 'main-menu';
            const isActiveModeScreen = activeScreenId !== 'main-menu' && activeScreenId !== 'tasks-formulas-screen';

            if (isActiveModeScreen && currentMode && !scopeIgnoresSection(currentQuestionScope)) {
                const modeToRestart = currentMode;
                showToast('Выбран другой раздел', {
                    dismissible: true,
                    timeout: 0,
                    actions: [
                        {
                            label: 'Применить сейчас',
                            variant: 'primary',
                            onClick: () => {
                                if (isMobileViewport() && !isSidebarCollapsed()) {
                                    setSidebarCollapsed(true, { persist: false, manageFocus: false });
                                }
                                startMode(modeToRestart);
                            }
                        }
                    ]
                });
            }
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

    // Визуальная подсветка .option-item при клавиатурном фокусе на вложенном input
    document.addEventListener('focusin', (event) => {
        const item = event.target instanceof Element ? event.target.closest('.option-item') : null;
        if (item) {
            item.classList.add('is-focused');
        }
    });
    document.addEventListener('focusout', (event) => {
        const item = event.target instanceof Element ? event.target.closest('.option-item') : null;
        if (item) {
            item.classList.remove('is-focused');
        }
    });

    window.addEventListener('resize', () => {
        scheduleEqualizeOptionHeights(120);
    });

    requestAnimationFrame(() => {
        document.documentElement.classList.add('app-ready');
    });

    console.log('Инициализация завершена');
}

function isSidebarCollapsed() {
    const layoutRoot = document.querySelector('.app-layout');
    return Boolean(layoutRoot && layoutRoot.classList.contains('app-layout--sidebar-collapsed'));
}

function setSidebarCollapsed(isCollapsed, { persist = false, manageFocus = false } = {}) {
    const collapsed = Boolean(isCollapsed);
    const mobile = isMobileViewport();
    const layoutRoot = document.querySelector('.app-layout');
    const sidebar = document.getElementById('app-sidebar') || document.querySelector('.sidebar');
    const sidebarToggleButton = document.getElementById(ELEMENT_ID_SIDEBAR_TOGGLE);
    const sidebarBackdrop = document.getElementById('sidebar-backdrop');
    const hadFocusInsideSidebar = Boolean(sidebar && sidebar.contains(document.activeElement));

    if (layoutRoot) {
        layoutRoot.classList.toggle('app-layout--sidebar-collapsed', collapsed);
    }

    document.body.classList.toggle('sidebar-open-mobile', mobile && !collapsed);

    if (sidebar) {
        sidebar.inert = collapsed;
    }

    if (sidebarBackdrop) {
        sidebarBackdrop.setAttribute('aria-hidden', String(!(mobile && !collapsed)));
    }

    if (sidebarToggleButton) {
        updateSidebarToggleButtonState(sidebarToggleButton, collapsed);
    }

    if (persist && !mobile) {
        safeWriteLocalStorage(LOCAL_STORAGE_SIDEBAR_COLLAPSED_KEY, String(collapsed));
    }

    if (manageFocus) {
        if (mobile) {
            if (!collapsed) {
                const closeBtn = document.getElementById('sidebar-close');
                if (closeBtn) {
                    closeBtn.focus();
                }
            } else if (sidebarToggleButton) {
                sidebarToggleButton.focus();
            }
        } else if (collapsed && hadFocusInsideSidebar && sidebarToggleButton) {
            sidebarToggleButton.focus();
        }
    }

    scheduleEqualizeOptionHeights(280);
}

function initializeSidebarVisibility() {
    const collapsedFromStorage = safeReadLocalStorage(LOCAL_STORAGE_SIDEBAR_COLLAPSED_KEY);
    const initialCollapsed = isMobileViewport() ? true : collapsedFromStorage === 'true';

    setSidebarCollapsed(initialCollapsed, { persist: false, manageFocus: false });

    if (mobileSidebarMediaQuery) {
        const handleViewportChange = () => {
            if (isMobileViewport()) {
                setSidebarCollapsed(true, { persist: false, manageFocus: false });
            } else {
                const desktopCollapsed = safeReadLocalStorage(LOCAL_STORAGE_SIDEBAR_COLLAPSED_KEY) === 'true';
                setSidebarCollapsed(desktopCollapsed, { persist: false, manageFocus: false });
            }
        };

        if (typeof mobileSidebarMediaQuery.addEventListener === 'function') {
            mobileSidebarMediaQuery.addEventListener('change', handleViewportChange);
        } else if (typeof mobileSidebarMediaQuery.addListener === 'function') {
            mobileSidebarMediaQuery.addListener(handleViewportChange);
        }
    }
}

function updateSidebarToggleButtonState(buttonEl, isCollapsed) {
    buttonEl.setAttribute('aria-expanded', String(!isCollapsed));
    buttonEl.removeAttribute('aria-pressed');
    buttonEl.removeAttribute('aria-label');

    const iconUse = document.querySelector('#sidebar-toggle-icon use');
    if (iconUse) {
        iconUse.setAttribute(
            'href',
            isCollapsed ? '#icon-layout-sidebar-left-expand' : '#icon-layout-sidebar-left-collapse'
        );
    }

    const labelEl = document.getElementById('sidebar-toggle-label');
    if (labelEl) {
        labelEl.textContent = isCollapsed ? 'Показать панель' : 'Скрыть панель';
    }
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
let lastFocusedHeading = null;
function focusScreenHeading(screenId) {
    if (isMobileViewport() && !isSidebarCollapsed()) {
        return;
    }

    if (lastFocusedHeading && document.body.contains(lastFocusedHeading)) {
        lastFocusedHeading.removeAttribute('tabindex');
    }

    const screen = document.getElementById(screenId);
    if (!screen) {
        lastFocusedHeading = null;
        return;
    }

    let heading = null;
    const screenHeader = screen.querySelector('.screen-header');
    if (screenHeader && !screenHeader.classList.contains('hidden')) {
        heading = screenHeader.querySelector('h2');
    } else {
        const appHeading = screen.querySelector('.app-header h1');
        if (appHeading && !appHeading.closest('.hidden')) {
            heading = appHeading;
        } else {
            const messageHeadings = screen.querySelectorAll('.message-card h3');
            for (const candidate of messageHeadings) {
                if (!candidate.closest('.hidden')) {
                    heading = candidate;
                    break;
                }
            }
        }
    }

    if (heading) {
        heading.setAttribute('tabindex', '-1');
        heading.focus();
        lastFocusedHeading = heading;
    } else {
        lastFocusedHeading = null;
    }
}

function dismissTopToast() {
    while (activeDismissibleToasts.length > 0) {
        const entry = activeDismissibleToasts[activeDismissibleToasts.length - 1];
        if (entry && entry.element && document.body.contains(entry.element)) {
            entry.close();
            return true;
        }
        activeDismissibleToasts.pop();
    }
    return false;
}

function resolveToastActionClassName(variant, explicitClassName) {
    if (explicitClassName) {
        return explicitClassName;
    }
    if (variant === 'primary') {
        return 'toast__btn toast__btn--primary';
    }
    if (variant === 'danger') {
        return 'toast__btn toast__btn--danger';
    }
    return 'toast__btn';
}

// Тосты для уведомлений
function showToast(message, { actions = [], timeout = 2500, dismissible = false } = {}) {
    const root = document.getElementById('toast-root');
    if (!root) {
        console.warn('Toast root not found');
        return;
    }

    const toastElement = document.createElement('div');
    toastElement.className = 'toast';
    if (dismissible) {
        toastElement.classList.add('toast--dismissible');
    }

    const messageEl = document.createElement('div');
    messageEl.className = 'toast__message';
    messageEl.textContent = String(message ?? '');
    toastElement.appendChild(messageEl);

    let actionsContainer = null;
    if (actions.length) {
        actionsContainer = document.createElement('div');
        actionsContainer.className = 'toast__actions';
        toastElement.appendChild(actionsContainer);
    }

    root.appendChild(toastElement);

    let outsideHandler = null;
    let outsideRegisterTimer = null;
    let autoHideTimer = null;
    let toastEntry = null;

    const cleanup = () => {
        if (outsideRegisterTimer) {
            clearTimeout(outsideRegisterTimer);
            outsideRegisterTimer = null;
        }
        if (autoHideTimer) {
            clearTimeout(autoHideTimer);
            autoHideTimer = null;
        }
        if (outsideHandler) {
            document.removeEventListener('click', outsideHandler, true);
            outsideHandler = null;
        }
        if (toastEntry) {
            const idx = activeDismissibleToasts.indexOf(toastEntry);
            if (idx !== -1) {
                activeDismissibleToasts.splice(idx, 1);
            }
            toastEntry = null;
        }
    };

    const closeToast = () => {
        if (root.contains(toastElement)) {
            root.removeChild(toastElement);
        }
        cleanup();
    };

    if (dismissible) {
        const closeBtn = document.createElement('button');
        closeBtn.className = 'toast__close';
        closeBtn.type = 'button';
        closeBtn.setAttribute('aria-label', 'Закрыть');
        closeBtn.innerHTML = '<svg class="icon" aria-hidden="true"><use href="#icon-x"></use></svg>';
        closeBtn.addEventListener('click', (event) => {
            event.stopPropagation();
            closeToast();
        });
        toastElement.appendChild(closeBtn);

        toastEntry = { element: toastElement, close: closeToast };
        activeDismissibleToasts.push(toastEntry);

        outsideHandler = (event) => {
            if (event.target instanceof Node && !toastElement.contains(event.target)) {
                closeToast();
            }
        };
        outsideRegisterTimer = setTimeout(() => {
            outsideRegisterTimer = null;
            if (outsideHandler) {
                document.addEventListener('click', outsideHandler, true);
            }
        }, 0);
    }

    if (actionsContainer && actions.length) {
        actions.forEach(({ label, onClick, variant = 'secondary', className = '' }) => {
            const button = document.createElement('button');
            button.type = 'button';
            button.className = resolveToastActionClassName(variant, className);
            button.textContent = label;
            button.addEventListener('click', () => {
                try {
                    if (typeof onClick === 'function') {
                        onClick();
                    }
                } finally {
                    closeToast();
                }
            });
            actionsContainer.appendChild(button);
        });
    }

    if (!actions.length && timeout > 0) {
        autoHideTimer = setTimeout(() => {
            closeToast();
        }, timeout);
    }
}

function isTypingContext(target) {
    if (!target || !(target instanceof Element)) {
        return false;
    }
    if (target.isContentEditable) {
        return true;
    }
    const tag = target.tagName ? target.tagName.toUpperCase() : '';
    if (tag === 'TEXTAREA' || tag === 'SELECT') {
        return true;
    }
    if (tag === 'INPUT') {
        const type = String(target.getAttribute('type') || 'text').toLowerCase();
        return !['radio', 'checkbox', 'button', 'submit', 'reset'].includes(type);
    }
    return false;
}

function isSpaceProtectedControlFocused() {
    const el = document.activeElement;
    if (!el || !(el instanceof Element)) {
        return false;
    }
    return Boolean(
        el.closest('button, a[href], [role="button"], [role="combobox"], [role="option"], summary, input[type="checkbox"], input[type="radio"]')
    );
}

function isEnterProtectedControlFocused() {
    const el = document.activeElement;
    if (!el || !(el instanceof Element)) {
        return false;
    }
    return Boolean(
        el.closest('button, a[href], [role="button"], [role="combobox"], [role="option"], summary')
    );
}

function isElementVisible(el) {
    return Boolean(el && !el.classList.contains('hidden') && !el.disabled && el.offsetParent !== null);
}

// Глобальные горячие клавиши (независимо от раскладки клавиатуры)
document.addEventListener('keydown', (event) => {
    if (event.ctrlKey || event.altKey || event.metaKey) {
        return;
    }

    if (isTypingContext(event.target) || isTypingContext(document.activeElement)) {
        return;
    }

    // Ловушка фокуса внутри открытой справки по горячим клавишам
    if (shortcutHelpVisible && event.key === 'Tab') {
        const panel = document.getElementById(SHORTCUT_HELP_PANEL_ID);
        const focusables = getFocusableElements(panel);
        if (!focusables.length) {
            event.preventDefault();
            return;
        }
        const first = focusables[0];
        const last = focusables[focusables.length - 1];
        if (event.shiftKey) {
            if (document.activeElement === first || !panel.contains(document.activeElement)) {
                event.preventDefault();
                last.focus();
            }
        } else if (document.activeElement === last || !panel.contains(document.activeElement)) {
            event.preventDefault();
            first.focus();
        }
        return;
    }

    // При открытом выпадающем списке разделов не пропускаем фоновые горячие клавиши (кроме Escape)
    if (isEnhancedSectionSelectOpen() && event.key !== 'Escape') {
        return;
    }

    // Справка по горячим клавишам (? на RU и EN раскладках)
    if (event.key === '?' || (event.code === 'Slash' && event.shiftKey)) {
        event.preventDefault();
        toggleShortcutHelp();
        return;
    }

    // Цепочка приоритетов Escape
    if (event.key === 'Escape') {
        // 1. Закрыть модальное окно горячих клавиш
        if (shortcutHelpVisible) {
            event.preventDefault();
            setShortcutHelpVisibility(false);
            return;
        }

        // 2. Закрыть выпадающий список разделов
        if (isEnhancedSectionSelectOpen()) {
            event.preventDefault();
            closeEnhancedSectionSelect({ restoreFocus: true });
            return;
        }

        // 3. Закрыть активный закрываемый тост, оставаясь на текущем экране
        if (dismissTopToast()) {
            event.preventDefault();
            return;
        }

        // 4. Закрыть мобильную боковую панель
        if (isMobileViewport() && !isSidebarCollapsed()) {
            event.preventDefault();
            setSidebarCollapsed(true, { persist: false, manageFocus: true });
            return;
        }

        // 5. Выход из хаба «Задачи и формулы»
        const tasksScreen = document.getElementById('tasks-formulas-screen');
        if (tasksScreen && tasksScreen.classList.contains('active')) {
            event.preventDefault();
            exitTasksFormulasHub();
            return;
        }

        // 6. Подтверждение выхода из незавершённого экзамена
        if (isExamExitConfirmationRequired()) {
            event.preventDefault();
            promptExamExitConfirmation();
            return;
        }

        // 7. Возврат в главное меню с любого внутреннего экрана
        if (!document.getElementById('main-menu')?.classList.contains('active')) {
            event.preventDefault();
            navigateToHomeScreen();
            return;
        }
        return;
    }

    if (shortcutHelpVisible || (isMobileViewport() && !isSidebarCollapsed())) {
        return;
    }

    // Стрелки влево/вправо в режиме Учёба
    if (currentMode === 'study' && (event.code === 'ArrowRight' || event.code === 'ArrowLeft')) {
        const studyScreen = document.getElementById('study-screen');
        if (studyScreen && studyScreen.classList.contains('active')) {
            event.preventDefault();
            if (event.code === 'ArrowRight') {
                nextStudyQuestion();
            } else {
                previousStudyQuestion();
            }
            return;
        }
    }

    // Выбор варианта ответа цифрами 1..9
    if (!event.shiftKey) {
        let pressedDigit = null;
        if (/^Digit[1-9]$/.test(event.code)) {
            pressedDigit = Number(event.code.slice(5));
        } else if (/^Numpad[1-9]$/.test(event.code)) {
            pressedDigit = Number(event.code.slice(6));
        }
        if (pressedDigit !== null) {
            const list = document.querySelector('.screen.active .options-container');
            const item = list ? list.querySelectorAll('.option-item')[pressedDigit - 1] : null;
            const input = item ? item.querySelector('input') : null;
            if (item && input && !input.disabled) {
                event.preventDefault();
                item.click();
                return;
            }
        }
    }

    // Пробел: раскрыть ответ билета в Повторении (не перехватываем на интерактивных элементах)
    if (event.code === 'Space') {
        if (event.repeat || isSpaceProtectedControlFocused()) {
            return;
        }
        const revealBtn = document.querySelector('.screen.active .ticket-reveal-btn');
        if (isElementVisible(revealBtn)) {
            event.preventDefault();
            revealBtn.click();
            return;
        }
        return;
    }

    // Enter: отправка ответа или переход далее (разрешаем отправку при фокусе на radio/checkbox)
    if (event.code === 'Enter' || event.code === 'NumpadEnter') {
        if (event.repeat || isEnterProtectedControlFocused()) {
            return;
        }
        const submitCandidates = document.querySelectorAll(
            '.screen.active #practice-submit, ' +
            '.screen.active #errors-submit, ' +
            '.screen.active #exam-submit'
        );
        const submitButton = Array.from(submitCandidates).find(isElementVisible);
        if (submitButton) {
            event.preventDefault();
            submitButton.click();
            return;
        }

        const nextCandidates = document.querySelectorAll(
            '.screen.active #study-next, ' +
            '.screen.active #practice-next, ' +
            '.screen.active #errors-next, ' +
            '.screen.active #review-know, ' +
            '.screen.active #exam-next'
        );
        const nextButton = Array.from(nextCandidates).find(isElementVisible);
        if (nextButton) {
            event.preventDefault();
            nextButton.click();
            return;
        }
        return;
    }

    if (event.shiftKey) {
        return;
    }

    if (event.code === 'KeyN') {
        if (event.repeat) {
            return;
        }
        const nextCandidates = document.querySelectorAll(
            '.screen.active #study-next, ' +
            '.screen.active #practice-next, ' +
            '.screen.active #errors-next, ' +
            '.screen.active #review-know, ' +
            '.screen.active #exam-next'
        );
        const nextButton = Array.from(nextCandidates).find(isElementVisible);
        if (nextButton) {
            event.preventDefault();
            nextButton.click();
        }
        return;
    }

    if (event.code === 'KeyD') {
        const markDifficultBtn = document.querySelector('.screen.active #mark-difficult');
        if (isElementVisible(markDifficultBtn)) {
            event.preventDefault();
            markDifficultBtn.click();
        }
        return;
    }

    if (event.code === 'KeyG') {
        const guessedBtn = document.querySelector('.screen.active [id$="-guessed"]');
        if (isElementVisible(guessedBtn)) {
            event.preventDefault();
            guessedBtn.click();
        }
        return;
    }

    if (event.code === 'KeyM') {
        const mainMenu = document.getElementById('main-menu');
        if (!mainMenu || !mainMenu.classList.contains('active')) {
            event.preventDefault();
            if (isExamExitConfirmationRequired()) {
                promptExamExitConfirmation();
            } else {
                handleMainMenuShortcut();
            }
        }
        return;
    }

    // Однобуквенные запуски режимов: строго на главном меню или в хабе «Задачи и формулы»
    const activeScreen = document.querySelector('.screen.active');
    const activeScreenId = activeScreen ? activeScreen.id : '';

    if (activeScreenId === 'main-menu') {
        const mainMenuModeByCode = {
            KeyS: { mode: 'study', buttonId: 'study-mode' },
            KeyP: { mode: 'practice', buttonId: 'practice-mode' },
            KeyE: { mode: 'exam', buttonId: 'exam-mode' },
            KeyR: { mode: 'review', buttonId: 'review-mode' },
            KeyO: { mode: 'errors', buttonId: 'errors-mode' },
            KeyT: { mode: QUESTION_SCOPE_TASKS_FORMULAS, buttonId: 'tasks-formulas-mode' }
        };
        const target = mainMenuModeByCode[event.code];
        if (target) {
            const btn = document.getElementById(target.buttonId);
            if (isElementVisible(btn)) {
                event.preventDefault();
                startMode(target.mode);
            }
        }
        return;
    }

    if (activeScreenId === 'tasks-formulas-screen') {
        const tasksModeByCode = {
            KeyS: 'study',
            KeyP: 'practice',
            KeyE: 'exam'
        };
        const targetMode = tasksModeByCode[event.code];
        if (targetMode) {
            const btn = document.querySelector(`#tasks-formulas-screen [data-task-mode="${targetMode}"]`);
            if (isElementVisible(btn)) {
                event.preventDefault();
                startMode(targetMode, { scopeOverride: QUESTION_SCOPE_TASKS_FORMULAS });
            }
        }
    }
});

function applyEffectiveScope(scopeCtx) {
    if (!scopeCtx) return;
    if (scopeCtx.scopeOverride && scopeCtx.scopeOverride !== currentQuestionScope) {
        setQuestionScope(scopeCtx.scopeOverride);
    }
    if (scopeCtx.effectiveScope) {
        lastUsedQuestionScope = scopeCtx.effectiveScope;
    }
}

// Запуск режима (проверка пула выполняется до изменения активного состояния)
function startMode(mode, { scopeOverride = null } = {}) {
    console.log('Запуск режима:', mode, scopeOverride ? `(scope: ${scopeOverride})` : '');

    if (mode === QUESTION_SCOPE_TASKS_FORMULAS) {
        startTasksFormulasHub();
        return;
    }

    if (mode === 'anti-bias') {
        startAntiBiasMode();
        return;
    }

    const sectionSelectEl = document.getElementById(ELEMENT_ID_SECTION_SELECT_SIDEBAR);
    currentSection = sectionSelectEl ? (sectionSelectEl.value || '') : '';

    const effectiveScope = scopeOverride || currentQuestionScope || QUESTION_SCOPE_DEFAULT;
    const ignoreSection = scopeIgnoresSection(effectiveScope);

    let filteredQuestions = ignoreSection
        ? [...questionsData]
        : (currentSection
            ? questionsData.filter(q => q.section === currentSection)
            : [...questionsData]);

    filteredQuestions = applyQuestionScope(filteredQuestions, effectiveScope);
    const scopeCtx = { effectiveScope, scopeOverride };

    console.log('Отфильтровано вопросов:', filteredQuestions.length, 'для области', effectiveScope);

    switch (mode) {
        case 'study':
            startStudyMode(filteredQuestions, scopeCtx);
            break;
        case 'practice':
            startPracticeMode(filteredQuestions, scopeCtx);
            break;
        case 'errors':
            startErrorsMode(filteredQuestions, scopeCtx);
            break;
        case 'review':
            startReviewMode(filteredQuestions, scopeCtx);
            break;
        case 'difficult':
            startDifficultMode(filteredQuestions, scopeCtx);
            break;
        case 'exam':
            startExamMode(filteredQuestions, scopeCtx);
            break;
        default:
            console.error('Неизвестный режим:', mode);
    }
}

function startTasksFormulasHub() {
    const hasData = Boolean(questionsData.length);
    const tasksCount = getTasksFormulasQuestions().length;
    setQuestionScope(QUESTION_SCOPE_TASKS_FORMULAS);
    currentMode = QUESTION_SCOPE_TASKS_FORMULAS;
    if (!hasData) {
        showToast('Данные ещё загружаются, попробуйте позже.');
    } else if (!tasksCount) {
        showToast('В источнике нет задач и формул. Проверьте обновления данных.');
    }
    showScreen('tasks-formulas-screen');
    const scopeLabelEl = document.getElementById('tasks-scope-label');
    if (scopeLabelEl) {
        scopeLabelEl.textContent = 'Весь экзамен';
    }
    updateTasksFormulasStats();
}

function exitTasksFormulasHub() {
    currentMode = '';
    setQuestionScope(QUESTION_SCOPE_DEFAULT);
    showScreen('main-menu');
    updateMainStats();
}

function restoreAntiBiasExamIfNeeded() {
    clearAntiBiasWaitTimers();
    if (!antiBiasPreviousExamId) {
        return false;
    }
    const prevId = antiBiasPreviousExamId;
    antiBiasPreviousExamId = null;
    if (currentExamId === 'cv-exam-anti-bias' && prevId !== 'cv-exam-anti-bias') {
        switchExam(prevId);
        return true;
    }
    return false;
}

function navigateToHomeScreen() {
    examAnsweredCount = 0;

    if (currentQuestionScope === QUESTION_SCOPE_TASKS_FORMULAS) {
        currentMode = QUESTION_SCOPE_TASKS_FORMULAS;
        showScreen('tasks-formulas-screen');
        updateTasksFormulasStats();
        return;
    }

    currentMode = '';
    if (!restoreAntiBiasExamIfNeeded()) {
        showScreen('main-menu');
        updateMainStats();
    }
}

function handleMainMenuShortcut() {
    examAnsweredCount = 0;

    if (currentQuestionScope === QUESTION_SCOPE_TASKS_FORMULAS) {
        const tasksScreen = document.getElementById('tasks-formulas-screen');
        if (tasksScreen && tasksScreen.classList.contains('active')) {
            exitTasksFormulasHub();
        } else {
            currentMode = QUESTION_SCOPE_TASKS_FORMULAS;
            showScreen('tasks-formulas-screen');
            updateTasksFormulasStats();
        }
        return;
    }

    currentMode = '';
    if (!restoreAntiBiasExamIfNeeded()) {
        showScreen('main-menu');
        updateMainStats();
    }
}

function getEmptyQuestionPoolMessage({ requireVariants = false, scope = lastUsedQuestionScope } = {}) {
    const sectionMessage = 'Нет доступных вопросов в выбранном разделе.';
    const genericMessage = 'Нет доступных вопросов для этого режима.';

    if (scope === QUESTION_SCOPE_TASKS_FORMULAS) {
        return requireVariants
            ? 'В подборке задач и формул нет вопросов с вариантами ответов. Попробуйте режим «Учёба» или отключите фильтр.'
            : 'Нет задач и формул, подходящих под текущий фильтр.';
    }

    if (requireVariants) {
        if (questionsData.length > 0 && questionsData.every(q => q.isTicket)) {
            return 'В наборе билетов нет вариантов ответа. Используйте «Учёбу» и «Повторение» или переключитесь на набор «Строительные материалы (тесты)».';
        }
        return currentSection
            ? 'В выбранном разделе нет вопросов с вариантами ответов. Попробуйте другой раздел или режим.'
            : 'Нет вопросов с вариантами ответов для этого режима.';
    }

    return currentSection ? sectionMessage : genericMessage;
}

// Общий рендер интерактивных вариантов ответов (Тренировка, Экзамен, Ошибки)
function renderInteractiveOptions(container, question, inputName) {
    container.innerHTML = '';
    container.classList.remove('options-container--revealed');
    currentShuffledOptions = buildShuffledOptionsForQuestion(question);
    applyLengthCueHiding(container);

    if (question.type === 'single_choice') {
        currentShuffledOptions.forEach(({ optionText, originalIndex }) => {
            const optionLabel = document.createElement('label');
            optionLabel.className = 'option-item';
            optionLabel.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

            const radio = document.createElement('input');
            radio.type = 'radio';
            radio.name = inputName;
            radio.value = String(originalIndex);
            radio.className = 'option-radio';

            const textSpan = document.createElement('span');
            textSpan.className = 'option-text';
            textSpan.textContent = optionText;

            optionLabel.append(radio, textSpan);

            const applySingleSelection = () => {
                if (radio.disabled) {
                    return;
                }
                selectedAnswer = originalIndex;
                container.querySelectorAll('.option-item').forEach(item => {
                    item.classList.remove('selected');
                });
                optionLabel.classList.add('selected');
            };

            radio.addEventListener('change', () => {
                if (radio.disabled) {
                    return;
                }
                if (radio.checked) {
                    applySingleSelection();
                }
            });

            optionLabel.addEventListener('click', (event) => {
                if (radio.disabled) {
                    event.preventDefault();
                    return;
                }
                if (event.target !== radio) {
                    radio.checked = true;
                }
                applySingleSelection();
            });

            container.appendChild(optionLabel);
        });
    } else if (question.type === 'multi_choice') {
        currentShuffledOptions.forEach(({ optionText, originalIndex }) => {
            const optionLabel = document.createElement('label');
            optionLabel.className = 'option-item option-item--checkbox';
            optionLabel.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

            const checkbox = document.createElement('input');
            checkbox.type = 'checkbox';
            checkbox.name = inputName;
            checkbox.value = String(originalIndex);
            checkbox.className = 'option-checkbox';

            const textSpan = document.createElement('span');
            textSpan.className = 'option-text';
            textSpan.textContent = optionText;

            optionLabel.append(checkbox, textSpan);

            const syncCheckboxSelection = () => {
                if (checkbox.checked) {
                    selectedAnswersMulti.add(originalIndex);
                    optionLabel.classList.add('selected');
                } else {
                    selectedAnswersMulti.delete(originalIndex);
                    optionLabel.classList.remove('selected');
                }
            };

            checkbox.addEventListener('change', () => {
                if (checkbox.disabled) {
                    return;
                }
                syncCheckboxSelection();
            });

            optionLabel.addEventListener('click', (event) => {
                if (checkbox.disabled) {
                    event.preventDefault();
                }
            });

            container.appendChild(optionLabel);
        });
    } else {
        const info = document.createElement('div');
        info.className = 'practice-unsupported';
        info.textContent = 'Этот тип вопроса пока доступен только в режиме изучения.';
        container.appendChild(info);
    }
}

// Общий рендер вариантов только для чтения (Учёба и Повторение)
function renderReadOnlyOptionItem(optionText, originalIndex, score, isCorrect, showScore) {
    const optionDiv = document.createElement('div');
    optionDiv.className = `option-item${isCorrect ? ' study-correct' : ''}`;
    optionDiv.setAttribute(DATA_ATTR_OPTION_ORIGINAL_INDEX, String(originalIndex));

    const textSpan = document.createElement('span');
    textSpan.className = 'option-text';
    textSpan.textContent = optionText;

    if (showScore && Number.isFinite(score)) {
        const scoreSpan = document.createElement('span');
        scoreSpan.className = 'option-score';
        scoreSpan.textContent = ` (${score})`;
        textSpan.appendChild(scoreSpan);
    }

    optionDiv.appendChild(textSpan);
    return optionDiv;
}

// РЕЖИМ УЧЁБА
function startStudyMode(questions, scopeCtx) {
    const pool = Array.isArray(questions) ? questions : [];
    console.log('Старт режима Учёба с', pool.length, 'вопросами');

    if (pool.length === 0) {
        showToast(getEmptyQuestionPoolMessage({ scope: scopeCtx?.effectiveScope }));
        return;
    }

    applyEffectiveScope(scopeCtx);
    currentMode = 'study';
    currentQuestions = [...pool];
    currentQuestionIndex = 0;

    showScreen('study-screen');
    displayStudyQuestion();
}

function getStudyAnswerSummaryValues(question) {
    if (!question || question.isTicket) {
        return [];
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
                return options[normalizedIndex - 1] || null;
            })
            .filter(Boolean);
    } else if (question.type === 'text') {
        values = Array.isArray(question.acceptedAnswers)
            ? question.acceptedAnswers.filter(Boolean)
            : [];
    }

    return Array.from(new Set(values.map((value) => String(value).trim()).filter(Boolean)));
}

function normalizeForComparison(text) {
    return String(text || '')
        .replace(/^(?:Правильный ответ|Правильные ответы|Допустимые формулировки ответа):\s*/i, '')
        .replace(/^[•\-*]\s*/gm, '')
        .replace(/\s+/g, ' ')
        .trim()
        .toLowerCase();
}

function shouldShowStudyExplanation(question, explanationText, summaryValues) {
    const trimmed = String(explanationText || '').trim();
    if (!trimmed || question.isTicket) {
        return false;
    }

    if (question.customExplanation) {
        const summaryJoined = summaryValues.join(', ');
        if (summaryJoined && normalizeForComparison(trimmed) === normalizeForComparison(summaryJoined)) {
            return false;
        }
        return true;
    }

    if (question.type === 'single_choice' && hasNonBinaryWeights(question)) {
        return true;
    }

    // Для обычных тестов, текстовых ответов, упорядочивания и соответствий
    // автогенерируемое пояснение дублирует сводку ответа и список вариантов.
    if (
        question.type === 'single_choice' ||
        question.type === 'multi_choice' ||
        question.type === 'text' ||
        question.type === 'ordering' ||
        question.type === 'matching'
    ) {
        return false;
    }

    return true;
}

function updateDifficultButtonState(uid) {
    const difficultBtn = document.getElementById('mark-difficult');
    if (!difficultBtn) {
        return;
    }
    const isDifficult = Boolean(uid && userProgress.difficultQuestions.has(uid));
    difficultBtn.classList.toggle('btn--difficult-active', isDifficult);
    difficultBtn.classList.remove('btn--primary');
    if (!difficultBtn.classList.contains('btn--secondary')) {
        difficultBtn.classList.add('btn--secondary');
    }
    difficultBtn.setAttribute('aria-pressed', String(isDifficult));
    setButtonLabelWithIcon(
        difficultBtn,
        isDifficult ? 'В сложных' : 'Сложный вопрос',
        isDifficult ? 'icon-star-filled' : 'icon-star',
        'left'
    );
}

function displayStudyQuestion() {
    if (currentQuestionIndex >= currentQuestions.length || !currentQuestions[currentQuestionIndex]) {
        console.error('Индекс вопроса превышает количество вопросов');
        return;
    }

    const question = currentQuestions[currentQuestionIndex];
    console.log('Отображение вопроса для изучения:', question.id);

    const currentEl = document.getElementById('study-current');
    const totalEl = document.getElementById('study-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;

    renderQuestionPrompt(document.getElementById('study-question'), question);
    renderQuestionMeta(document.getElementById('study-question-meta'), question);
    const summaryValues = renderStudyAnswerSummary(document.getElementById(ELEMENT_ID_STUDY_ANSWER_SUMMARY), question);
    updateStudyNavigationControls();

    const explanationText = buildExplanationForQuestion(question, {
        includeAllWeightedOptions: appSettings.studyShowAllOptions !== false
    });
    const showExplanation = shouldShowStudyExplanation(question, explanationText, summaryValues);

    const studyExplanationBox =
        document.getElementById('study-explanation-container') ||
        document.querySelector('#study-screen .explanation-container');
    if (studyExplanationBox) {
        studyExplanationBox.classList.toggle('hidden', !showExplanation);
    }
    renderMultilineText(document.getElementById('study-explanation'), showExplanation ? explanationText : '');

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

            const showScores = hasNonBinaryWeights(question);
            optionsToRender.forEach(({ optionText, originalIndex, score }) => {
                const isCorrect = correctSet.has(originalIndex);
                container.appendChild(
                    renderReadOnlyOptionItem(optionText, originalIndex, score, isCorrect, showScores)
                );
            });
        } else if (question.type === 'text') {
            const info = document.createElement('div');
            info.className = question.isTicket ? 'study-text-answer study-text-answer--ticket' : 'study-text-answer';
            renderMultilineText(info, explanationText || 'Ответ вводится вручную.');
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

    updateDifficultButtonState(question.uid);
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
        setButtonLabelWithIcon(
            nextButton,
            isLastQuestion ? 'Завершить' : 'Понял',
            isLastQuestion ? 'icon-check' : 'icon-arrow-right',
            'right'
        );
    }
}

function renderStudyAnswerSummary(element, question) {
    const normalizedValues = getStudyAnswerSummaryValues(question);
    if (!element) {
        return normalizedValues;
    }

    if (normalizedValues.length === 0) {
        element.textContent = '';
        element.classList.add('hidden');
        return normalizedValues;
    }

    element.classList.remove('hidden');
    element.innerHTML = '';

    const label = document.createElement('span');
    label.className = 'answer-summary__label';
    label.textContent = normalizedValues.length > 1 ? 'Правильные ответы:' : 'Правильный ответ:';
    element.appendChild(label);

    const value = document.createElement('span');
    value.className = 'answer-summary__value';
    value.textContent = ` ${normalizedValues.join(', ')}`;
    element.appendChild(value);

    return normalizedValues;
}

function nextStudyQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }
    userProgress.studiedQuestions.add(question.uid);
    console.log('Вопрос изучен:', question.id);
    saveProgress();

    currentQuestionIndex++;

    if (currentQuestionIndex >= currentQuestions.length) {
        showToast('Режим изучения завершён.');
        updateMainStats();
        saveProgress();
        navigateToHomeScreen();
        return;
    }

    displayStudyQuestion();
}

function previousStudyQuestion() {
    if (!currentQuestions.length) {
        return;
    }
    if (currentQuestionIndex === 0) {
        showToast('Это первый вопрос.');
        return;
    }

    currentQuestionIndex = Math.max(0, currentQuestionIndex - 1);
    displayStudyQuestion();
}

function markAsDifficult() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }

    if (userProgress.difficultQuestions.has(question.uid)) {
        userProgress.difficultQuestions.delete(question.uid);
        console.log('Вопрос убран из сложных:', question.id);
    } else {
        userProgress.difficultQuestions.add(question.uid);
        console.log('Вопрос отмечен как сложный:', question.id);
    }
    saveProgress();
    updateMainStats();
    updateDifficultButtonState(question.uid);
}

function markAsGuessed() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) return;

    userProgress.guessedQuestions.add(question.uid);
    userProgress.studiedQuestions.delete(question.uid);
    userProgress.correctAnswers.delete(question.uid);
    userProgress.wrongAnswers.delete(question.uid);
    saveProgress();
    updateMainStats();
    console.log('Вопрос отмечен как наугад:', question.id);

    const guessedBtn = document.querySelector('.screen.active [id$="-guessed"]');
    if (guessedBtn) guessedBtn.classList.add('hidden');

    showToast('Отмечено как «наугад». Вопрос добавлен в «Исправление ошибок».');
}

// РЕЖИМ ТРЕНИРОВКА
function startPracticeMode(questions, scopeCtx) {
    const supported = getPracticeSupportedQuestions(Array.isArray(questions) ? questions : []);
    console.log('Старт режима Тренировка с', supported.length, 'поддерживаемыми вопросами');

    if (supported.length === 0) {
        showToast(getEmptyQuestionPoolMessage({ requireVariants: true, scope: scopeCtx?.effectiveScope }));
        return;
    }

    applyEffectiveScope(scopeCtx);
    currentMode = 'practice';

    const sequentialMode = Boolean(appSettings.practiceSequentialOrder);
    currentQuestions = sequentialMode ? [...supported] : shuffleArray([...supported]);
    if (sequentialMode) {
        console.log('Режим последовательных вопросов включён для тренировки');
    }
    currentQuestionIndex = 0;
    currentSessionCorrect = 0;
    currentSessionWrong = 0;
    selectedAnswer = null;
    selectedAnswersMulti = new Set();

    showScreen('practice-screen');
    displayPracticeQuestion();
    updatePracticeStats();
}

function displayPracticeQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }

    selectedAnswer = null;
    selectedAnswersMulti = new Set();
    console.log('Отображение вопроса для тренировки:', question.id);

    const currentEl = document.getElementById('practice-current');
    const totalEl = document.getElementById('practice-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;

    renderQuestionPrompt(document.getElementById('practice-question'), question);
    renderQuestionMeta(document.getElementById('practice-question-meta'), question);

    const explanationContainer = document.getElementById('practice-explanation-container');
    const submitBtn = document.getElementById('practice-submit');
    const nextBtn = document.getElementById('practice-next');

    if (explanationContainer) explanationContainer.classList.add('hidden');
    if (submitBtn) submitBtn.classList.remove('hidden');
    if (nextBtn) {
        nextBtn.classList.add('hidden');
        const isLastQuestion = currentQuestionIndex >= currentQuestions.length - 1;
        setButtonLabelWithIcon(
            nextBtn,
            isLastQuestion ? 'Завершить' : 'Далее',
            isLastQuestion ? 'icon-check' : 'icon-arrow-right',
            'right'
        );
    }
    const guessedBtn = document.getElementById('practice-guessed');
    if (guessedBtn) guessedBtn.classList.add('hidden');

    const container = document.getElementById('practice-options');
    if (container) {
        renderInteractiveOptions(container, question, 'practice-answer');
    }

    updatePracticeProgress(false);
    scrollQuestionTop();
}

function submitPracticeAnswer() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }

    const correctSet = new Set(question.correct_answers || []);
    let isCorrect = false;
    let answered = false;

    if (question.type === 'single_choice') {
        if (selectedAnswer === null) {
            showToast('Пожалуйста, выберите ответ.');
            return;
        }
        answered = true;
        isCorrect = correctSet.has(Number(selectedAnswer));
    } else if (question.type === 'multi_choice') {
        if (!selectedAnswersMulti.size) {
            showToast('Выберите хотя бы один вариант.');
            return;
        }
        answered = true;
        isCorrect = areSetsEqual(
            new Set(Array.from(selectedAnswersMulti, value => Number(value))),
            new Set(Array.from(correctSet, value => Number(value)))
        );
    } else {
        showToast('Этот тип вопроса пока не поддерживается в тренировке.');
        return;
    }

    if (!answered) {
        showToast('Пожалуйста, выберите ответ.');
        return;
    }

    const selectedForBias = question.type === 'single_choice'
        ? [Number(selectedAnswer)]
        : Array.from(selectedAnswersMulti, value => Number(value));
    recordLengthBiasEvent(question, isCorrect, selectedForBias);

    if (isCorrect) {
        currentSessionCorrect++;
        userProgress.correctAnswers.add(question.uid);
        userProgress.wrongAnswers.delete(question.uid);
        userProgress.guessedQuestions.delete(question.uid);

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

    const container = document.getElementById('practice-options');
    if (container) {
        container.classList.add('options-container--revealed');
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

    const explanationEl = document.getElementById('practice-explanation');
    const explanationContainer = document.getElementById('practice-explanation-container');
    const submitBtn = document.getElementById('practice-submit');
    const nextBtn = document.getElementById('practice-next');

    const explanationText = buildExplanationForQuestion(question, { includeAllWeightedOptions: true });
    renderMultilineText(explanationEl, explanationText);
    if (explanationContainer) {
        explanationContainer.classList.toggle('hidden', !explanationText);
    }
    if (submitBtn) submitBtn.classList.add('hidden');
    if (nextBtn) {
        nextBtn.classList.remove('hidden');
        requestAnimationFrame(() => {
            if (isElementVisible(nextBtn)) {
                nextBtn.focus();
            }
        });
    }
    const guessedBtn = document.getElementById('practice-guessed');
    if (guessedBtn && isCorrect) {
        guessedBtn.classList.remove('hidden');
    } else if (guessedBtn) {
        guessedBtn.classList.add('hidden');
    }

    updatePracticeStats();
    updatePracticeProgress(true);
}

function nextPracticeQuestion() {
    if (!currentQuestions.length) {
        return;
    }

    currentQuestionIndex++;

    if (currentQuestionIndex >= currentQuestions.length) {
        const total = currentSessionCorrect + currentSessionWrong;
        const accuracy = total > 0 ? Math.round((currentSessionCorrect / total) * 100) : 0;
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

function updatePracticeProgress(answeredCurrent = false) {
    const total = Math.max(1, currentQuestions.length);
    const completed = answeredCurrent ? currentQuestionIndex + 1 : currentQuestionIndex;
    const progress = Math.min(100, (completed / total) * 100);
    const progressEl = document.getElementById('practice-progress');
    if (progressEl) progressEl.style.width = progress + '%';
}

// РЕЖИМ ЭКЗАМЕН
function startExamMode(questions, scopeCtx) {
    const supported = getPracticeSupportedQuestions(Array.isArray(questions) ? questions : []);
    console.log('Старт режима Экзамен с', supported.length, 'поддерживаемыми вопросами');

    if (supported.length === 0) {
        showToast(getEmptyQuestionPoolMessage({ requireVariants: true, scope: scopeCtx?.effectiveScope }));
        return;
    }

    applyEffectiveScope(scopeCtx);
    currentMode = 'exam';
    currentQuestions = shuffleArray([...supported]);
    currentQuestionIndex = 0;
    currentSessionCorrect = 0;
    currentSessionWrong = 0;
    examAnsweredCount = 0;
    selectedAnswer = null;
    selectedAnswersMulti = new Set();

    showScreen('exam-screen');
    displayExamQuestion();
    updateExamProgress(false);
}

// Режим Анти-подсказка: загружает удлинённый датасет cv-exam-anti-bias и запускает тренировку
function startAntiBiasMode() {
    console.log('Старт режима Анти-подсказка');

    if (currentExamId !== 'cv-exam-anti-bias') {
        antiBiasPreviousExamId = currentExamId;
    }

    const launchPractice = () => {
        const supported = getPracticeSupportedQuestions(questionsData);
        if (!supported.length) {
            showToast('Нет вопросов с вариантами ответа для этого режима.');
            return;
        }
        startPracticeMode([...supported]);
    };

    if (currentExamId === 'cv-exam-anti-bias' && questionsData.length) {
        launchPractice();
        return;
    }

    const prevExamToRestore = antiBiasPreviousExamId;
    switchExam('cv-exam-anti-bias');
    antiBiasPreviousExamId = prevExamToRestore;

    if (currentExamId === 'cv-exam-anti-bias' && questionsData.length) {
        launchPractice();
        return;
    }

    const expectedRequestId = examLoadRequestId;
    clearAntiBiasWaitTimers();
    antiBiasWaitTimer = setInterval(() => {
        if (examLoadRequestId !== expectedRequestId || currentExamId !== 'cv-exam-anti-bias') {
            clearAntiBiasWaitTimers();
            return;
        }
        if (questionsData.length) {
            clearAntiBiasWaitTimers();
            launchPractice();
        }
    }, 150);

    antiBiasWaitTimeout = setTimeout(() => {
        clearAntiBiasWaitTimers();
    }, 10000);
}

function displayExamQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }

    selectedAnswer = null;
    selectedAnswersMulti = new Set();

    const currentEl = document.getElementById('exam-current');
    const totalEl = document.getElementById('exam-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;

    renderQuestionPrompt(document.getElementById('exam-question'), question);
    renderQuestionMeta(document.getElementById('exam-question-meta'), question);

    const submitBtn = document.getElementById('exam-submit');
    const nextBtn = document.getElementById('exam-next');
    const guessedBtn = document.getElementById('exam-guessed');
    if (submitBtn) submitBtn.classList.remove('hidden');
    if (nextBtn) {
        nextBtn.classList.add('hidden');
        const isLastQuestion = currentQuestionIndex >= currentQuestions.length - 1;
        setButtonLabelWithIcon(
            nextBtn,
            isLastQuestion ? 'Завершить' : 'Далее',
            isLastQuestion ? 'icon-check' : 'icon-arrow-right',
            'right'
        );
    }
    if (guessedBtn) guessedBtn.classList.add('hidden');

    const container = document.getElementById('exam-options');
    if (container) {
        renderInteractiveOptions(container, question, 'exam-answer');
    }

    updateExamProgress(false);
    scrollQuestionTop();
}

function submitExamAnswer() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }

    const correctSet = new Set(question.correct_answers || []);
    let isCorrect = false;

    if (question.type === 'single_choice') {
        if (selectedAnswer === null) {
            showToast('Пожалуйста, выберите ответ.');
            return;
        }
        isCorrect = correctSet.has(Number(selectedAnswer));
    } else if (question.type === 'multi_choice') {
        if (!selectedAnswersMulti.size) {
            showToast('Выберите хотя бы один вариант.');
            return;
        }
        isCorrect = areSetsEqual(
            new Set(Array.from(selectedAnswersMulti, value => Number(value))),
            new Set(Array.from(correctSet, value => Number(value)))
        );
    } else {
        showToast('Этот тип вопроса пока не поддерживается в экзамене.');
        return;
    }

    const selectedForBias = question.type === 'single_choice'
        ? [Number(selectedAnswer)]
        : Array.from(selectedAnswersMulti, value => Number(value));
    recordLengthBiasEvent(question, isCorrect, selectedForBias);

    examAnsweredCount++;

    if (isCorrect) {
        currentSessionCorrect++;
        userProgress.correctAnswers.add(question.uid);
        userProgress.wrongAnswers.delete(question.uid);
        userProgress.guessedQuestions.delete(question.uid);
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

    const container = document.getElementById('exam-options');
    if (container) {
        container.classList.add('options-container--revealed');
        container.querySelectorAll('.option-item').forEach((item) => {
            const input = item.querySelector('input');
            if (input) input.disabled = true;
        });
    }

    const submitBtn = document.getElementById('exam-submit');
    const nextBtn = document.getElementById('exam-next');
    const guessedBtn = document.getElementById('exam-guessed');
    if (submitBtn) submitBtn.classList.add('hidden');
    if (nextBtn) {
        nextBtn.classList.remove('hidden');
        requestAnimationFrame(() => {
            if (isElementVisible(nextBtn)) {
                nextBtn.focus();
            }
        });
    }
    if (guessedBtn) guessedBtn.classList.remove('hidden');

    updateExamProgress(true);
}

function nextExamQuestion() {
    if (!currentQuestions.length) {
        return;
    }

    currentQuestionIndex++;

    if (currentQuestionIndex >= currentQuestions.length) {
        const total = currentSessionCorrect + currentSessionWrong;
        const accuracy = total > 0 ? Math.round((currentSessionCorrect / total) * 100) : 0;
        const actions = [];

        if (currentSessionWrong > 0) {
            actions.push({
                label: 'Разобрать ошибки',
                variant: 'primary',
                onClick: () => startMode('errors')
            });
        }
        actions.push({
            label: 'Закрыть',
            variant: 'secondary'
        });

        examAnsweredCount = 0;

        showToast(`Экзамен завершён. Верных: ${currentSessionCorrect}/${total} (${accuracy}%)`, {
            dismissible: true,
            timeout: 0,
            actions
        });

        updateMainStats();
        saveProgress();
        navigateToHomeScreen();
        return;
    }

    displayExamQuestion();
}

function updateExamProgress(answeredCurrent = false) {
    const total = Math.max(1, currentQuestions.length);
    const completed = answeredCurrent ? currentQuestionIndex + 1 : currentQuestionIndex;
    const progress = Math.min(100, (completed / total) * 100);
    const progressEl = document.getElementById('exam-progress');
    if (progressEl) progressEl.style.width = progress + '%';
}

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
        return localStorage.getItem(key);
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
const ERROR_SCREEN_CONTENT_SELECTORS = [
    '#errors-screen .screen-header',
    '#errors-screen .errors-info',
    '#errors-screen .question-container',
    '#errors-screen .errors-controls'
];

function startErrorsMode(scopedPool = null, scopeCtx = null) {
    const source = Array.isArray(scopedPool)
        ? scopedPool
        : applyQuestionScope(
            currentSection
                ? questionsData.filter(q => q.section === currentSection)
                : questionsData
        );

    const errorQuestions = source.filter(q =>
        (userProgress.wrongAnswers.has(q.uid) || userProgress.guessedQuestions.has(q.uid)) &&
        q.practiceSupported
    );
    console.log('Старт режима Исправление ошибок с', errorQuestions.length, 'вопросами');

    applyEffectiveScope(scopeCtx);
    currentMode = 'errors';

    if (errorQuestions.length === 0) {
        showNoErrorsMessage();
        return;
    }

    hideNoErrorsMessage();
    currentQuestions = shuffleArray(errorQuestions);
    currentQuestionIndex = 0;
    selectedAnswer = null;
    selectedAnswersMulti = new Set();

    showScreen('errors-screen');
    displayErrorQuestion();
}

function showNoErrorsMessage() {
    currentQuestions = [];
    currentQuestionIndex = 0;

    const messageEl = document.getElementById('no-errors-message');
    if (messageEl) messageEl.classList.remove('hidden');

    ERROR_SCREEN_CONTENT_SELECTORS.forEach(selector => {
        const el = document.querySelector(selector);
        if (el) el.classList.add('hidden');
    });

    showScreen('errors-screen');
}

function hideNoErrorsMessage() {
    const messageEl = document.getElementById('no-errors-message');
    if (messageEl) messageEl.classList.add('hidden');

    ERROR_SCREEN_CONTENT_SELECTORS.forEach(selector => {
        const el = document.querySelector(selector);
        if (el) el.classList.remove('hidden');
    });
}

function updateErrorAttemptsDisplay(question) {
    const attempts = userProgress.wrongAttempts.get(question.uid) || 0;
    const isGuessedOnly = attempts === 0 && userProgress.guessedQuestions.has(question.uid);
    const attemptsLabelEl = document.getElementById('error-attempts-label');
    const attemptsEl = document.getElementById('error-attempts');

    if (attemptsLabelEl && attemptsEl) {
        if (attemptsLabelEl.contains(attemptsEl)) {
            if (isGuessedOnly) {
                attemptsLabelEl.innerHTML = 'Отмечен как «наугад»<span id="error-attempts" class="hidden">0</span>';
            } else {
                attemptsLabelEl.innerHTML = `Ошибок в этом вопросе: <span id="error-attempts">${attempts}</span>`;
            }
        } else if (isGuessedOnly) {
            attemptsLabelEl.textContent = 'Отмечен как «наугад»';
            attemptsEl.textContent = '';
            attemptsEl.classList.add('hidden');
        } else {
            attemptsLabelEl.textContent = 'Ошибок в этом вопросе:';
            attemptsEl.textContent = String(attempts);
            attemptsEl.classList.remove('hidden');
        }
    } else if (attemptsLabelEl) {
        attemptsLabelEl.textContent = isGuessedOnly
            ? 'Отмечен как «наугад»'
            : `Ошибок в этом вопросе: ${attempts}`;
    } else if (attemptsEl) {
        attemptsEl.textContent = String(attempts);
    }
}

function displayErrorQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }

    selectedAnswer = null;
    selectedAnswersMulti = new Set();
    console.log('Отображение вопроса с ошибкой:', question.id);

    const currentEl = document.getElementById('errors-current');
    const totalEl = document.getElementById('errors-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;

    renderQuestionPrompt(document.getElementById('errors-question'), question);
    renderQuestionMeta(document.getElementById('errors-question-meta'), question);
    updateErrorAttemptsDisplay(question);

    const explanationContainer = document.getElementById('errors-explanation-container');
    const submitBtn = document.getElementById('errors-submit');
    const nextBtn = document.getElementById('errors-next');

    if (explanationContainer) explanationContainer.classList.add('hidden');
    if (submitBtn) submitBtn.classList.remove('hidden');
    if (nextBtn) {
        nextBtn.classList.add('hidden');
        const isLastQuestion = currentQuestionIndex >= currentQuestions.length - 1;
        setButtonLabelWithIcon(
            nextBtn,
            isLastQuestion ? 'Завершить' : 'Далее',
            isLastQuestion ? 'icon-check' : 'icon-arrow-right',
            'right'
        );
    }
    const guessedBtn = document.getElementById('errors-guessed');
    if (guessedBtn) guessedBtn.classList.add('hidden');

    const container = document.getElementById('errors-options');
    if (container) {
        renderInteractiveOptions(container, question, 'errors-answer');
    }

    scrollQuestionTop();
}

function submitErrorAnswer() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }

    const correctSet = new Set(question.correct_answers || []);
    let isCorrect = false;

    if (question.type === 'single_choice') {
        if (selectedAnswer === null) {
            showToast('Пожалуйста, выберите ответ.');
            return;
        }
        isCorrect = correctSet.has(Number(selectedAnswer));
    } else if (question.type === 'multi_choice') {
        if (!selectedAnswersMulti.size) {
            showToast('Выберите хотя бы один вариант.');
            return;
        }
        isCorrect = areSetsEqual(
            new Set(Array.from(selectedAnswersMulti, value => Number(value))),
            new Set(Array.from(correctSet, value => Number(value)))
        );
    } else {
        showToast('Этот тип вопроса пока не поддерживается здесь.');
        return;
    }

    const selectedForBias = question.type === 'single_choice'
        ? [Number(selectedAnswer)]
        : Array.from(selectedAnswersMulti, value => Number(value));
    recordLengthBiasEvent(question, isCorrect, selectedForBias);

    if (isCorrect) {
        userProgress.wrongAnswers.delete(question.uid);
        userProgress.guessedQuestions.delete(question.uid);
        userProgress.correctAnswers.add(question.uid);
        if (IS_PRACTICE_CORRECT_ANSWER_MARKS_AS_STUDIED) {
            userProgress.studiedQuestions.add(question.uid);
        }
    } else {
        const attempts = userProgress.wrongAttempts.get(question.uid) || 0;
        userProgress.wrongAttempts.set(question.uid, attempts + 1);
    }

    saveProgress();

    const container = document.getElementById('errors-options');
    if (container) {
        container.classList.add('options-container--revealed');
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

    const explanationEl = document.getElementById('errors-explanation');
    const explanationContainer = document.getElementById('errors-explanation-container');
    const submitBtn = document.getElementById('errors-submit');
    const nextBtn = document.getElementById('errors-next');

    const explanationText = buildExplanationForQuestion(question, { includeAllWeightedOptions: true });
    renderMultilineText(explanationEl, explanationText);
    if (explanationContainer) {
        explanationContainer.classList.toggle('hidden', !explanationText);
    }
    if (submitBtn) submitBtn.classList.add('hidden');
    if (nextBtn) {
        nextBtn.classList.remove('hidden');
        requestAnimationFrame(() => {
            if (isElementVisible(nextBtn)) {
                nextBtn.focus();
            }
        });
    }
    const guessedBtn = document.getElementById('errors-guessed');
    if (guessedBtn && isCorrect) {
        guessedBtn.classList.remove('hidden');
    } else if (guessedBtn) {
        guessedBtn.classList.add('hidden');
    }
}

function nextErrorQuestion() {
    if (!currentQuestions.length) {
        return;
    }

    currentQuestionIndex++;

    if (currentQuestionIndex >= currentQuestions.length) {
        showToast('Исправление ошибок завершено.');
        updateMainStats();
        saveProgress();
        navigateToHomeScreen();
        return;
    }

    displayErrorQuestion();
}

// РЕЖИМ ПОВТОРЕНИЕ И СЛОЖНЫЕ ВОПРОСЫ
const REVIEW_SCREEN_CONTENT_SELECTORS = [
    '#review-screen .screen-header',
    '#review-screen .question-container',
    '#review-screen .review-controls'
];

function isQuestionEligibleForReview(question) {
    return userProgress.difficultQuestions.has(question.uid) ||
        userProgress.guessedQuestions.has(question.uid) ||
        userProgress.studiedQuestions.has(question.uid) ||
        userProgress.correctAnswers.has(question.uid) ||
        userProgress.wrongAnswers.has(question.uid);
}

function setReviewScreenTitle(titleText) {
    const titleEl = document.getElementById('review-screen-title') || document.querySelector('#review-screen .screen-header h2');
    if (titleEl) {
        titleEl.textContent = titleText;
    }
}

function startReviewMode(scopedPool = null, scopeCtx = null) {
    const source = Array.isArray(scopedPool)
        ? scopedPool
        : applyQuestionScope(
            currentSection
                ? questionsData.filter(q => q.section === currentSection)
                : questionsData
        );

    const eligible = source.filter(isQuestionEligibleForReview);
    console.log('Старт режима Повторение с', eligible.length, 'вопросами');

    applyEffectiveScope(scopeCtx);
    currentMode = 'review';
    setReviewScreenTitle('Повторение');

    if (eligible.length === 0) {
        showNoReviewedMessage();
        return;
    }

    const difficult = [];
    const regular = [];
    eligible.forEach((q) => {
        if (userProgress.difficultQuestions.has(q.uid)) {
            difficult.push(q);
        } else {
            regular.push(q);
        }
    });

    hideNoReviewedMessage();
    reviewRequeuedUids = new Set();
    currentQuestions = [...shuffleArray(difficult), ...shuffleArray(regular)];
    currentQuestionIndex = 0;

    showScreen('review-screen');
    displayReviewQuestion();
}

function startDifficultMode(scopedPool = null, scopeCtx = null) {
    const source = Array.isArray(scopedPool)
        ? scopedPool
        : applyQuestionScope(
            currentSection
                ? questionsData.filter(q => q.section === currentSection)
                : questionsData
        );

    const difficultQuestions = source.filter(q => userProgress.difficultQuestions.has(q.uid));
    console.log('Старт режима Сложные вопросы с', difficultQuestions.length, 'вопросами');

    if (difficultQuestions.length === 0) {
        showToast('Нет отмеченных сложных вопросов в этом разделе.');
        return;
    }

    applyEffectiveScope(scopeCtx);
    currentMode = 'difficult';
    setReviewScreenTitle('Сложные вопросы');
    hideNoReviewedMessage();
    reviewRequeuedUids = new Set();
    currentQuestions = shuffleArray(difficultQuestions);
    currentQuestionIndex = 0;

    showScreen('review-screen');
    displayReviewQuestion();
}

function showNoReviewedMessage() {
    currentQuestions = [];
    currentQuestionIndex = 0;

    const messageEl = document.getElementById('no-reviewed-message');
    if (messageEl) messageEl.classList.remove('hidden');

    REVIEW_SCREEN_CONTENT_SELECTORS.forEach(selector => {
        const el = document.querySelector(selector);
        if (el) el.classList.add('hidden');
    });

    showScreen('review-screen');
}

function hideNoReviewedMessage() {
    const messageEl = document.getElementById('no-reviewed-message');
    if (messageEl) messageEl.classList.add('hidden');

    REVIEW_SCREEN_CONTENT_SELECTORS.forEach(selector => {
        const el = document.querySelector(selector);
        if (el) el.classList.remove('hidden');
    });
}

function displayReviewQuestion() {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }

    // Снимаем фокус с нижних кнопок, чтобы Пробел на следующем билете раскрывал ответ
    const activeEl = document.activeElement;
    if (activeEl instanceof HTMLElement && (activeEl.id === 'review-know' || activeEl.id === 'review-dont-know')) {
        activeEl.blur();
    }

    console.log('Отображение вопроса для повторения:', question.id);

    const currentEl = document.getElementById('review-current');
    const totalEl = document.getElementById('review-total');
    if (currentEl) currentEl.textContent = currentQuestionIndex + 1;
    if (totalEl) totalEl.textContent = currentQuestions.length;

    renderQuestionPrompt(document.getElementById('review-question'), question);
    const extraTags = userProgress.difficultQuestions.has(question.uid)
        ? [{ text: 'Сложный', className: 'question-tag--difficult' }]
        : [];
    renderQuestionMeta(document.getElementById('review-question-meta'), question, { extraTags });

    const explanationText = buildExplanationForQuestion(question, { includeAllWeightedOptions: true });
    const summaryValues = getStudyAnswerSummaryValues(question);
    const showReviewExplanation = shouldShowStudyExplanation(question, explanationText, summaryValues);
    const reviewExplanationBox =
        document.getElementById('review-explanation-container') ||
        document.querySelector('#review-screen .explanation-container');
    if (reviewExplanationBox) {
        reviewExplanationBox.classList.toggle('hidden', !showReviewExplanation);
    }
    renderMultilineText(document.getElementById('review-explanation'), showReviewExplanation ? explanationText : '');

    const container = document.getElementById('review-options');
    if (container) {
        container.innerHTML = '';
        currentShuffledOptions = [];

        if (question.type === 'single_choice' || question.type === 'multi_choice') {
            const correctSet = new Set(question.correct_answers || []);
            currentShuffledOptions = buildShuffledOptionsForQuestion(question);
            const showScores = hasNonBinaryWeights(question);

            currentShuffledOptions.forEach(({ optionText, originalIndex, score }) => {
                const isCorrect = correctSet.has(originalIndex);
                container.appendChild(
                    renderReadOnlyOptionItem(optionText, originalIndex, score, isCorrect, showScores)
                );
            });
        } else if (question.type === 'text') {
            if (question.isTicket) {
                const revealBtn = document.createElement('button');
                revealBtn.type = 'button';
                revealBtn.className = 'btn btn--outline ticket-reveal-btn';
                setButtonLabelWithIcon(revealBtn, 'Показать ответ билета (Пробел)', 'icon-eye', 'left');

                const info = document.createElement('div');
                info.className = 'study-text-answer study-text-answer--ticket hidden';
                renderMultilineText(info, explanationText || 'Ответ отсутствует.');

                revealBtn.addEventListener('click', () => {
                    info.classList.remove('hidden');
                    revealBtn.classList.add('hidden');
                });

                container.append(revealBtn, info);
            } else {
                const info = document.createElement('div');
                info.className = 'study-text-answer';
                renderMultilineText(info, explanationText || 'Ответ вводится вручную.');
                container.appendChild(info);
            }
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

function nextReviewQuestion(knewIt) {
    const question = currentQuestions[currentQuestionIndex];
    if (!question) {
        return;
    }

    if (!knewIt) {
        userProgress.difficultQuestions.add(question.uid);
        console.log('Вопрос добавлен в сложные:', question.id);

        // Повторно ставим вопрос позже в этой сессии (не более 1 повтора на вопрос)
        const alreadyQueuedAhead = currentQuestions
            .slice(currentQuestionIndex + 1)
            .some((q) => q.uid === question.uid);

        if (!alreadyQueuedAhead && !reviewRequeuedUids.has(question.uid)) {
            reviewRequeuedUids.add(question.uid);
            const remaining = currentQuestions.length - 1 - currentQuestionIndex;
            if (remaining === 0) {
                currentQuestions.push(question);
            } else {
                const offset = Math.min(remaining, 3);
                const insertAt = Math.min(currentQuestions.length, currentQuestionIndex + 1 + offset);
                currentQuestions.splice(insertAt, 0, question);
            }
            const totalEl = document.getElementById('review-total');
            if (totalEl) {
                totalEl.textContent = currentQuestions.length;
            }
        }
    } else {
        userProgress.difficultQuestions.delete(question.uid);
        reviewRequeuedUids.delete(question.uid);
        console.log('Вопрос усвоен и убран из сложных:', question.id);
    }

    saveProgress();

    currentQuestionIndex++;

    if (currentQuestionIndex >= currentQuestions.length) {
        showToast(currentMode === 'difficult' ? 'Разбор сложных вопросов завершён.' : 'Повторение завершено.');
        updateMainStats();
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
    const practiceSupportedCount = getPracticeSupportedQuestions(tasksQuestions).length;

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

    const tasksCard = document.getElementById('tasks-formulas-mode');
    if (tasksCard) {
        const cardDisabled = total === 0;
        tasksCard.disabled = cardDisabled;
        tasksCard.setAttribute('aria-disabled', String(cardDisabled));
        tasksCard.classList.toggle('mode-card--disabled', cardDisabled);
    }

    const emptyNote = document.getElementById('tasks-empty-note');
    if (emptyNote) {
        emptyNote.classList.toggle('hidden', total > 0);
    }

    document.querySelectorAll('[data-task-mode]').forEach((button) => {
        if (!(button instanceof HTMLButtonElement)) {
            return;
        }
        const taskMode = button.getAttribute('data-task-mode');
        const needsVariants = taskMode === 'practice' || taskMode === 'exam';
        const isDisabled = needsVariants ? practiceSupportedCount === 0 : total === 0;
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
    const examPracticeCount = getPracticeSupportedQuestions(questionsData).length;
    const isTicketsOnly = questionsData.length > 0 && examPracticeCount === 0;

    const statsSection = document.querySelector('#main-menu .stats-section');
    if (statsSection) {
        statsSection.classList.toggle('stats-section--tickets-only', isTicketsOnly);
    }

    document.querySelectorAll('[data-test-only="true"]').forEach((el) => {
        el.classList.toggle('hidden', isTicketsOnly);
    });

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
    const guessedCount = scopedQuestions.filter(q => userProgress.guessedQuestions.has(q.uid)).length;

    const elements = [
        { id: 'total-questions', value: totalQuestions },
        { id: 'studied-count', value: studiedCount },
        { id: 'correct-count', value: correctCount },
        { id: 'error-count', value: errorCount },
        { id: 'guessed-count', value: guessedCount }
    ];

    elements.forEach(({ id, value }) => {
        const el = document.getElementById(id);
        if (el) el.textContent = value;
    });

    const progressPercent = totalQuestions > 0 ? Math.round((studiedCount / totalQuestions) * 100) : 0;
    const progressEl = document.getElementById('main-progress');
    const progressTextEl = document.getElementById('progress-percent');

    if (progressEl) progressEl.style.width = progressPercent + '%';
    if (progressTextEl) progressTextEl.textContent = progressPercent + '%';

    updateLengthBiasPanel();
    updateTasksFormulasStats();
    updateModeCardAvailability();
}

function pct(n, d) {
    return d > 0 ? Math.round((n / d) * 100) : null;
}

function updateLengthBiasPanel() {
    const panel = document.getElementById('length-bias-panel');
    if (!panel) return;

    const longestEl = document.getElementById('length-bias-longest');
    const otherEl = document.getElementById('length-bias-other');
    const statusEl = document.getElementById('length-bias-status');
    const hintEl = document.getElementById('length-bias-hint');

    const examPracticeCount = getPracticeSupportedQuestions(questionsData).length;
    if (examPracticeCount === 0) {
        panel.classList.add('hidden');
        return;
    }

    const lb = getCurrentLengthBias();
    const minSample = 8;
    const hasEnough = lb.longestTotal >= minSample && lb.notLongestTotal >= minSample;

    if (!hasEnough) {
        panel.classList.add('hidden');
        if (longestEl) longestEl.textContent = '-';
        if (otherEl) otherEl.textContent = '-';
        if (statusEl) statusEl.textContent = '';
        if (hintEl) hintEl.textContent = '';
        return;
    }

    const longestPct = pct(lb.longestCorrect, lb.longestTotal);
    const otherPct = pct(lb.notLongestCorrect, lb.notLongestTotal);
    const gap = longestPct - otherPct;

    panel.classList.remove('hidden', 'length-bias-panel--warn', 'length-bias-panel--ok');
    if (longestEl) longestEl.textContent = `${longestPct}%`;
    if (otherEl) otherEl.textContent = `${otherPct}%`;

    let statusHtml = '';
    let hint = '';

    if (gap >= 20) {
        panel.classList.add('length-bias-panel--warn');
        statusHtml = '<svg class="icon" aria-hidden="true"><use href="#icon-alert-triangle"></use></svg><span>Вы ориентируетесь на длину</span>';
        hint = `Точность на ${gap}% выше, когда правильный ответ самый длинный. На экзамене длина не поможет: включите «Скрыть длину ответа» в настройках и читайте содержание.`;
    } else if (gap <= -20) {
        panel.classList.add('length-bias-panel--warn');
        statusHtml = '<svg class="icon" aria-hidden="true"><use href="#icon-alert-triangle"></use></svg><span>Вы избегаете длинных ответов</span>';
        hint = `Вы чаще ошибаетесь в вопросах, где правильный ответ самый длинный (${gap}%). Возможна обратная предвзятость: проверьте содержание таких вопросов.`;
    } else {
        panel.classList.add('length-bias-panel--ok');
        statusHtml = '<svg class="icon" aria-hidden="true"><use href="#icon-circle-check"></use></svg><span>Длина не влияет</span>';
        hint = `Разрыв точности ${gap >= 0 ? '+' : ''}${gap}% в пределах нормы. Вы отвечаете по знаниям, а не по длине.`;
    }

    if (statusEl) statusEl.innerHTML = statusHtml;
    if (hintEl) hintEl.textContent = hint;
}

// Доступность и счётчики на карточках режимов главного меню
function updateModeCardAvailability() {
    const isSectionSelected = Boolean(currentSection);
    const scopedQuestions = isSectionSelected
        ? questionsData.filter((q) => q.section === currentSection)
        : questionsData;

    const practiceCount = getPracticeSupportedQuestions(scopedQuestions).length;
    const errorsCount = scopedQuestions.filter(
        (q) => q.practiceSupported &&
            (userProgress.wrongAnswers.has(q.uid) || userProgress.guessedQuestions.has(q.uid))
    ).length;
    const reviewCount = scopedQuestions.filter(isQuestionEligibleForReview).length;
    const difficultCount = scopedQuestions.filter((q) => userProgress.difficultQuestions.has(q.uid)).length;

    const hasData = questionsData.length > 0;

    const showAntiBiasCard = currentExamId === 'cv-exam' || currentExamId === 'cv-exam-anti-bias';
    const antiBiasCard = document.getElementById('anti-bias-mode');
    if (antiBiasCard) {
        antiBiasCard.classList.toggle('hidden', !showAntiBiasCard);
    }

    const antiBiasExam = getExamConfig('cv-exam-anti-bias');
    const antiBiasEmbedded = getEmbeddedExamData(antiBiasExam);
    const antiBiasCount = antiBiasEmbedded
        ? transformDataset(antiBiasEmbedded).filter(q => q.practiceSupported).length
        : (currentExamId === 'cv-exam-anti-bias' ? practiceCount : 0);

    const difficultCard = document.getElementById('difficult-mode');
    if (difficultCard) {
        difficultCard.classList.toggle('hidden', difficultCount === 0);
    }

    const cards = [
        { id: 'study-mode', count: scopedQuestions.length, disabled: scopedQuestions.length === 0 },
        { id: 'practice-mode', count: practiceCount, disabled: practiceCount === 0 },
        { id: 'exam-mode', count: practiceCount, disabled: practiceCount === 0 },
        { id: 'errors-mode', count: errorsCount, disabled: !hasData || practiceCount === 0 },
        { id: 'review-mode', count: reviewCount, disabled: !hasData },
        { id: 'difficult-mode', count: difficultCount, disabled: difficultCount === 0 },
        { id: 'anti-bias-mode', count: antiBiasCount, disabled: !showAntiBiasCard || antiBiasCount === 0 }
    ];

    cards.forEach(({ id, count, disabled }) => {
        const card = document.getElementById(id);
        if (!card) {
            return;
        }
        card.disabled = disabled;
        card.setAttribute('aria-disabled', String(disabled));
        card.classList.toggle('mode-card--disabled', disabled);

        const chip = card.querySelector('.mode-chip');
        if (chip) {
            chip.textContent = String(count);
            chip.classList.remove('hidden');
        }
    });
}

function finishProgressReset(toastText, scope = 'all') {
    examAnsweredCount = 0;
    saveProgress();

    if (isMobileViewport() && !isSidebarCollapsed()) {
        setSidebarCollapsed(true, { persist: false, manageFocus: false });
    }

    if (scope === 'all') {
        clearAntiBiasWaitTimers();
        antiBiasPreviousExamId = null;
    } else if (scope === 'current' && currentExamId === 'cv-exam-anti-bias' && antiBiasPreviousExamId) {
        if (restoreAntiBiasExamIfNeeded()) {
            showToast(toastText);
            return;
        }
    }

    const activeScreen = document.querySelector('.screen.active');
    if (activeScreen && activeScreen.id !== 'main-menu') {
        currentMode = '';
        setQuestionScope(QUESTION_SCOPE_DEFAULT);
        showScreen('main-menu');
    }

    updateMainStats();
    showToast(toastText);
}

function resetCurrentExamProgress() {
    const currentExamUids = new Set(questionsData.map((q) => q.uid));
    const examPrefix = `${currentExamId}-`;
    const belongsToCurrentExam = (uid) =>
        currentExamUids.has(uid) || (typeof uid === 'string' && uid.startsWith(examPrefix));

    const sets = [
        userProgress.studiedQuestions,
        userProgress.correctAnswers,
        userProgress.wrongAnswers,
        userProgress.difficultQuestions,
        userProgress.guessedQuestions
    ];

    sets.forEach((set) => {
        Array.from(set).forEach((uid) => {
            if (belongsToCurrentExam(uid)) {
                set.delete(uid);
            }
        });
    });

    Array.from(userProgress.wrongAttempts.keys()).forEach((uid) => {
        if (belongsToCurrentExam(uid)) {
            userProgress.wrongAttempts.delete(uid);
        }
    });

    resetLengthBiasStats(currentExamId);
    finishProgressReset('Прогресс текущего экзамена сброшен.', 'current');
    console.log('Прогресс текущего экзамена сброшен:', currentExamId);
}

function resetAllExamsProgress() {
    userProgress.studiedQuestions.clear();
    userProgress.correctAnswers.clear();
    userProgress.wrongAnswers.clear();
    userProgress.difficultQuestions.clear();
    userProgress.guessedQuestions.clear();
    userProgress.wrongAttempts.clear();
    userProgress.sectionProgress = {};
    resetLengthBiasStats(null);

    finishProgressReset('Весь прогресс сброшен.', 'all');
    console.log('Весь прогресс сброшен');
}

// Сброс прогресса
function resetProgress() {
    showToast('Сбросить прогресс?', {
        dismissible: true,
        timeout: 0,
        actions: [
            {
                label: 'Этот экзамен',
                variant: 'danger',
                onClick: () => resetCurrentExamProgress()
            },
            {
                label: 'Все экзамены',
                variant: 'secondary',
                onClick: () => resetAllExamsProgress()
            },
            {
                label: 'Отмена',
                variant: 'secondary'
            }
        ]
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
    const byId = new Map();
    questionsData.forEach(q => {
        const key = q.id;
        if (!byId.has(key)) byId.set(key, []);
        byId.get(key).push(q.uid);
    });

    const migrateSet = (set) => {
        const add = [];
        const del = [];
        set.forEach(key => {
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
    migrateSet(userProgress.guessedQuestions);

    const wa = userProgress.wrongAttempts;
    const toSet = [];
    const toDel = [];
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

        const last = lastPermutationByUid.get(question.uid) || [];
        if (
            last.length === seeded.length &&
            last.every((v, i) => v === seeded[i].originalIndex)
        ) {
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

// Режимы, где пользователь отвечает на вопрос (и где уместно скрывать подсказку по длине)
const LENGTH_CUE_HIDE_MODES = new Set(['practice', 'exam', 'errors']);

const LENGTH_BANNER_BY_CONTAINER = {
    'practice-options': 'practice-length-banner',
    'exam-options': 'exam-length-banner',
    'errors-options': 'errors-length-banner'
};

let equalizeResizeTimer = null;

function isLengthCueHidingActive() {
    return Boolean(appSettings.practiceHideLengthCue) && LENGTH_CUE_HIDE_MODES.has(currentMode);
}

function applyLengthCueHiding(container) {
    if (!container) return;
    const hide = isLengthCueHidingActive();
    container.classList.toggle('options-container--length-hidden', hide);

    const bannerId = LENGTH_BANNER_BY_CONTAINER[container.id];
    if (bannerId) {
        const bannerEl = document.getElementById(bannerId);
        if (bannerEl) {
            bannerEl.classList.toggle('hidden', !hide);
        }
    }

    if (hide) {
        requestAnimationFrame(() => equalizeOptionHeights(container));
    } else {
        container.querySelectorAll('.option-item').forEach(item => {
            item.style.minHeight = '';
        });
    }
}

function equalizeOptionHeights(container) {
    if (!container) return;
    const items = container.querySelectorAll('.option-item');
    if (items.length < 2) return;
    items.forEach(item => { item.style.minHeight = ''; });
    let maxH = 0;
    items.forEach(item => { maxH = Math.max(maxH, item.offsetHeight); });
    if (maxH > 0) {
        items.forEach(item => { item.style.minHeight = maxH + 'px'; });
    }
}

function scheduleEqualizeOptionHeights(delay = 120) {
    if (equalizeResizeTimer) {
        clearTimeout(equalizeResizeTimer);
    }
    equalizeResizeTimer = setTimeout(() => {
        equalizeResizeTimer = null;
        const activeContainer = document.querySelector('.screen.active .options-container.options-container--length-hidden');
        if (activeContainer) {
            equalizeOptionHeights(activeContainer);
        }
    }, delay);
}

function applyLengthCueHidingToActiveScreen() {
    const container = document.querySelector('.screen.active .options-container');
    applyLengthCueHiding(container);
}

function prefersReducedMotion() {
    return Boolean(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
}

// Прокрутка в начало активной области, чтобы заголовок экрана был виден сразу под topbar
function scrollQuestionTop() {
    const behavior = prefersReducedMotion() ? 'auto' : 'smooth';
    const contentArea = document.querySelector('.content-area');
    if (contentArea && typeof contentArea.scrollTo === 'function' && contentArea.scrollTop > 0) {
        contentArea.scrollTo({ top: 0, behavior });
    }
    if (typeof window.scrollTo === 'function') {
        window.scrollTo({ top: 0, behavior });
    }
}
