"use strict";

(() => {
  // ===== Константы =====
  const GRID_SIZE = 20;            // количество клеток по стороне
  const BASE_CELL = 20;            // базовый размер клетки (canvas 400x400)
  const CANVAS_SIZE = GRID_SIZE * BASE_CELL;
  const START_INTERVAL = 200;      // мс между шагами в начале
  const MIN_INTERVAL = 60;         // минимальный интервал (макс. скорость)
  const SPEEDUP_PER_FOOD = 6;      // ускорение на каждое съеденное блюдо, мс
  const POINTS_PER_FOOD = 10;
  const STORAGE_KEY = "snake-high-score";

  const DIRECTIONS = {
    up:    { x: 0, y: -1 },
    down:  { x: 0, y: 1 },
    left:  { x: -1, y: 0 },
    right: { x: 1, y: 0 },
  };
  const OPPOSITE = { up: "down", down: "up", left: "right", right: "left" };

  // ===== DOM-элементы =====
  const canvas = document.getElementById("gameCanvas");
  const ctx = canvas.getContext("2d");
  const scoreEl = document.getElementById("score");
  const highScoreEl = document.getElementById("highScore");
  const welcomeScreen = document.getElementById("welcomeScreen");
  const gameOverScreen = document.getElementById("gameOverScreen");
  const pauseScreen = document.getElementById("pauseScreen");
  const finalScoreEl = document.getElementById("finalScore");
  const finalLengthEl = document.getElementById("finalLength");
  const finalHighScoreEl = document.getElementById("finalHighScore");
  const newRecordRow = document.getElementById("newRecordRow");
  const startBtn = document.getElementById("startBtn");
  const restartBtn = document.getElementById("restartBtn");
  const resumeBtn = document.getElementById("resumeBtn");
  const pauseBtn = document.getElementById("pauseBtn");
  const touchButtons = document.querySelectorAll(".touch-btn");

  // Настроим canvas под реальный размер сетки
  canvas.width = CANVAS_SIZE;
  canvas.height = CANVAS_SIZE;

  // ===== Состояние игры =====
  const state = {
    phase: "idle", // idle | running | paused | gameover
    snake: [],     // [{x, y}, ...], голова в конце массива
    food: null,    // {x, y}
    direction: null,
    pendingDirection: null, // направление, применится на следующем шаге
    score: 0,
    highScore: loadHighScore(),
    interval: START_INTERVAL,
    lastStepTime: 0,
    rafId: null,
  };

  // ===== Рекорд =====
  function loadHighScore() {
    try {
      const raw = localStorage.getItem(STORAGE_KEY);
      const value = parseInt(raw, 10);
      return Number.isFinite(value) && value >= 0 ? value : 0;
    } catch {
      return 0; // localStorage может быть недоступен (file://, приватный режим)
    }
  }

  function saveHighScore(value) {
    try {
      localStorage.setItem(STORAGE_KEY, String(value));
    } catch {
      /* игнорируем: рекорд не сохранится, но игра продолжает работать */
    }
  }

  // ===== Игровая логика =====
  function createSnake() {
    const cx = Math.floor(GRID_SIZE / 2);
    const cy = Math.floor(GRID_SIZE / 2);
    return [
      { x: cx, y: cy + 1 },
      { x: cx, y: cy },
      { x: cx, y: cy - 1 },
    ];
  }

  function isCellFree(snake, x, y) {
    return !snake.some((seg) => seg.x === x && seg.y === y);
  }

  function spawnFood(snake) {
    const free = [];
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        if (isCellFree(snake, x, y)) free.push({ x, y });
      }
    }
    if (free.length === 0) return null; // змейка заполнила всё поле — победа
    return free[Math.floor(Math.random() * free.length)];
  }

  function resetGame() {
    stopGameLoop();
    state.snake = createSnake();
    state.food = spawnFood(state.snake);
    state.direction = "up";
    state.pendingDirection = null;
    state.score = 0;
    state.interval = START_INTERVAL;
    state.lastStepTime = 0;
    updateScoreDisplay();
  }

  function startGame() {
    if (state.phase === "running") return; // защита от двойного запуска
    resetGame();
    state.phase = "running";
    hideAllScreens();
    pauseBtn.textContent = "Пауза";
    startGameLoop();
  }

  function togglePause() {
    if (state.phase === "running") {
      stopGameLoop();
      state.phase = "paused";
      pauseScreen.classList.remove("hidden");
      pauseBtn.textContent = "Продолжить";
    } else if (state.phase === "paused") {
      hideAllScreens();
      state.phase = "running";
      pauseBtn.textContent = "Пауза";
      // сброс времени, чтобы шаг не произошёл мгновенно после паузы
      state.lastStepTime = performance.now();
      startGameLoop();
    }
  }

  function endGame() {
    stopGameLoop();
    state.phase = "gameover";

    const isRecord = state.score > state.highScore;
    if (isRecord) {
      state.highScore = state.score;
      saveHighScore(state.highScore);
    }

    finalScoreEl.textContent = state.score;
    finalLengthEl.textContent = state.snake.length;
    finalHighScoreEl.textContent = state.highScore;
    newRecordRow.style.display = isRecord ? "flex" : "none";
    updateScoreDisplay();
    gameOverScreen.classList.remove("hidden");
    pauseBtn.textContent = "Пауза";
  }

  // pendingDirection хранит одно направление; противоположное отклоняется.
  function queueDirection(dir) {
    if (state.phase !== "running") return;
    if (!DIRECTIONS[dir]) return;

    // Отклоняем направление, если оно совпадает с уже запланированным
    // (pendingDirection || direction) ИЛИ является противоположным
    // фактическому направлению змейки. Без второй проверки за один тик
    // можно было поставить два поворота подряд (например, при движении
    // вверх: влево, затем вниз) и развернуться на 180°.
    const reference = state.pendingDirection || state.direction;
    if (dir === reference || dir === OPPOSITE[state.direction]) return;
    state.pendingDirection = dir;
  }

  function step() {
    // применяем отложенное направление
    if (state.pendingDirection) {
      state.direction = state.pendingDirection;
      state.pendingDirection = null;
    }

    const head = state.snake[state.snake.length - 1];
    const delta = DIRECTIONS[state.direction];
    const next = { x: head.x + delta.x, y: head.y + delta.y };

    // столкновение со стеной
    if (next.x < 0 || next.x >= GRID_SIZE || next.y < 0 || next.y >= GRID_SIZE) {
      endGame();
      return;
    }

    // столкновение с собственным телом
    // (хвост в этот момент сдвинется, поэтому проверяем без хвоста,
    //  если еды нет)
    const ateFood = state.food && next.x === state.food.x && next.y === state.food.y;
    const bodyToCheck = ateFood ? state.snake : state.snake.slice(0, -1);
    if (bodyToCheck.some((seg) => seg.x === next.x && seg.y === next.y)) {
      endGame();
      return;
    }

    state.snake.push(next);

    if (ateFood) {
      state.score += POINTS_PER_FOOD;
      state.interval = Math.max(MIN_INTERVAL, state.interval - SPEEDUP_PER_FOOD);
      updateScoreDisplay();
      const newFood = spawnFood(state.snake);
      if (!newFood) {
        // поле заполнено — победа, игра завершается
        endGame();
        return;
      }
      state.food = newFood;
    } else {
      state.snake.shift();
    }
  }

  // ===== Игровой цикл (requestAnimationFrame, единственный) =====
  function startGameLoop() {
    // гарантируем отсутствие нескольких циклов
    stopGameLoop();
    state.lastStepTime = performance.now();
    state.rafId = requestAnimationFrame(loop);
  }

  function stopGameLoop() {
    if (state.rafId !== null) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  function loop(timestamp) {
    if (state.phase !== "running") return; // цикл остановлен, не продолжаем

    if (timestamp - state.lastStepTime >= state.interval) {
      state.lastStepTime = timestamp;
      step();
      // если шаг завершил игру — цикл больше не перезапускаем
      if (state.phase !== "running") return;
    }

    draw();
    state.rafId = requestAnimationFrame(loop);
  }

  // ===== Отрисовка =====
  function draw() {
    ctx.clearRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);

    // фон — лёгкая шахматная раскраска
    ctx.fillStyle = "#1e293b";
    ctx.fillRect(0, 0, CANVAS_SIZE, CANVAS_SIZE);
    ctx.fillStyle = "#223047";
    for (let y = 0; y < GRID_SIZE; y++) {
      for (let x = 0; x < GRID_SIZE; x++) {
        if ((x + y) % 2 === 0) {
          ctx.fillRect(x * BASE_CELL, y * BASE_CELL, BASE_CELL, BASE_CELL);
        }
      }
    }

    // еда
    if (state.food) {
      ctx.fillStyle = "#f43f5e";
      ctx.beginPath();
      ctx.arc(
        state.food.x * BASE_CELL + BASE_CELL / 2,
        state.food.y * BASE_CELL + BASE_CELL / 2,
        BASE_CELL * 0.32,
        0,
        Math.PI * 2
      );
      ctx.fill();
    }

    // змейка
    const len = state.snake.length;
    state.snake.forEach((seg, i) => {
      const isHead = i === len - 1;
      const ratio = 0.35 + (0.65 * i) / Math.max(len - 1, 1); // плавный градиент
      ctx.fillStyle = isHead ? "#4ade80" : shadeSnake(ratio);
      roundRect(
        seg.x * BASE_CELL + 2,
        seg.y * BASE_CELL + 2,
        BASE_CELL - 4,
        BASE_CELL - 4,
        isHead ? 6 : 4
      );
      ctx.fill();
    });
  }

  function shadeSnake(ratio) {
    // от тёмно-зелёного к более светлому
    const r = Math.round(22 + 60 * ratio);
    const g = Math.round(140 + 60 * ratio);
    const b = Math.round(70 + 30 * ratio);
    return `rgb(${r}, ${g}, ${b})`;
  }

  function roundRect(x, y, w, h, r) {
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.lineTo(x + w - r, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + r);
    ctx.lineTo(x + w, y + h - r);
    ctx.quadraticCurveTo(x + w, y + h, x + w - r, y + h);
    ctx.lineTo(x + r, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - r);
    ctx.lineTo(x, y + r);
    ctx.quadraticCurveTo(x, y, x + r, y);
    ctx.closePath();
  }

  // ===== UI =====
  function hideAllScreens() {
    welcomeScreen.classList.add("hidden");
    gameOverScreen.classList.add("hidden");
    pauseScreen.classList.add("hidden");
  }

  function updateScoreDisplay() {
    scoreEl.textContent = state.score;
    highScoreEl.textContent = state.highScore;
  }

  // ===== Обработка ввода =====
  const KEY_TO_DIRECTION = {
    ArrowUp: "up",
    ArrowDown: "down",
    ArrowLeft: "left",
    ArrowRight: "right",
    w: "up", W: "up",
    s: "down", S: "down",
    a: "left", A: "left",
    d: "right", D: "right",
  };

  // Резервный маппинг по event.code — не зависит от раскладки клавиатуры:
  // при русской раскладке W/A/S/D печатают «ц/ф/ы/в», и event.key их не поймёт.
  const CODE_TO_DIRECTION = {
    KeyW: "up",
    KeyS: "down",
    KeyA: "left",
    KeyD: "right",
  };

  function onKeyDown(event) {
    const dir = KEY_TO_DIRECTION[event.key] || CODE_TO_DIRECTION[event.code];
    if (dir) {
      event.preventDefault(); // не скроллить страницу стрелками
      if (state.phase === "running") {
        queueDirection(dir);
      }
      return;
    }

    switch (event.key) {
      case "p": case "P": case "Escape":
        event.preventDefault();
        if (state.phase === "running" || state.phase === "paused") togglePause();
        break;
      case " ": case "Spacebar":
        event.preventDefault();
        if (state.phase === "idle") startGame();
        else if (state.phase === "gameover") startGame();
        break;
    }
  }

  function onTouchButton(event) {
    const dir = event.currentTarget.dataset.dir;
    if (dir) queueDirection(dir);
  }

  function bindInput() {
    window.addEventListener("keydown", onKeyDown);
    startBtn.addEventListener("click", startGame);
    restartBtn.addEventListener("click", startGame);
    resumeBtn.addEventListener("click", togglePause);
    pauseBtn.addEventListener("click", () => {
      if (state.phase === "gameover" || state.phase === "idle") return;
      togglePause();
    });
    touchButtons.forEach((btn) => btn.addEventListener("click", onTouchButton));
  }

  // ===== Инициализация =====
  function init() {
    if (!ctx) {
      // Canvas не поддерживается — показываем сообщение
      document.body.innerHTML =
        "<p style='color:#e2e8f0;padding:20px'>Ваш браузер не поддерживает Canvas. Обновите браузер.</p>";
      return;
    }
    bindInput();
    updateScoreDisplay();
    // рисуем стартовое поле под приветственным экраном
    state.snake = createSnake();
    state.food = spawnFood(state.snake);
    draw();
  }

  init();
})();
