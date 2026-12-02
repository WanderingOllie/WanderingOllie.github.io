const STORAGE_KEY = 'arithmeticDrill.settings';

/**
 * Operand ranges for each preset, as [aMin, aMax, bMin, bMax].
 * Addition's "standard" matches Zetamac's default.
 */
const ADD_LEVELS = {
    easy: [2, 20, 2, 20],
    standard: [2, 100, 2, 100],
    hard: [10, 999, 10, 999],
};

const MUL_LEVELS = {
    tables:   [2, 20,  2, 20],
    standard: [2, 20,  2, 100],
    hard:     [11, 25, 11, 99],
};

const gcd = (a, b) => (b ? gcd(b, a % b) : a);
const percentsUpTo = (max, keep = () => true) =>
    Array.from({ length: max }, (_, i) => i + 1).filter(keep);

/**
 * Percentages for each preset, and the largest number they're taken of.
 * Standard keeps percentages that are even or multiples of 5 (so the number
 * isn't always a round hundred), plus the useful low odd ones: 1, 3, 7, 9.
 */
const PCT_LEVELS = {
    easy: { percents: [10, 20, 25, 50, 75], max: 200 },
    standard: { percents: percentsUpTo(99, p => gcd(p, 100) > 1 || [1, 3, 7, 9].includes(p)), max: 500 },
    hard: { percents: percentsUpTo(200), max: 1000 },
};

// With negatives on, each operand independently flips sign this often
const NEGATIVE_CHANCE = 0.3;

const DEFAULT_SETTINGS = {
    seconds: 60,
    ops: { add: true, sub: true, mul: true, div: true, pct: false },
    addLevel: 'standard',
    mulLevel: 'standard',
    pctLevel: 'standard',
    negatives: false,
};

const MAX_DIGITS = 7;
const CLOCK_TICK_MS = 100;
const SLOWEST_SHOWN = 6;

/** Options picked on the setup screen. */
const settings = loadSettings();

/** Everything about the run in progress. */
const game = {
    running: false,
    current: null,          // { text, answer }
    entry: '',              // what's been typed, e.g. "-12"
    solved: [],             // { text, answer, ms } for each correct answer
    problemStartedAt: 0,
    startedAt: 0,
    endsAt: 0,
    clockTimer: null,
};

/* ---------------- Settings ---------------- */

function loadSettings() {
    const fresh = structuredClone(DEFAULT_SETTINGS);
    try {
        const saved = JSON.parse(localStorage.getItem(STORAGE_KEY));
        if (saved) {
            fresh.seconds = saved.seconds === 180 ? 180 : 60;
            Object.assign(fresh.ops, saved.ops);
            if (saved.addLevel in ADD_LEVELS) fresh.addLevel = saved.addLevel;
            if (saved.mulLevel in MUL_LEVELS) fresh.mulLevel = saved.mulLevel;
            if (saved.pctLevel in PCT_LEVELS) fresh.pctLevel = saved.pctLevel;
            fresh.negatives = saved.negatives === true;
        }
    } catch {
        // Bad or missing storage: just use the defaults
    }
    return fresh;
}

function saveSettings() {
    try {
        localStorage.setItem(STORAGE_KEY, JSON.stringify(settings));
    } catch {
        // Storage can be unavailable (private mode); not worth complaining about
    }
}

function setPressed(groupId, isPressed) {
    for (const chip of document.querySelectorAll(`#${groupId} .chip`)) {
        chip.setAttribute('aria-pressed', String(isPressed(chip.dataset)));
    }
}

/**
 * Dims a level group and disables its chips when it has no operations on.
 */
function setGroupEnabled(groupId, enabled) {
    const group = document.getElementById(groupId);
    group.classList.toggle('off', !enabled);
    for (const chip of group.querySelectorAll('.chip')) {
        chip.disabled = !enabled;
    }
}

/**
 * Syncs every chip with the current settings.
 */
function renderSettings() {
    const { ops } = settings;
    setPressed('opChips', data => ops[data.op]);
    setPressed('addChips', data => data.level === settings.addLevel);
    setPressed('mulChips', data => data.level === settings.mulLevel);
    setPressed('pctChips', data => data.level === settings.pctLevel);
    setPressed('negChips', data => (data.neg === 'on') === settings.negatives);
    setPressed('timeChips', data => Number(data.secs) === settings.seconds);

    setGroupEnabled('addGroup', ops.add || ops.sub);
    setGroupEnabled('mulGroup', ops.mul || ops.div);
    setGroupEnabled('pctGroup', ops.pct);
}

