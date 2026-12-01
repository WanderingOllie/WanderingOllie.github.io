const SQRT2 = Math.SQRT2;
const SQRT3 = Math.sqrt(3);

/**
 * Every value an answer can take (ignoring sign).
 * tier 0: always shown, tier 1: needed by tan/cot, tier 2: needed by sec/csc.
 */
const MAGNITUDES = [
    { value: 0, label: '0', tier: 0 },
    { value: 0.5, label: '1/2', tier: 0 },
    { value: SQRT2 / 2, label: '√2/2', tier: 0 },
    { value: SQRT3 / 2, label: '√3/2', tier: 0 },
    { value: 1, label: '1', tier: 0 },
    { value: SQRT3 / 3, label: '√3/3', tier: 1 },
    { value: SQRT3, label: '√3', tier: 1 },
    { value: SQRT2, label: '√2', tier: 2 },
    { value: 2 * SQRT3 / 3, label: '2√3/3', tier: 2 },
    { value: 2, label: '2', tier: 2 },
];

const ANGLES = [
    { degrees: 0, radians: '0' },
    { degrees: 30, radians: 'π/6' },
    { degrees: 45, radians: 'π/4' },
    { degrees: 60, radians: 'π/3' },
    { degrees: 90, radians: 'π/2' },
    { degrees: 120, radians: '2π/3' },
    { degrees: 135, radians: '3π/4' },
    { degrees: 150, radians: '5π/6' },
    { degrees: 180, radians: 'π' },
    { degrees: 210, radians: '7π/6' },
    { degrees: 225, radians: '5π/4' },
    { degrees: 240, radians: '4π/3' },
    { degrees: 270, radians: '3π/2' },
    { degrees: 300, radians: '5π/3' },
    { degrees: 315, radians: '7π/4' },
    { degrees: 330, radians: '11π/6' },
];

const FUNCTIONS_BY_MODE = {
    normal: ['sin', 'cos', 'tan'],
    advanced: ['sin', 'cos', 'tan', 'sec', 'csc', 'cot'],
    recip: ['sec', 'csc', 'cot'],
};

// Keyboard keys handed out to the answer buttons (0 and 1 are reserved).
const NUMBER_KEYS = ['2', '3', '4', '5', '6', '7', '8', '9'];

const CORRECT_PAUSE_MS = 190;
const WRONG_PAUSE_MS = 1050;
const CLOCK_TICK_MS = 100;

/** Options picked on the setup screen. */
const settings = {
    mode: 'normal',
    seconds: 60,
    unit: 'rad',
};

/** Everything about the run in progress. */
const game = {
    running: false,
    locked: false,          // true while showing feedback, ignores input
    negative: false,        // the "negate" toggle
    questions: [],          // shuffled queue of { fn, angle }
    current: null,
    score: 0,
    asked: 0,
    streak: 0,
    bestStreak: 0,
    misses: new Map(),
    startedAt: 0,
    endsAt: 0,
    clockTimer: null,
    nextQuestionTimer: null,
    keyBindings: [],        // { key, button } pairs for keyboard input
};

/* ---------------- Math ---------------- */

/**
 * Computes fn(angle) and matches it to one of MAGNITUDES.
 * Returns { isUndefined } or { isUndefined, label, isNegative }.
 */
function evaluate(fn, degrees) {
    const radians = degrees * Math.PI / 180;
    const sin = Math.sin(radians);
    const cos = Math.cos(radians);
    const isZero = x => Math.abs(x) < 1e-12;

    let value;
    switch (fn) {
        case 'sin': value = sin; break;
        case 'cos': value = cos; break;
        case 'tan': value = isZero(cos) ? null : sin / cos; break;
        case 'cot': value = isZero(sin) ? null : cos / sin; break;
        case 'sec': value = isZero(cos) ? null : 1 / cos; break;
        case 'csc': value = isZero(sin) ? null : 1 / sin; break;
    }

    if (value === null) {
        return { isUndefined: true };
    }

    const magnitude = MAGNITUDES.find(m => Math.abs(Math.abs(value) - m.value) < 1e-6);
    return {
        isUndefined: false,
        label: magnitude.label,
        isNegative: value < -1e-9,
    };
}

/**
 * Checks whether a guess matches the correct answer.
 */
