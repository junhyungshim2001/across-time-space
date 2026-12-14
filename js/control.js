// 게임 조종 방식 고르기: 센서(MPU6050 · 폰) 또는 시뮬레이션(키보드 · 화면 버튼)
// 세 게임(링, 술래잡기, 축구)이 이 파일 하나를 같이 씁니다.
// 유니티와 견주면: Input.GetAxis("Horizontal") 처럼 "지금 입력이 얼마인가"를 한곳에서 물어보는 역할입니다.
//   센서 모드       → 게임이 MQTT로 온 기울기 값을 씁니다 (이 파일은 0을 돌려줍니다)
//   시뮬레이션 모드 → 게임이 axis()의 값을 씁니다. 왼쪽 화면은 W A S D, 오른쪽 화면은 방향키입니다.

const SENSOR_FRESH_MS = 3000;     // 이 시간 안에 센서 값이 왔으면 "센서가 연결돼 있다"고 봅니다
const SIDES = {
  left:  { up: 'KeyW',    down: 'KeyS',      left: 'KeyA',      right: 'KeyD' },
  right: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' },
};
const GAME_KEYS = new Set(Object.values(SIDES).flatMap(keys => Object.values(keys)));

function createControl() {
  const $ = id => document.getElementById(id);
  const held = new Set();         // 지금 눌려 있는 키 (실제 키보드와 화면 버튼이 같은 곳에 적힙니다)
  let mode = 'sim';               // 'sensor' 또는 'sim'
  let picked = false;             // 사용자가 직접 골랐는지. 고른 뒤에는 자동으로 바꾸지 않습니다
  let shown = false;              // 게임 중인지 (토글과 키패드가 보이는 동안만 키를 받습니다)
  let lastSensorAt = -Infinity;

  const sensorFresh = () => performance.now() - lastSensorAt < SENSOR_FRESH_MS;

  // 화면을 지금 상태에 맞춥니다
  function paint() {
    const bar = $('modeBar');
    if (!bar) return;
    bar.hidden = !shown;
    for (const button of bar.querySelectorAll('button[data-mode]')) button.classList.toggle('on', button.dataset.mode === mode);
    for (const pad of document.querySelectorAll('.pad')) {
      pad.hidden = !shown || mode !== 'sim';
      for (const key of pad.querySelectorAll('button')) key.classList.toggle('on', held.has(key.dataset.code));
    }
    const note = $('modeNote');
    if (note) note.textContent = mode === 'sim' ? '센서 없이 플레이' : sensorFresh() ? '센서 신호 받는 중' : '센서 신호 없음';
  }

  function setMode(next, byUser = false) {
    if (next !== 'sensor' && next !== 'sim') return;
    mode = next;
    if (byUser) picked = true;
    held.clear();                 // 모드를 바꿀 때 눌려 있던 키는 모두 뗍니다
    paint();
  }

  // 게임이 시작할 때 부릅니다. axes: 'all'(상하좌우) 또는 'ud'(위아래만: 링 게임)
  function show(axes = 'all') {
    shown = true;
    if (!picked) mode = sensorFresh() ? 'sensor' : 'sim';   // 센서가 연결돼 있으면 센서, 없으면 시뮬레이션으로 시작
    for (const pad of document.querySelectorAll('.pad')) pad.dataset.axes = axes;
    held.clear();
    paint();
  }
  // 게임이 끝날 때 부릅니다
  function hide() { shown = false; held.clear(); paint(); }

  // 이 화면(side: 'left' 또는 'right')의 지금 입력. x: 오른쪽 +, y: 앞 +. 센서 모드에서는 0입니다.
  function axis(side, out = { x: 0, y: 0 }) {
    const keys = SIDES[side];
    if (mode !== 'sim' || !shown || !keys) { out.x = 0; out.y = 0; return out; }
    out.x = (held.has(keys.right) ? 1 : 0) - (held.has(keys.left) ? 1 : 0);
    out.y = (held.has(keys.up) ? 1 : 0) - (held.has(keys.down) ? 1 : 0);
    return out;
  }

  // MQTT로 센서 값이 올 때마다 부릅니다 (mqtt.js)
  function sensorSeen() { lastSensorAt = performance.now(); }

  // ───────── 실제 키보드 ─────────
  window.addEventListener('keydown', event => {
    if (!shown || mode !== 'sim' || !GAME_KEYS.has(event.code)) return;
    if (event.target instanceof HTMLInputElement) return;
    event.preventDefault();       // 방향키로 화면이 밀리지 않게
    if (!held.has(event.code)) { held.add(event.code); paint(); }
  });
  window.addEventListener('keyup', event => { if (held.delete(event.code)) paint(); });
  window.addEventListener('blur', () => { held.clear(); paint(); });

  // ───────── 화면 버튼 (마우스와 터치) ─────────
  for (const key of document.querySelectorAll('.pad button')) {
    const press = event => {
      event.preventDefault();
      try { key.setPointerCapture(event.pointerId); } catch { /* 잡지 못해도 버튼은 눌립니다 */ }   // 손가락이 버튼 밖으로 나가도 뗄 때까지 이 버튼이 받습니다
      held.add(key.dataset.code); paint();
    };
    const release = () => { if (held.delete(key.dataset.code)) paint(); };
    key.addEventListener('pointerdown', press);
    key.addEventListener('pointerup', release);
    key.addEventListener('pointercancel', release);
    key.addEventListener('lostpointercapture', release);
    key.addEventListener('contextmenu', event => event.preventDefault());
  }
  for (const button of document.querySelectorAll('#modeBar button[data-mode]')) {
    button.addEventListener('click', () => { setMode(button.dataset.mode, true); button.blur(); });
  }
  setInterval(() => { if (shown) paint(); }, 500);   // "센서 신호 없음" 글자를 최신으로

  return {
    show, hide, setMode, axis, sensorSeen,
    get mode() { return mode; },
    get shown() { return shown; },
    held,                         // 콘솔에서 들여다볼 때 씁니다
  };
}

// 페이지 전체에서 하나만 씁니다 (세 게임과 MQTT 쪽이 같은 상태를 봅니다)
export const control = createControl();
window.__control = control;
