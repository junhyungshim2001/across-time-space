// 샌프란 링 게임: 30초 동안 케이블카로 링을 먹어 점수를 겨룹니다.
// 유니티와 견주면 이렇습니다.
//   Update()          → update(elapsed)   : scene.js가 화면을 그릴 때마다 한 번 부릅니다
//   Instantiate/Destroy → group.add / group.remove
//   Prefab            → makeRing()        : 링 하나를 만들어 돌려주는 함수
//   OnTriggerEnter    → 직접 거리 비교     : 물리 엔진이 없어서 "차와 링의 거리"를 매번 계산합니다
//   Canvas UI         → HTML 글자         : 점수와 시간은 3D가 아니라 index.html의 div입니다
import * as THREE from 'three';
import { cableCars, ROUTE, routePosition } from './cablecar.js?v=20261214m';   // scene.js와 똑같은 주소여야 같은 케이블카를 씁니다
import { control } from './control.js?v=20261214m';   // 조종 방식: 센서 / 시뮬레이션 (모든 파일이 똑같은 주소를 써야 같은 것을 봅니다)

// ───────── 게임 규칙 (숫자만 바꾸면 난이도가 바뀝니다) ─────────
const GAME_SECONDS = 30;          // 한 판의 길이
const COUNTDOWN_SECONDS = 3;      // 시작 전 3, 2, 1
// life: 떠 있는 시간(초). chance: 나올 확률 (셋을 더하면 1)
const RING_TYPES = [
  { name: '초록', points: 10, color: '#5dff8f', life: 7.0, chance: 0.55 },
  { name: '분홍', points: 20, color: '#ff6ad5', life: 5.5, chance: 0.30 },
  { name: '금',   points: 30, color: '#ffd24a', life: 4.0, chance: 0.15 },
];
const MAX_RINGS_PER_LANE = 3;     // 한 차선에 동시에 떠 있는 링 수
const SPAWN_GAP = [1.0, 2.0];     // 다음 링이 나올 때까지 기다리는 시간 (초, 이 사이에서 무작위)
const CATCH_RANGE = 0.03;         // 차와 링의 위치(p) 차이가 이보다 작으면 "먹었다" (경로 전체가 1)
const SAFE_FROM_CAR = 0.12;       // 차 바로 앞에는 링을 만들지 않습니다 (나오자마자 먹히지 않게)
const SAFE_FROM_RING = 0.09;      // 같은 차선의 링끼리 떨어져 있어야 하는 거리
const RING_RADIUS = 0.1;          // 링 크기
const RING_TUBE = 0.014;          // 링 굵기
const RING_LIFT = 0.09;           // 바닥에서 링 중심까지 높이 (차 몸통 가운데)
const BLINK_SECONDS = 1.2;        // 사라지기 전 깜빡이는 시간

const ringShape = new THREE.TorusGeometry(RING_RADIUS, RING_TUBE, 10, 36);   // 모양은 하나만 만들어 같이 씁니다

function pickType() {
  let roll = Math.random();
  for (const type of RING_TYPES) { if (roll < type.chance) return type; roll -= type.chance; }
  return RING_TYPES[0];
}
const randomBetween = (low, high) => low + Math.random() * (high - low);