function isCorrect(guess, answer) {
    if (guess.isUndefined || answer.isUndefined) {
        return guess.isUndefined && answer.isUndefined;
    }
    if (guess.label !== answer.label) {
        return false;
    }
    // -0 is still 0, so the sign doesn't matter there
    return answer.label === '0' || guess.isNegative === answer.isNegative;
}

/**
 * Formats an answer as plain text, e.g. "−√3/2" or "undefined".
 */
function answerToText(answer) {
    if (answer.isUndefined) {
        return 'undefined';
    }
    return (answer.isNegative ? '-' : '') + answer.label;
}

/* ---------------- Formatting ---------------- */

/**
 * Formats an angle as plain text, e.g. "5π/6" or "150°".
 */
function angleToText(angle, unit) {
    return unit === 'deg' ? `${angle.degrees}°` : angle.radians;
}

/**
 * Formats an angle as HTML, drawing radian fractions stacked.
 */
function angleToHtml(angle, unit) {
    const text = angleToText(angle, unit);
    if (!text.includes('/')) {
        return text;
    }
    const [numerator, denominator] = text.split('/');
    return `<span class="frac"><span class="n">${numerator}</span><span class="d">${denominator}</span></span>`;
}

/**
 * Formats milliseconds as "M:SS".
 */
function formatTime(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = String(totalSeconds % 60).padStart(2, '0');
    return `${minutes}:${seconds}`;
}

/* ---------------- Setup screen ---------------- */

/**
 * Makes a row of chips behave like radio buttons.
 * Calls onPick with the chip's data-<attribute> value.
 */
function setupChipGroup(groupId, attribute, onPick) {
    const group = document.getElementById(groupId);

    group.addEventListener('click', event => {
        const picked = event.target.closest('.chip');
        if (!picked) {
            return;
        }
        for (const chip of group.querySelectorAll('.chip')) {
            chip.setAttribute('aria-pressed', String(chip === picked));
        }
        onPick(picked.dataset[attribute]);
    });
}

/* ---------------- Keypad ---------------- */

/**
 * Returns the magnitudes needed to answer the current mode's functions.
 */
function magnitudesForMode(mode) {
    const fns = FUNCTIONS_BY_MODE[mode];
    const needsTier1 = fns.includes('tan') || fns.includes('cot');
    const needsTier2 = fns.includes('sec') || fns.includes('csc');

    return MAGNITUDES.filter(m =>
        m.tier === 0 ||
        (m.tier === 1 && needsTier1) ||
        (m.tier === 2 && needsTier2)
    );
}

/**
 * Creates a keypad button with a small keyboard hint in the corner.
 */
function createKey(hint, label, className, onClick) {
    const button = document.createElement('button');
    button.className = className;
    button.innerHTML = `<span class="hint" aria-hidden="true">${hint}</span>${label}`;
    button.addEventListener('click', onClick);
    return button;
}

/**
 * Rebuilds the keypad for the current mode.
 * Rows: the core values, the extra values for this mode, then negate and undefined.
 */
function buildKeypad() {
    const coreRow = document.getElementById('padCore');
    const extraRow = document.getElementById('padExtra');
    const actionRow = document.getElementById('padActions');
    coreRow.replaceChildren();
    extraRow.replaceChildren();
    actionRow.replaceChildren();
    game.keyBindings = [];

    const byValue = (a, b) => a.value - b.value;
    const shown = magnitudesForMode(settings.mode);
    const core = shown.filter(m => m.tier === 0).sort(byValue);
    const extra = shown.filter(m => m.tier > 0).sort(byValue);

    // Size each row to its keys so there are no gaps (Normal has 2 extras, the others 5)
    coreRow.style.setProperty('--cols', core.length);
    extraRow.style.setProperty('--cols', extra.length);

    // 0 and 1 get their own keys, everything else counts up from 2
    let nextKey = 0;
    const keyFor = magnitude => {
        if (magnitude.label === '0' || magnitude.label === '1') {
            return magnitude.label;
        }
        return NUMBER_KEYS[nextKey++] ?? '';
    };

    for (const [magnitudes, row] of [[core, coreRow], [extra, extraRow]]) {
        for (const magnitude of magnitudes) {
            const key = keyFor(magnitude);
            const button = createKey(key, magnitude.label, 'key', () => {
                submitGuess({ isUndefined: false, label: magnitude.label, isNegative: game.negative });
            });
            row.appendChild(button);
            game.keyBindings.push({ key, button });
        }
    }

    const negateButton = createKey('&minus;', '&plusmn; negate', 'key neg', toggleNegative);
    negateButton.id = 'negBtn';
    negateButton.setAttribute('aria-pressed', 'false');
    actionRow.appendChild(negateButton);

    const undefinedButton = createKey('U', 'undefined', 'key undef', () => {
        submitGuess({ isUndefined: true });
    });
    actionRow.appendChild(undefinedButton);
    game.keyBindings.push({ key: 'u', button: undefinedButton });
}