/**
 * Calls onPick with the tapped chip's data attributes, then saves and redraws.
 */
function onChipTap(groupId, onPick) {
    document.getElementById(groupId).addEventListener('click', event => {
        const chip = event.target.closest('.chip');
        if (!chip) {
            return;
        }
        onPick(chip.dataset);
        document.getElementById('setupErr').textContent = '';
        saveSettings();
        renderSettings();
    });
}

/* ---------------- Problems ---------------- */

function randomInt(min, max) {
    return min + Math.floor(Math.random() * (max - min + 1));
}

/**
 * Picks an operand from [min, max], sometimes negated if negatives are on.
 */
function randomOperand(min, max) {
    const n = randomInt(min, max);
    return settings.negatives && Math.random() < NEGATIVE_CHANCE ? -n : n;
}

/**
 * Formats a number with a real minus sign, wrapping negatives in
 * parentheses when they come after an operator, e.g. "5 − (−3)".
 */
function formatNumber(n, wrapNegative = false) {
    if (n >= 0) {
        return String(n);
    }
    const text = `−${-n}`;
    return wrapNegative ? `(${text})` : text;
}

/**
 * Builds one random problem for the given operation.
 * Subtraction and division are addition and multiplication run backwards.
 * Every preset starts at 2 or more, so division never hits zero.
 */
function makeProblem(op) {
    if (op === 'pct') {
        return makePercentProblem();
    }
    const isAddFamily = op === 'add' || op === 'sub';
    const [a1, a2, b1, b2] = isAddFamily ? ADD_LEVELS[settings.addLevel] : MUL_LEVELS[settings.mulLevel];
    const a = randomOperand(a1, a2);
    const b = randomOperand(b1, b2);

    const [left, symbol, right, answer] = {
        add: [a, '+', b, a + b],
        sub: [a + b, '−', a, b],
        mul: [a, '×', b, a * b],
        div: [a * b, '÷', a, b],
    }[op];

    return {
        text: `${formatNumber(left)} ${symbol} ${formatNumber(right, true)}`,
        answer,
    };
}

/**
 * Builds "p% of y", picking y so the answer is always a whole number.
 */
function makePercentProblem() {
    const { percents, max } = PCT_LEVELS[settings.pctLevel];
    const p = percents[Math.floor(Math.random() * percents.length)];
    // Smallest number p% of which is whole, e.g. 16% → multiples of 25
    const step = 100 / gcd(p, 100);
    const y = step * randomOperand(1, Math.floor(max / step));
    return { text: `${p}% of ${formatNumber(y)}`, answer: p * y / 100 };
}

/**
 * Picks a random enabled operation and makes a problem, avoiding
 * an immediate repeat of the one just answered.
 */
function nextProblem() {
    const ops = Object.keys(settings.ops).filter(op => settings.ops[op]);
    let problem;
    for (let tries = 0; tries < 10; tries++) {
        problem = makeProblem(ops[Math.floor(Math.random() * ops.length)]);
        if (problem.text !== game.current?.text) {
            break;
        }
    }
    return problem;
}

/* ---------------- Formatting ---------------- */

/**
 * Formats milliseconds as "M:SS".
 */
function formatTime(ms) {
    const totalSeconds = Math.max(0, Math.ceil(ms / 1000));
    const minutes = Math.floor(totalSeconds / 60);
    const seconds = String(totalSeconds % 60).padStart(2, '0');
    return `${minutes}:${seconds}`;
}

function formatSeconds(ms) {
    return `${(ms / 1000).toFixed(1)}s`;
}

/* ---------------- Answer entry ---------------- */

/**
 * Applies one key to the entry: a digit, 'neg', 'del' or 'clear'.
 * There's no submit: the problem only advances once the entry is right.
 */
function pressKey(key) {
    if (!game.running) {
        return;
    }

    const negative = game.entry.startsWith('-');
    const digits = negative ? game.entry.slice(1) : game.entry;

    if (/^[0-9]$/.test(key) && digits.length < MAX_DIGITS) {
        // A lone leading zero gets replaced rather than stacked ("05" → "5")
        game.entry = (negative ? '-' : '') + (digits === '0' ? key : digits + key);
    } else if (key === 'neg') {
        game.entry = negative ? digits : '-' + digits;
    } else if (key === 'del') {
        game.entry = game.entry.slice(0, -1);
    } else if (key === 'clear') {
        game.entry = '';
    }

    // Number('') is 0, so an empty entry must not count as answering 0
    if (game.entry !== '' && Number(game.entry) === game.current.answer) {
        recordCorrect();
    } else {
        renderEntry();
    }
}