function createRingGame() {
  const group = new THREE.Group();          // 링을 모두 담는 묶음. scene.js가 샌프란 장면에 넣습니다
  const $ = id => document.getElementById(id);
  // 차선마다 따로 가지는 상태 (점수, 떠 있는 링, 다음 링까지 남은 시간)
  const lanes = cableCars.cars.map(car => ({ car, score: 0, rings: [], spawnIn: 0 }));
  let state = 'idle';                       // idle(대기) → countdown(3,2,1) → playing(진행) → ended(결과)
  let timeLeft = 0;
  let countdownLeft = 0;

  // 링 하나를 만듭니다 (유니티의 프리팹 역할)
  function makeRing(type, p, x) {
    const material = new THREE.MeshBasicMaterial({ color: type.color, transparent: true });
    const mesh = new THREE.Mesh(ringShape, material);
    routePosition(p, x, mesh.position);     // 케이블카와 같은 경로 공식으로 자리를 구합니다
    mesh.position.y += RING_LIFT;
    mesh.rotation.x = -THREE.MathUtils.degToRad(Math.abs(ROUTE.pitchDeg));   // 언덕 기울기만큼 눕혀서 길과 직각이 되게
    return { type, p, age: 0, mesh };
  }

  function removeRing(lane, ring) {
    group.remove(ring.mesh);
    ring.mesh.material.dispose();
    lane.rings.splice(lane.rings.indexOf(ring), 1);
  }
  function clearRings() {
    for (const lane of lanes) for (const ring of [...lane.rings]) removeRing(lane, ring);
  }

  // 차와 다른 링에서 떨어진 빈자리를 찾아 링을 하나 띄웁니다
  function spawn(lane) {
    for (let attempt = 0; attempt < 12; attempt++) {
      const p = randomBetween(0.06, 0.96);
      if (Math.abs(p - lane.car.p) < SAFE_FROM_CAR) continue;
      if (lane.rings.some(ring => Math.abs(ring.p - p) < SAFE_FROM_RING)) continue;
      const ring = makeRing(pickType(), p, lane.car.x);
      lane.rings.push(ring);
      group.add(ring.mesh);
      return;
    }
  }

  // ───────── 화면 글자 (HUD) ─────────
  function showScore(lane, gained) {
    const box = $(`gameScore_${lane.car.key}`);
    if (!box) return;
    box.textContent = lane.score;
    if (!gained) return;
    const pop = document.createElement('i');          // "+30" 같은 글자를 잠깐 띄웁니다
    pop.textContent = `+${gained.points}`;
    pop.style.color = gained.color;
    box.parentElement.append(pop);
    setTimeout(() => pop.remove(), 900);
  }
  function showTime() { if ($('gameTime')) $('gameTime').textContent = Math.ceil(timeLeft); }
  function showBig(text) {
    const big = $('gameBig');
    if (!big) return;
    big.hidden = !text;
    big.textContent = text || '';
  }

  // ───────── 게임 흐름 ─────────
  function start() {
    clearRings();
    if (cableCars.simulating) $('simBtn')?.click();   // 자동 움직임이 켜져 있으면 끄고 시작합니다
    cableCars.reset();                                // 두 대 모두 출발점으로
    for (const lane of lanes) { lane.score = 0; lane.spawnIn = randomBetween(0.2, 0.8); showScore(lane); }
    timeLeft = GAME_SECONDS;
    countdownLeft = COUNTDOWN_SECONDS;
    state = 'countdown';
    showTime();
    if ($('gameHud')) $('gameHud').hidden = false;
    if ($('gameResult')) $('gameResult').hidden = true;
    if ($('gameBtn')) $('gameBtn').textContent = '게임 그만하기';
    document.body.classList.add('game-split');        // 반반 화면: 다른 상자들을 숨깁니다 (index.html의 CSS)
    control.show('ud');                               // 조종 방식 토글과 화면 키패드 (링 게임은 위아래 키만)
  }

  function finish() {
    state = 'ended';
    control.hide(); cableCars.setManual(false);
    clearRings();
    showBig('');
    document.body.classList.remove('game-split');     // 화면을 다시 하나로
    if ($('gameHud')) $('gameHud').hidden = true;
    const [first, second] = [...lanes].sort((a, b) => b.score - a.score);
    const tie = first.score === second.score;
    if ($('gameWinner')) {
      $('gameWinner').textContent = tie ? '무승부!' : `${first.car.label} 승리!`;
      $('gameWinner').style.color = tie ? '#e6eef5' : first.car.color;
    }
    if ($('gameFinal')) $('gameFinal').textContent = [...lanes].sort((a, b) => a.car.x - b.car.x)   // 화면과 같은 순서 (왼쪽 차선 먼저)
      .map(lane => `${lane.car.label} ${lane.score}점`).join('  :  ');
    if ($('gameResult')) $('gameResult').hidden = false;
    if ($('gameBtn')) $('gameBtn').textContent = '링 게임 시작 (30초)';
  }

  // 게임을 완전히 끕니다 (그만하기 버튼, 결과 닫기, 장면에서 나갈 때)
  function stop() {
    state = 'idle';
    control.hide(); cableCars.setManual(false);
    clearRings();
    showBig('');
    document.body.classList.remove('game-split');
    if ($('gameHud')) $('gameHud').hidden = true;
    if ($('gameResult')) $('gameResult').hidden = true;
    if ($('gameBtn')) $('gameBtn').textContent = '링 게임 시작 (30초)';
  }

  // 매 프레임 한 번 (유니티의 Update). elapsed는 지난 프레임부터 흐른 시간(초)입니다.
  function update(elapsed) {
    if (state === 'idle' || state === 'ended') return;
    const dt = Math.min(elapsed, 0.1);                // 창을 가렸다 돌아와도 시간이 한꺼번에 흐르지 않게

    // 시뮬레이션 모드: 왼쪽 차선은 W/S, 오른쪽 차선은 ↑/↓. 앞(위 키)이 언덕 아래(-Z)입니다.
    const sim = control.mode === 'sim';
    cableCars.setManual(sim);
    if (sim) for (const lane of lanes) cableCars.setManualSpeed(lane.car.key, control.axis(lane.car.key === 'mpu' ? 'left' : 'right').y);

    if (state === 'countdown') {
      countdownLeft -= dt;
      for (const lane of lanes) lane.car.p = 0;       // 출발 신호 전에는 출발점에 붙잡아 둡니다
      showBig(countdownLeft > 0 ? String(Math.ceil(countdownLeft)) : '');
      if (countdownLeft <= 0) state = 'playing';
      return;
    }

    timeLeft -= dt;
    if (timeLeft <= 0) { timeLeft = 0; showTime(); finish(); return; }
    showTime();

    for (const lane of lanes) {
      // 1) 새 링 띄우기
      lane.spawnIn -= dt;
      if (lane.spawnIn <= 0) {
        if (lane.rings.length < MAX_RINGS_PER_LANE) spawn(lane);
        lane.spawnIn = randomBetween(...SPAWN_GAP);
      }
      // 2) 링마다: 먹었는지, 시간이 다 됐는지, 어떻게 보일지
      for (const ring of [...lane.rings]) {
        ring.age += dt;
        if (Math.abs(lane.car.p - ring.p) < CATCH_RANGE) {            // 충돌 판정: 경로 위 거리 비교
          lane.score += ring.type.points;
          showScore(lane, ring.type);
          removeRing(lane, ring);
          continue;
        }
        const remaining = ring.type.life - ring.age;
        if (remaining <= 0) { removeRing(lane, ring); continue; }     // 시간이 다 되면 사라집니다
        const grow = Math.min(1, ring.age / 0.25);                    // 처음 0.25초 동안 커지며 나타남
        ring.mesh.scale.setScalar(grow * (1 + Math.sin(ring.age * 6) * 0.05));
        ring.mesh.material.opacity = remaining < BLINK_SECONDS        // 사라지기 직전에는 깜빡입니다
          ? 0.35 + 0.65 * Math.abs(Math.sin(ring.age * 12)) : 1;
      }
    }
  }

  // 점수판 아래에 "어떤 링이 몇 점인지"를 적습니다. 위의 RING_TYPES에서 만들기 때문에 규칙을 바꾸면 같이 바뀝니다.
  for (const legend of document.querySelectorAll('#gameHud .legend')) {
    legend.innerHTML = RING_TYPES.map(type => `<u style="color:${type.color}">${type.points}</u>`).join('');
  }

  // 버튼 연결 (index.html에 버튼이 있을 때만)
  $('gameBtn')?.addEventListener('click', () => (state === 'idle' || state === 'ended' ? start() : stop()));
  $('gameAgain')?.addEventListener('click', start);
  $('gameClose')?.addEventListener('click', stop);
  $('gameQuit')?.addEventListener('click', stop);

  return {
    group, start, stop, update, lanes,
    get state() { return state; },
    get split() { return state === 'countdown' || state === 'playing'; },   // 반반 화면으로 그릴 때인지 (scene.js가 봅니다)
    get timeLeft() { return timeLeft; },
  };
}

export const ringGame = createRingGame();
window.__game = ringGame;   // 콘솔에서 들여다볼 때 씁니다