/**
 * Enables or disables every keypad button.
 */
function setKeypadDisabled(disabled) {
    for (const button of document.querySelectorAll('.pad .key')) {
        button.disabled = disabled;
    }
}

/**
 * Sets the negate toggle and updates its button and hint text.
 */
function setNegative(negative) {
    game.negative = negative;
    document.getElementById('negBtn')?.setAttribute('aria-pressed', String(negative));
    document.getElementById('sgn').innerHTML = negative ? 'answer will be <b>negative</b>' : '';
}

function toggleNegative() {
    if (!game.locked) {
        setNegative(!game.negative);
    }
}

/* ---------------- Questions ---------------- */

/**
 * Fills the queue with every function/angle pair for the mode, shuffled,
 * so nothing repeats until everything has come up once.
 */
function refillQuestions() {
    const questions = [];
    for (const fn of FUNCTIONS_BY_MODE[settings.mode]) {
        for (const angle of ANGLES) {
            questions.push({ fn, angle });
        }
    }

    // Fisher-Yates shuffle
    for (let i = questions.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [questions[i], questions[j]] = [questions[j], questions[i]];
    }

    game.questions = questions;
}

/**
 * Shows the next question and unlocks the keypad.
 */
function showNextQuestion() {
    if (game.questions.length === 0) {
        refillQuestions();
    }
    game.current = game.questions.pop();

    const { fn, angle } = game.current;
    document.getElementById('prompt').innerHTML =
        `<span class="fn">${fn}</span>(${angleToHtml(angle, settings.unit)})`;

    showFeedback('', '');
    setNegative(false);
    game.locked = false;
    setKeypadDisabled(false);
}

/**
 * Colors the stage and shows the verdict text.
 * status is 'ok', 'no', or '' to clear.
 */
function showFeedback(status, text) {
    const verdict = document.getElementById('verdict');
    document.getElementById('stage').className = `stage ${status}`;
    verdict.className = `verdict ${status}`;
    verdict.textContent = text;
}

/**
 * Records a miss so it can be listed on the results screen.
 */
function recordMiss(question, answer) {
    const id = `${question.fn}@${question.angle.degrees}`;
    const miss = game.misses.get(id) ?? { ...question, answer, count: 0 };
    miss.count++;
    game.misses.set(id, miss);
}

/**
 * Grades a guess, shows feedback, and queues the next question.
 */
function submitGuess(guess) {
    if (game.locked || !game.running) {
        return;
    }

    const { fn, angle } = game.current;
    const answer = evaluate(fn, angle.degrees);

    game.asked++;
    game.locked = true;
    setKeypadDisabled(true);

    let pause;
    if (isCorrect(guess, answer)) {
        game.score++;
        game.streak++;
        game.bestStreak = Math.max(game.bestStreak, game.streak);
        showFeedback('ok', '✓');
        pause = CORRECT_PAUSE_MS;
    } else {
        game.streak = 0;
        recordMiss(game.current, answer);
        showFeedback('no', `= ${answerToText(answer)}`);
        pause = WRONG_PAUSE_MS;
    }

    updateHud();
    game.nextQuestionTimer = setTimeout(showNextQuestion, pause);
}

function updateHud() {
    document.getElementById('vScore').textContent = game.score;
    document.getElementById('vStreak').textContent = game.streak;
}

/* ---------------- Clock ---------------- */

/**
 * Updates the time display and bar. Ends the run when time is up.
 */
function updateClock() {
    const remaining = game.endsAt - Date.now();
    const percent = Math.max(0, remaining / (settings.seconds * 1000) * 100);

    document.getElementById('vTime').textContent = formatTime(remaining);
    document.getElementById('barFill').style.width = `${percent}%`;

    if (remaining <= 0) {
        finishRun();
    }
}