function renderEntry() {
    document.getElementById('entry').textContent = game.entry.replace('-', '−');
    document.getElementById('negBtn').setAttribute('aria-pressed', String(game.entry.startsWith('-')));
}

/* ---------------- Game flow ---------------- */

function recordCorrect() {
    game.solved.push({
        text: game.current.text,
        answer: game.current.answer,
        ms: Date.now() - game.problemStartedAt,
    });
    document.getElementById('vScore').textContent = game.solved.length;
    showNextProblem();
}

function showNextProblem() {
    game.current = nextProblem();
    game.entry = '';
    game.problemStartedAt = Date.now();
    document.getElementById('prompt').textContent = game.current.text;
    renderEntry();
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
 * Checks the settings and starts a new timed run.
 */
function startRun() {
    if (!Object.values(settings.ops).some(Boolean)) {
        document.getElementById('setupErr').textContent = 'Pick at least one operation.';
        showScreen('setup');
        return;
    }

    clearInterval(game.clockTimer);
    game.running = true;
    game.solved = [];
    game.current = null;
    document.getElementById('vScore').textContent = 0;
    showScreen('play');

    game.startedAt = Date.now();
    game.endsAt = game.startedAt + settings.seconds * 1000;
    updateClock();
    game.clockTimer = setInterval(updateClock, CLOCK_TICK_MS);

    showNextProblem();
}

/**
 * Stops the run and fills in the results screen.
 */
function finishRun() {
    if (!game.running) {
        return;
    }
    clearInterval(game.clockTimer);
    game.running = false;
    showScreen('results');

    // Use time actually played, so ending early doesn't skew the rate
    const playedMs = Math.min(Date.now(), game.endsAt) - game.startedAt;
    const minutes = Math.max(playedMs, 1000) / 60000;
    const times = game.solved.map(s => s.ms);
    const score = times.length;

    document.getElementById('rScore').textContent = score;
    document.getElementById('rRate').textContent = Math.round(score / minutes);
    document.getElementById('rAvg').textContent =
        score ? formatSeconds(times.reduce((a, b) => a + b, 0) / score) : '—';
    document.getElementById('rBest').textContent = score ? formatSeconds(Math.min(...times)) : '—';

    renderSlowest();
}

/**
 * Lists the problems that took longest to answer.
 */
function renderSlowest() {
    const list = document.getElementById('slowlist');
    list.replaceChildren();

    const slowest = [...game.solved].sort((a, b) => b.ms - a.ms).slice(0, SLOWEST_SHOWN);
    document.getElementById('slowest').hidden = slowest.length === 0;

    for (const problem of slowest) {
        const item = document.createElement('div');
        item.className = 'slow';
        item.innerHTML =
            `<em>${problem.text}</em> = ${formatNumber(problem.answer)} ` +
            `<span>${formatSeconds(problem.ms)}</span>`;
        list.appendChild(item);
    }
}

/* ---------------- Keyboard ---------------- */

const KEYBOARD_KEYS = {
    '-': 'neg', '_': 'neg', 'n': 'neg',
    'backspace': 'del', 'delete': 'del',
    'escape': 'clear',
};

/**
 * Enter starts a run from the setup or results screen.
 * During a run: digits type, - or N negates, Backspace deletes, Esc clears.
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
    const action = /^[0-9]$/.test(key) ? key : KEYBOARD_KEYS[key];
    if (action) {
        event.preventDefault();
        pressKey(action);
    }
}

/* ---------------- Wiring ---------------- */

onChipTap('opChips', data => { settings.ops[data.op] = !settings.ops[data.op]; });
onChipTap('addChips', data => { settings.addLevel = data.level; });
onChipTap('mulChips', data => { settings.mulLevel = data.level; });
onChipTap('pctChips', data => { settings.pctLevel = data.level; });
onChipTap('negChips', data => { settings.negatives = data.neg === 'on'; });
onChipTap('timeChips', data => { settings.seconds = Number(data.secs); });

const pad = document.getElementById('pad');
// Keep focus off the keys, so Space/Enter can't re-press the last one
pad.addEventListener('mousedown', event => event.preventDefault());
pad.addEventListener('click', event => {
    const key = event.target.closest('.key');
    if (key) {
        pressKey(key.dataset.key);
    }
});

document.getElementById('startBtn').addEventListener('click', startRun);
document.getElementById('againBtn').addEventListener('click', startRun);
document.getElementById('quitBtn').addEventListener('click', finishRun);
document.getElementById('backBtn').addEventListener('click', () => showScreen('setup'));
document.addEventListener('keydown', handleKeydown);

renderSettings();