function stopTimers() {
    clearInterval(game.clockTimer);
    clearTimeout(game.nextQuestionTimer);
}

/* ---------------- Screens ---------------- */

/**
 * Shows one of 'setup', 'play' or 'results' and hides the others.
 */
function showScreen(name) {
    for (const id of ['setup', 'play', 'results']) {
        document.getElementById(id).hidden = id !== name;
    }
}

function isScreenShown(name) {
    return !document.getElementById(name).hidden;
}

/**
 * Resets the game and starts a new timed run.
 */
function startRun() {
    stopTimers();

    game.running = true;
    game.score = 0;
    game.asked = 0;
    game.streak = 0;
    game.bestStreak = 0;
    game.misses = new Map();

    refillQuestions();
    buildKeypad();
    updateHud();
    showScreen('play');

    game.startedAt = Date.now();
    game.endsAt = game.startedAt + settings.seconds * 1000;
    updateClock();
    game.clockTimer = setInterval(updateClock, CLOCK_TICK_MS);

    showNextQuestion();
}

/**
 * Stops the run and fills in the results screen.
 */
function finishRun() {
    stopTimers();
    game.running = false;
    game.locked = true;
    showScreen('results');

    // Use time actually played, so ending early doesn't skew the rate
    const playedMs = Math.min(Date.now(), game.endsAt) - game.startedAt;
    const minutes = Math.max(playedMs, 1000) / 60000;
    const accuracy = game.asked ? `${Math.round(game.score / game.asked * 100)}%` : '—';

    document.getElementById('rScore').textContent = game.score;
    document.getElementById('rStreak').textContent = game.bestStreak;
    document.getElementById('rAcc').textContent = accuracy;
    document.getElementById('rRate').textContent = Math.round(game.score / minutes);

    renderMisses();
}

/**
 * Lists missed questions, most-missed first.
 */
function renderMisses() {
    const list = document.getElementById('misslist');
    list.replaceChildren();

    const misses = [...game.misses.values()].sort((a, b) => b.count - a.count);
    document.getElementById('missed').hidden = misses.length === 0;

    for (const miss of misses) {
        const item = document.createElement('div');
        item.className = 'miss';
        const times = miss.count > 1 ? ` <span>&times;${miss.count}</span>` : '';
        item.innerHTML =
            `<em>${miss.fn}(${angleToText(miss.angle, settings.unit)})</em> = ` +
            `${answerToText(miss.answer)}${times}`;
        list.appendChild(item);
    }
}

/* ---------------- Keyboard ---------------- */

/**
 * Enter starts a run from the setup or results screen.
 * During a run: number keys and U answer, - or N toggles negate.
 */
function handleKeydown(event) {
    // Leave browser shortcuts (Cmd+1, Ctrl+R, ...) alone
    if (event.metaKey || event.ctrlKey || event.altKey) {
        return;
    }

    if (!game.running) {
        // A focused button (a chip, "Settings", ...) handles Enter itself
        const onButton = event.target.closest('button');
        if (event.key === 'Enter' && !onButton && (isScreenShown('setup') || isScreenShown('results'))) {
            event.preventDefault();
            startRun();
        }
        return;
    }

    const key = event.key.toLowerCase();
    if (key === '-' || key === '_' || key === 'n') {
        event.preventDefault();
        toggleNegative();
        return;
    }

    const binding = game.keyBindings.find(b => b.key === key);
    if (binding && !binding.button.disabled) {
        event.preventDefault();
        binding.button.click();
    }
}

/* ---------------- Wiring ---------------- */

setupChipGroup('modeChips', 'mode', value => { settings.mode = value; });
setupChipGroup('timeChips', 'secs', value => { settings.seconds = Number(value); });
setupChipGroup('unitChips', 'unit', value => { settings.unit = value; });

document.getElementById('startBtn').addEventListener('click', startRun);
document.getElementById('againBtn').addEventListener('click', startRun);
document.getElementById('quitBtn').addEventListener('click', finishRun);
document.getElementById('backBtn').addEventListener('click', () => showScreen('setup'));
document.addEventListener('keydown', handleKeydown);

buildKeypad();
