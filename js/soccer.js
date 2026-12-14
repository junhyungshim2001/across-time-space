// 버지니아 비치 미니 축구: 먼저 2골을 넣는 사람이 이깁니다. 하키처럼 공이 코트 벽에 맞으면 튕겨 나옵니다.
// 유니티와 견주면 이렇습니다.
//   Update()              → update(elapsed)    : scene.js가 화면을 그릴 때마다 한 번 부릅니다
//   Rigidbody(공)         → ball.vx, ball.vz   : 속도를 직접 들고 있다가, 매 프레임 "자리 += 속도 × 시간"을 합니다
//   Physic Material       → BALL_FRICTION, WALL_BOUNCE : 마찰과 튕기는 정도를 숫자로 정합니다
//   OnCollisionEnter      → 거리 비교           : 몸(원)과 공(원)의 거리가 반지름의 합보다 가까우면 닿은 것입니다
//   SetActive(true)       → props.visible      : 게임을 시작하면 코트·골대·공이 나타납니다
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { control, tiltToMove } from './control.js?v=20261215b';   // 조종 방식: 센서 / 시뮬레이션 (모든 파일이 똑같은 주소를 써야 같은 것을 봅니다)

// ───────── 게임 규칙 (숫자만 바꾸면 느낌이 바뀝니다) ─────────
const GOALS_TO_WIN = 2;           // 먼저 이만큼 넣으면 승리
const COUNTDOWN_SECONDS = 3;      // 시작 전 3, 2, 1
const GOAL_PAUSE = 2.6;           // 골이 들어간 뒤 쉬는 시간 (초). 마지막 1초에 자리를 다시 잡습니다
const BASE_SPEED = 4.2;           // 캐릭터가 1초에 가는 거리 (코트 가로가 14)
const CHAR_HEIGHT = 1.25;         // 캐릭터 키
const BODY_RADIUS = 0.38;         // 캐릭터의 몸 반지름 (콜라이더)
const BALL_RADIUS = 0.22;         // 공 반지름
const KICK_POP = 2.6;             // 공이 몸에 닿으면, 몸보다 이만큼 더 빠르게 앞으로 튕겨 나갑니다
const STEER = 0.8;                // 튕기는 방향에 "달리는 방향"을 섞는 정도 (0이면 순수하게 닿은 각도대로)
const BALL_FRICTION = 1.3;        // 모래 위에서 공이 느려지는 정도 (클수록 빨리 멈춤)
const WALL_BOUNCE = 0.8;          // 벽에 맞고 나올 때 남는 속도의 비율
const MAX_BALL_SPEED = 11;        // 공의 최고 속도
const DEAD_DEG = 6;               // 이 각도보다 덜 기울이면 가만히 있습니다
const FULL_DEG = 25;              // 이 각도 이상 기울이면 최고 속도
const SENSOR_TIMEOUT_MS = 700;    // 이 시간 동안 센서 값이 안 오면 멈춥니다
const FORWARD_SIGN = { phone: -1 };   // 폰의 앞뒤 기울기(beta) 부호. MPU6050의 방향은 control.js에 있습니다
// 카메라: 캐릭터 뒤(back)·위(up)에서, 캐릭터보다 앞(ahead)의 땅 근처를 바라봅니다. "앞"은 상대 골대 쪽입니다
const CAMERA = { back: 6.6, up: 4.7, ahead: 3.0, lookUp: 0.3 };

// ───────── 코트 (스캔 파일에서 잰 값) ─────────
// 파도가 닿는 선 바로 안쪽의 평평한 젖은 모래에 가로 14 × 세로 8 코트를 놓습니다.
// 코트 안의 자리는 (x, z)로 적습니다. x는 코트의 긴 방향(해안선 방향, 골대가 x = ±7), z는 호텔 쪽이 +, 가운데가 (0, 0)입니다.
const FIELD = {
  center: [2.315, -4.721],                  // 코트 한가운데의 월드 좌표 (x, z)
  yawDeg: 75.3,                             // 해안선이 스캔 안에서 돌아가 있는 각도
  ground: [0.05193, 0.02852, -1.3638],      // 모래 평면: y = a·x + b·z + c (바다 쪽으로 3.4도 기울어 있습니다)
  lift: 0.24,                               // 모래 알갱이가 코트를 뚫고 올라오지 않게 띄우는 높이
  halfLength: 7,                            // 코트 가로의 절반 (골대는 x = ±7에 있습니다)
  halfWidth: 4,                             // 코트 세로의 절반
};
const GOAL = { halfMouth: 1.3, squash: 0.8, backNet: 1.2 };   // 골문 너비의 절반, 골대 높이를 줄이는 비율, 골라인에서 뒤 그물까지의 거리

const PLAYERS = [
  { key: 'mpu', label: 'MPU6050', color: '#6fe3ff', model: './assets/characters/curly_beach.glb', spawn: [-3.5, 0], attack: 1,
    keys: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' } },                          // 왼쪽 화면: x = +7 골대로 공격
  { key: 'phone', label: '폰', color: '#ffd24a', model: './assets/characters/polo_beach.glb', spawn: [3.5, 0], attack: -1,
    keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } },       // 오른쪽 화면: x = −7 골대로 공격
];
const GAME_KEYS = new Set(PLAYERS.flatMap(info => Object.values(info.keys)));

const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
// 기울기(도) → -1 ~ 1. 조금 기울인 것은 0으로 보고(데드존), FULL_DEG에서 1이 됩니다.
function tiltToAxis(degrees) {
  const size = Math.abs(degrees);
  if (size <= DEAD_DEG) return 0;
  return Math.sign(degrees) * Math.min(1, (size - DEAD_DEG) / (FULL_DEG - DEAD_DEG));
}

function createSoccerGame() {
  const $ = id => document.getElementById(id);
  const UP = new THREE.Vector3(0, 1, 0);

  // 코트 전체를 담는 묶음. 이 묶음을 모래의 자리·방향·기울기에 맞춰 놓으면,
  // 그 안에서는 "x는 오른쪽, z는 카메라 쪽, y = 0이 바닥"으로 단순하게 계산할 수 있습니다.
  const group = new THREE.Group();
  {
    const [a, b, c] = FIELD.ground;
    const [cx, cz] = FIELD.center;
    const yaw = new THREE.Quaternion().setFromAxisAngle(UP, THREE.MathUtils.degToRad(FIELD.yawDeg));
    const tilt = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(-a, 1, -b).normalize());
    group.quaternion.copy(tilt).multiply(yaw);        // 먼저 돌리고(yaw), 모래 기울기만큼 눕힙니다(tilt)
    group.position.set(cx, a * cx + b * cz + c + FIELD.lift, cz);
  }

  // ───────── 코트·골대·공 (게임을 시작해야 나타납니다) ─────────
  const props = new THREE.Group();
  props.visible = false;
  group.add(props);

  const courtMaterial = new THREE.MeshBasicMaterial({ color: '#e9cf9a', transparent: true, opacity: 0 });
  const court = new THREE.Mesh(new THREE.PlaneGeometry(FIELD.halfLength * 2, FIELD.halfWidth * 2), courtMaterial);
  court.rotation.x = -Math.PI / 2;                    // 세워진 판을 눕힙니다
  props.add(court);

  const goals = [-1, 1].map(side => {                 // 왼쪽(−1) 골대와 오른쪽(+1) 골대
    const holder = new THREE.Group();
    holder.position.x = side * FIELD.halfLength;
    holder.rotation.y = side < 0 ? 0 : Math.PI;       // 두 골대가 코트 가운데에서 서로 마주 봅니다
    props.add(holder);
    return holder;
  });

  const ball = { x: 0, z: 0, vx: 0, vz: 0, inGoal: false, body: new THREE.Group(), spin: new THREE.Group() };
  ball.body.add(ball.spin);
  ball.body.position.y = BALL_RADIUS;
  props.add(ball.body);

  // 플레이어 두 명의 상태
  const players = PLAYERS.map((info, index) => {
    const body = new THREE.Group();                   // 자리와 바라보는 방향을 가진 빈 물체. 모델은 이 안에 넣습니다
    const ring = new THREE.Mesh(                      // 발밑의 동그란 띠: 누구인지 색으로 알려 줍니다
      new THREE.RingGeometry(BODY_RADIUS * 0.9, BODY_RADIUS * 1.25, 32),
      new THREE.MeshBasicMaterial({ color: info.color, transparent: true, opacity: 0.9, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    ring.visible = false;
    body.add(ring);
    group.add(body);
    return {
      ...info, index, body, ring,
      mixer: null, actions: {}, clip: null,
      x: info.spawn[0], z: info.spawn[1], facing: 0,
      vx: 0, vz: 0, dirX: 0, dirZ: 0, moving: false,  // 이번 프레임의 속도와 달리는 방향 (공을 찰 때 씁니다)
      score: 0,
      sensor: { x: 0, y: 0, at: -Infinity },          // 센서에서 온 입력 (-1 ~ 1)과 받은 시각
      neutral: null, neutralSum: 0, neutralCount: 0,  // 앞뒤 기울기의 기준 자세 (3·2·1 동안 잡습니다)
      received: 0, hasForward: false,
    };
  });
  const byKey = Object.fromEntries(players.map(player => [player.key, player]));

  function placeBody(player) {
    player.body.position.set(player.x, 0, player.z);
    player.body.rotation.y = player.facing;
  }
  function toSpawn(player) {
    [player.x, player.z] = player.spawn;
    player.facing = player.attack > 0 ? Math.PI / 2 : -Math.PI / 2;   // 공격하는 골대 쪽을 봅니다
    player.vx = player.vz = 0; player.moving = false;
    placeBody(player);
  }
  for (const player of players) toSpawn(player);

  function placeBall(x, z) {
    ball.x = x; ball.z = z; ball.vx = ball.vz = 0; ball.inGoal = false;
    ball.body.position.set(x, BALL_RADIUS, z);
  }

  // ───────── 모델 불러오기 ─────────
  // 파일마다 크기와 중심이 달라서, 상자(Box3)로 재서 원하는 크기와 자리에 맞춥니다.
  function fitBall(model) {
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
    model.position.sub(centre);                                        // 공의 한가운데가 회전 중심이 되게
    const holder = new THREE.Group();
    holder.add(model);
    holder.scale.setScalar(BALL_RADIUS * 2 / Math.max(size.x, size.y, size.z));
    return holder;
  }
  // 골대 모델은 어느 쪽이 앞인지 파일마다 다릅니다. 그래서 모양을 보고 앞을 찾습니다.
  //   가로로 긴 쪽이 골문의 너비이고, 높은 점(크로스바)이 몰려 있는 쪽이 앞입니다 (뒤는 그물이 비스듬히 내려갑니다).
  function fitGoal(model) {
    const pivot = new THREE.Group();
    pivot.add(model);
    pivot.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(pivot);
    const size = box.getSize(new THREE.Vector3()), centre = box.getCenter(new THREE.Vector3());
    const top = new THREE.Vector3(), point = new THREE.Vector3();
    let count = 0;
    model.traverse(object => {
      if (!object.isMesh) return;
      const positions = object.geometry.attributes.position;
      for (let i = 0; i < positions.count; i += Math.max(1, Math.floor(positions.count / 5000))) {
        point.fromBufferAttribute(positions, i).applyMatrix4(object.matrixWorld);
        if (point.y > box.min.y + size.y * 0.85) { top.add(point); count++; }       // 위쪽 15%에 있는 점만 모읍니다
      }
    });
    top.divideScalar(count || 1);
    // 골문이 +x(코트 쪽)를 보게 돌릴 각도
    const yaw = size.x > size.z
      ? (top.z > centre.z ? Math.PI / 2 : -Math.PI / 2)      // 너비가 x 방향 → 앞은 +z 또는 −z
      : (top.x > centre.x ? 0 : Math.PI);                    // 너비가 z 방향 → 앞은 +x 또는 −x
    pivot.rotation.y = yaw;
    pivot.updateMatrixWorld(true);
    box.setFromObject(pivot); box.getSize(size); box.getCenter(centre);
    const scale = (GOAL.halfMouth * 2 + 0.3) / size.z;                 // 골문 너비에 맞춥니다 (기둥 두께만큼 조금 넓게)
    pivot.scale.set(scale, scale * GOAL.squash, scale);
    pivot.position.set(-box.max.x * scale, -box.min.y * scale * GOAL.squash, -centre.z * scale);   // 앞면을 골라인에, 바닥을 모래에
    return pivot;
  }

  let loadJob = null;                       // 한 번 불러오면 다음에 들어올 때는 바로 씁니다
  function load() {
    const loader = new GLTFLoader();
    loadJob ??= Promise.all([
      ...players.map(player => loader.loadAsync(player.model).then(gltf => {
        const model = gltf.scene;
        model.scale.setScalar(CHAR_HEIGHT);           // 파일 안의 키가 1이라서, 곱한 숫자가 그대로 키가 됩니다
        model.traverse(object => { if (object.isMesh) object.frustumCulled = false; });
        player.body.add(model);
        player.mixer = new THREE.AnimationMixer(model);
        for (const clip of gltf.animations) player.actions[clip.name] = player.mixer.clipAction(clip);
        play(player, 'Idle');
      }).catch(error => {
        console.warn('캐릭터를 불러오지 못해 알약 모양으로 대신합니다:', player.model, error);
        const pill = new THREE.Mesh(new THREE.CapsuleGeometry(BODY_RADIUS * 0.8, CHAR_HEIGHT - BODY_RADIUS * 1.6, 6, 16),
          new THREE.MeshStandardMaterial({ color: player.color }));
        pill.position.y = CHAR_HEIGHT / 2;
        player.body.add(pill);
      })),
      loader.loadAsync('./assets/soccer/ball.glb').then(gltf => ball.spin.add(fitBall(gltf.scene))).catch(error => {
        console.warn('공 모델을 불러오지 못해 흰 공으로 대신합니다:', error);
        ball.spin.add(new THREE.Mesh(new THREE.SphereGeometry(BALL_RADIUS, 24, 16), new THREE.MeshStandardMaterial({ color: '#ffffff' })));
      }),
      loader.loadAsync('./assets/soccer/goal.glb').then(gltf => {
        goals[0].add(fitGoal(gltf.scene));
        goals[1].add(fitGoal(gltf.scene.clone(true)));                 // 같은 모델을 복사해서 반대편에도 놓습니다
      }).catch(error => {
        console.warn('골대 모델을 불러오지 못해 흰 틀로 대신합니다:', error);
        for (const holder of goals) {
          const frame = new THREE.Mesh(new THREE.BoxGeometry(0.9, 1.3, GOAL.halfMouth * 2),
            new THREE.MeshBasicMaterial({ color: '#ffffff', wireframe: true }));
          frame.position.set(-0.45, 0.65, 0);
          holder.add(frame);
        }
      }),
      new THREE.TextureLoader().loadAsync('./assets/soccer/court.jpg').then(texture => {
        texture.colorSpace = THREE.SRGBColorSpace;
        texture.anisotropy = 8;                       // 비스듬히 봐도 선이 흐려지지 않게
        courtMaterial.map = texture;
        courtMaterial.color.set('#ffffff');
        courtMaterial.needsUpdate = true;
      }).catch(error => console.warn('코트 그림을 불러오지 못해 모래색 판으로 대신합니다:', error)),
    ]).then(() => group);
    return loadJob;
  }

  // 동작 바꾸기: 0.15초 동안 앞 동작과 섞어서 뚝 끊기지 않게 합니다
  function play(player, name) {
    if (player.clip === name || !player.actions[name]) return;
    player.actions[player.clip]?.fadeOut(0.15);
    player.actions[name].reset().fadeIn(0.15).play();
    player.clip = name;
  }

  // ───────── 입력: 센서(폰·MPU6050)와 키보드 (술래잡기와 같은 방식) ─────────
  //   좌우: tilt(폰이 보내는 보정된 각도) 또는 gamma    앞뒤: beta
  function handleSensor(key, data) {
    const player = byKey[key];
    if (!player || document.hidden) return;
    const now = performance.now();
    player.received++;
    if (data.rezero) { player.neutral = 0; player.neutralSum = 0; player.neutralCount = 0; }   // "MPU 평평 맞추기"를 눌렀으면 앞뒤 기준도 지금 자세(0)로
    if (data.active === false) {                      // "멈춤" 신호
      player.sensor.x = player.sensor.y = 0; player.sensor.at = now; return;
    }
    const move = tiltToMove(key, data, FORWARD_SIGN.phone);   // 기기마다 어느 기울기가 앞 · 오른쪽인지는 control.js가 정합니다
    if (!move) return;                                // 이상한 값은 버립니다
    player.sensor.x = tiltToAxis(move.side);
    player.hasForward = move.forward !== null;
    if (player.hasForward) {
      if (state === 'countdown') { player.neutralSum += move.forward; player.neutralCount++; }   // 기준 자세를 모읍니다
      if (player.neutral === null) player.neutral = move.forward;   // 기준이 아직 없으면 처음 온 값을 기준으로
      player.sensor.y = tiltToAxis(move.forward - player.neutral);
    } else {
      player.sensor.y = 0;                            // 앞뒤 값을 보내지 않는 기기는 좌우로만 움직입니다
    }
    player.sensor.at = now;
  }


  // 이 플레이어의 지금 입력 (x: 오른쪽 +, y: 앞 +). 시뮬레이션 모드면 키보드 · 화면 버튼이, 센서 모드면 센서가 정합니다.
  function readInput(player, out) {
    if (control.mode === 'sim') {
      control.axis(player.key === 'mpu' ? 'left' : 'right', out);    // 왼쪽 화면: W A S D, 오른쪽 화면: 방향키
    } else if (performance.now() - player.sensor.at < SENSOR_TIMEOUT_MS) {
      out.x = player.sensor.x; out.y = player.sensor.y;
    } else {
      out.x = 0; out.y = 0;                             // 신호가 끊기면 멈춥니다
    }
    const size = Math.hypot(out.x, out.y);
    if (size > 1) { out.x /= size; out.y /= size; }   // 대각선으로 가도 더 빠르지 않게
    return Math.min(1, size);
  }

  // ───────── 화면 글자 (HUD) ─────────
  function showScore() {
    for (const player of players) if ($(`socScore_${player.key}`)) $(`socScore_${player.key}`).textContent = player.score;
  }
  function showBig(text) {
    const big = $('gameBig');                         // 3·2·1과 "골!" 글자는 링 게임과 같은 자리를 씁니다
    if (!big) return;
    big.hidden = !text;
    big.textContent = text || '';
  }
  function showBanners(textOf) {                      // 화면마다 한 줄씩 크게 알려 줍니다. textOf가 없으면 숨깁니다
    for (const player of players) {
      const banner = $(`socBanner_${player.key}`);
      if (!banner) continue;
      banner.hidden = !textOf;
      if (textOf) { banner.textContent = textOf(player); banner.style.color = player.color; }
    }
  }
  function hideMarkers() { for (const player of players) if ($(`socMark_${player.key}`)) $(`socMark_${player.key}`).hidden = true; }
  function setButton(playing) { if ($('socBtn')) $('socBtn').textContent = playing ? '게임 그만하기' : `축구 시작 (먼저 ${GOALS_TO_WIN}골)`; }

  // ───────── 게임 흐름 ─────────
  let state = 'idle';                                 // idle(대기) → countdown(3,2,1) → playing(진행) ⇄ goal(골 뒤 쉬는 시간) → ended(결과)
  let countdownLeft = 0;
  let pauseLeft = 0, conceder = null, replaced = false;
  let appear = 1;                                     // 코트·골대·공이 나타나는 정도 (0 → 1)
  const active = () => state === 'countdown' || state === 'playing' || state === 'goal';

  function start() {
    for (const player of players) {
      player.score = 0;
      player.neutral = null; player.neutralSum = 0; player.neutralCount = 0;
      player.sensor.x = player.sensor.y = 0;
      player.ring.visible = true;
      toSpawn(player);
      play(player, 'Idle');
    }
    placeBall(0, 0);                                  // 처음에는 공이 한가운데
    props.visible = true;                             // 코트·골대·공이 등장합니다
    appear = 0;
    countdownLeft = COUNTDOWN_SECONDS;
    state = 'countdown';
    showScore();
    showBanners(() => '앞에 보이는 골대에 넣으세요 ↑');
    if ($('socHud')) $('socHud').hidden = false;
    if ($('socResult')) $('socResult').hidden = true;
    setButton(true);
    document.body.classList.add('game-split');        // 반반 화면: 다른 상자들을 숨깁니다 (index.html의 CSS)
    control.show('all');                              // 조종 방식 토글과 화면 키패드
  }

  function leaveSplit() {
    document.body.classList.remove('game-split');
    control.hide();
    showBig('');
    showBanners(null);
    hideMarkers();
    for (const player of players) { player.ring.visible = false; play(player, 'Idle'); }
    if ($('socHud')) $('socHud').hidden = true;
    setButton(false);
  }

  function finish(winner) {
    state = 'ended';
    leaveSplit();
    if ($('socWinner')) { $('socWinner').textContent = `${winner.label} 승리!`; $('socWinner').style.color = winner.color; }
    if ($('socFinal')) $('socFinal').textContent = players.map(player => `${player.label} ${player.score}`).join('  :  ');
    if ($('socResult')) $('socResult').hidden = false;
  }

  // 게임을 완전히 끕니다 (그만하기 버튼, 결과 닫기, 장면에서 나갈 때). 코트·골대·공도 사라집니다.
  function stop() {
    state = 'idle';
    leaveSplit();
    props.visible = false;
    for (const player of players) toSpawn(player);
    placeBall(0, 0);
    if ($('socResult')) $('socResult').hidden = true;
  }

  // 골! side는 공이 들어간 골대(−1 왼쪽, +1 오른쪽). 그 골대로 공격하던 사람이 1점을 얻습니다.
  function scoreGoal(side) {
    const scorer = players.find(player => player.attack === side);
    conceder = players[1 - scorer.index];
    scorer.score++;
    showScore();
    state = 'goal';
    pauseLeft = GOAL_PAUSE;
    replaced = false;
    ball.vx *= 0.2; ball.vz *= 0.2;
    showBig('골!');
    showBanners(player => (player === scorer ? '넣었어요! +1' : '먹혔어요…'));
    for (const player of players) { player.vx = player.vz = 0; player.moving = false; play(player, 'Idle'); }
  }

  // 한 명을 움직입니다. 코트 밖으로는 못 나갑니다.
  const input = { x: 0, y: 0 };
  function move(player, dt) {
    const strength = readInput(player, input);
    if (strength < 0.05) { player.vx = player.vz = 0; player.moving = false; play(player, 'Idle'); return; }
    const step = BASE_SPEED * dt;
    const limitX = FIELD.halfLength - BODY_RADIUS, limitZ = FIELD.halfWidth - BODY_RADIUS;
    // 카메라가 상대 골대를 보고 있어서, "앞"은 상대 골대 쪽(x)이고 "오른쪽"은 그 사람이 보는 화면의 오른쪽(z)입니다
    const moveX = player.attack * input.y, moveZ = player.attack * input.x;
    const nextX = clamp(player.x + moveX * step, -limitX, limitX);
    const nextZ = clamp(player.z + moveZ * step, -limitZ, limitZ);
    player.vx = (nextX - player.x) / dt; player.vz = (nextZ - player.z) / dt;   // 실제로 간 만큼이 속도 (벽에 막히면 0)
    player.x = nextX; player.z = nextZ;
    const size = Math.hypot(moveX, moveZ);
    player.dirX = moveX / size; player.dirZ = moveZ / size; player.moving = true;
    // 가는 방향으로 몸을 돌립니다
    const want = Math.atan2(moveX, moveZ);
    const turn = Math.atan2(Math.sin(want - player.facing), Math.cos(want - player.facing));
    player.facing += clamp(turn, -dt * 14, dt * 14);
    play(player, 'Run');
    if (player.actions.Run) player.actions.Run.timeScale = 0.55 + 0.45 * strength;
  }

  // 두 캐릭터가 겹치면 서로 반씩 밀어냅니다
  function separatePlayers() {
    const [one, two] = players;
    const dx = two.x - one.x, dz = two.z - one.z, distance = Math.hypot(dx, dz), need = BODY_RADIUS * 2;
    if (distance >= need || distance < 1e-4) return;
    const push = (need - distance) / 2, nx = dx / distance, nz = dz / distance;
    const limitX = FIELD.halfLength - BODY_RADIUS, limitZ = FIELD.halfWidth - BODY_RADIUS;
    one.x = clamp(one.x - nx * push, -limitX, limitX); one.z = clamp(one.z - nz * push, -limitZ, limitZ);
    two.x = clamp(two.x + nx * push, -limitX, limitX); two.z = clamp(two.z + nz * push, -limitZ, limitZ);
  }

  // 공을 dt만큼 움직입니다. 골이 들어가면 골대 쪽(−1 또는 +1)을, 아니면 0을 돌려줍니다.
  const roll = new THREE.Quaternion(), rollAxis = new THREE.Vector3();
  function stepBall(dt) {
    // 1) 속도만큼 움직이고, 모래 마찰로 조금 느려집니다
    ball.x += ball.vx * dt; ball.z += ball.vz * dt;
    const slow = Math.exp(-BALL_FRICTION * dt);
    ball.vx *= slow; ball.vz *= slow;

    // 2) 캐릭터와 닿았는가: 몸 밖으로 밀어내고, 닿은 방향(+달리는 방향)으로 튕깁니다
    const reach = BODY_RADIUS + BALL_RADIUS;
    for (const player of players) {
      const dx = ball.x - player.x, dz = ball.z - player.z, distance = Math.hypot(dx, dz);
      if (distance >= reach) continue;
      let nx = distance > 1e-4 ? dx / distance : Math.sin(player.facing);
      let nz = distance > 1e-4 ? dz / distance : Math.cos(player.facing);
      ball.x = player.x + nx * reach; ball.z = player.z + nz * reach;       // 겹치지 않게 몸 밖으로
      if (player.moving && player.dirX * nx + player.dirZ * nz > 0) {       // 공 쪽으로 달리는 중이면 그 방향을 섞습니다
        nx += player.dirX * STEER; nz += player.dirZ * STEER;
        const size = Math.hypot(nx, nz); nx /= size; nz /= size;
      }
      const along = ball.vx * nx + ball.vz * nz;                            // 공이 그 방향으로 이미 가고 있는 빠르기
      const want = Math.max(0, player.vx * nx + player.vz * nz) + KICK_POP; // 몸보다 조금 더 빠르게
      if (along < want) { ball.vx += nx * (want - along); ball.vz += nz * (want - along); }
    }
    const speed = Math.hypot(ball.vx, ball.vz);
    if (speed > MAX_BALL_SPEED) { ball.vx *= MAX_BALL_SPEED / speed; ball.vz *= MAX_BALL_SPEED / speed; }

    // 3) 코트 경계: 아웃이 없고, 벽처럼 튕겨 나옵니다 (골문만 뚫려 있습니다)
    const limitZ = FIELD.halfWidth - BALL_RADIUS, limitX = FIELD.halfLength - BALL_RADIUS;
    if (!ball.inGoal) {
      if (ball.z > limitZ) { ball.z = limitZ; ball.vz = -Math.abs(ball.vz) * WALL_BOUNCE; }
      if (ball.z < -limitZ) { ball.z = -limitZ; ball.vz = Math.abs(ball.vz) * WALL_BOUNCE; }
    }
    if (Math.abs(ball.x) > limitX) {
      const side = Math.sign(ball.x);
      if (ball.inGoal || Math.abs(ball.z) < GOAL.halfMouth - BALL_RADIUS * 0.5) {
        ball.inGoal = true;                                                 // 골문 안: 옆 그물 밖으로는 못 나갑니다
        ball.z = clamp(ball.z, -GOAL.halfMouth + BALL_RADIUS, GOAL.halfMouth - BALL_RADIUS);
        if (Math.abs(ball.x) > FIELD.halfLength + GOAL.backNet) { ball.x = side * (FIELD.halfLength + GOAL.backNet); ball.vx = 0; }   // 뒤 그물
        if (Math.abs(ball.x) > FIELD.halfLength + BALL_RADIUS) return side; // 공이 선을 완전히 넘으면 골
      } else {
        ball.x = side * limitX; ball.vx = -side * Math.abs(ball.vx) * WALL_BOUNCE;   // 골문 옆의 벽
      }
    } else {
      ball.inGoal = false;
    }
    return 0;
  }
  function showBall(dt) {
    ball.body.position.x = ball.x; ball.body.position.z = ball.z;
    const speed = Math.hypot(ball.vx, ball.vz);
    if (speed > 0.02) {                                                     // 굴러가는 방향으로 돌립니다 (간 거리 ÷ 반지름 = 돈 각도)
      rollAxis.set(ball.vz, 0, -ball.vx).normalize();
      roll.setFromAxisAngle(rollAxis, speed * dt / BALL_RADIUS);
      ball.spin.quaternion.premultiply(roll);
    }
  }

  // 매 프레임 한 번 (유니티의 Update). elapsed는 지난 프레임부터 흐른 시간(초)입니다.
  function update(elapsed) {
    const dt = Math.min(elapsed, 0.1);                // 창을 가렸다 돌아와도 시간이 한꺼번에 흐르지 않게
    for (const player of players) player.mixer?.update(dt);
    if (props.visible && appear < 1) {
      // 등장: 코트는 서서히 진해지고, 골대는 커지고, 공은 위에서 떨어집니다
      appear = Math.min(1, appear + dt / 0.7);
      const ease = 1 - (1 - appear) ** 3;
      courtMaterial.opacity = ease;
      for (const holder of goals) holder.scale.setScalar(0.01 + 0.99 * ease);
      ball.body.position.y = BALL_RADIUS + (1 - ease) * 3;
    }
    if (!active()) return;

    if (state === 'countdown') {
      countdownLeft -= dt;
      showBig(countdownLeft > 0 ? String(Math.ceil(countdownLeft)) : '');
      if (countdownLeft <= 0) {
        for (const player of players) if (player.neutralCount) player.neutral = player.neutralSum / player.neutralCount;
        state = 'playing';
        setTimeout(() => { if (state === 'playing') showBanners(null); }, 1500);
      }
      return;
    }

    if (state === 'goal') {
      pauseLeft -= dt;
      stepBall(dt); showBall(dt);                     // 공은 그물 안에서 굴러가다 멈춥니다
      if (pauseLeft <= 1 && !replaced) {
        replaced = true;
        const winner = players.find(player => player.score >= GOALS_TO_WIN);
        if (winner) { finish(winner); return; }
        // 다시 시작: 둘 다 제자리로, 공은 골을 먹은 사람 바로 앞에 (소유권)
        for (const player of players) { toSpawn(player); play(player, 'Idle'); }
        placeBall(conceder.spawn[0] + conceder.attack * 1.0, 0);
        showBig('');
        showBanners(player => (player === conceder ? '내 공! 시작하세요' : '상대 공으로 시작'));
      }
      if (pauseLeft <= 0) { state = 'playing'; showBanners(null); }
      return;
    }

    for (const player of players) move(player, dt);
    separatePlayers();
    for (const player of players) placeBody(player);

    // 공이 빠를 때 캐릭터나 벽을 뚫고 지나가지 않게, 한 프레임을 잘게 나눠 계산합니다
    const steps = clamp(Math.ceil(Math.hypot(ball.vx, ball.vz) * dt / (BALL_RADIUS * 0.5)), 1, 8);
    for (let i = 0; i < steps; i++) {
      const side = stepBall(dt / steps);
      if (side) { showBall(dt); scoreGoal(side); return; }
    }
    showBall(dt);
  }

  // ───────── 반반 화면 (scene.js가 부릅니다) ─────────
  // index번째 화면(0 = 왼쪽)의 카메라를 그 플레이어 뒤에 놓고, 상대 골대를 정면으로 보게 합니다.
  // 그래서 두 카메라는 서로 반대쪽을 봅니다.
  const eye = new THREE.Vector3(), look = new THREE.Vector3();
  function placeCamera(index, view) {
    const player = players[index];
    group.updateMatrixWorld();
    eye.set(player.x - player.attack * CAMERA.back, CAMERA.up, player.z).applyMatrix4(group.matrixWorld);       // 코트 안의 자리 → 월드 자리
    look.set(player.x + player.attack * CAMERA.ahead, CAMERA.lookUp, player.z).applyMatrix4(group.matrixWorld);
    view.position.copy(eye);
    view.up.copy(UP);
    view.lookAt(look);
    // 내 골대는 카메라와 나 사이에 있어서 시야를 가립니다. 내 화면에서는 내 골대를 그리지 않습니다.
    goals[0].visible = player.attack < 0;             // goals[0]은 x = −7 골대 (attack이 +1인 사람이 지키는 골대)
    goals[1].visible = player.attack > 0;
  }
  // 스플랫을 그리는 순서를 정할 때 쓰는 "기준 카메라" (scene.js가 씁니다). 코트 가운데 위에서 x 방향을 수평으로 봅니다.
  // 왼쪽 화면은 이 순서를 그대로, 반대쪽을 보는 오른쪽 화면은 순서를 뒤집어서 씁니다.
  function placeSortCamera(view) {
    group.updateMatrixWorld();
    eye.set(0, 3, 0).applyMatrix4(group.matrixWorld);
    look.set(10, 3, 0).applyMatrix4(group.matrixWorld);
    view.position.copy(eye);
    view.up.copy(UP);
    view.lookAt(look);
  }

  // 화면마다 공 위에 작은 삼각형을 띄웁니다. 공이 화면 밖이면 가장자리에서 그쪽을 가리킵니다.
  const spot = new THREE.Vector3(), inCamera = new THREE.Vector3();
  function placeMarkers(views, halfWidth, height) {
    goals[0].visible = goals[1].visible = true;       // 화면마다 숨겼던 골대를 다시 켭니다
    for (const player of players) {
      const mark = $(`socMark_${player.key}`);
      if (!mark) continue;
      if (!active()) { mark.hidden = true; continue; }
      const view = views[player.index];
      spot.set(ball.x, BALL_RADIUS * 2 + 0.45, ball.z).applyMatrix4(group.matrixWorld);
      inCamera.copy(spot).applyMatrix4(view.matrixWorldInverse);      // 카메라에서 본 자리 (z가 −면 앞)
      const inFront = inCamera.z < -0.1;
      if (inFront) spot.project(view);                                // 화면 좌표 (−1 ~ 1)
      let sx = spot.x, sy = spot.y, angle = 0;
      const onScreen = inFront && Math.abs(sx) < 0.88 && sy > -0.9 && sy < 0.72;
      if (!onScreen) {
        const dx = inFront ? sx : inCamera.x, dy = inFront ? sy : Math.min(inCamera.y, -0.001);
        const scale = Math.max(Math.abs(dx) / 0.88, Math.abs(dy) / (dy > 0 ? 0.72 : 0.9), 1e-6);
        sx = dx / scale; sy = dy / scale;
        angle = Math.atan2(-dx, -dy);                                 // 삼각형(▼)을 그 방향으로 돌립니다
      }
      mark.hidden = false;
      mark.style.left = `${player.index * halfWidth + (sx * 0.5 + 0.5) * halfWidth}px`;
      mark.style.top = `${(-sy * 0.5 + 0.5) * height}px`;
      mark.style.transform = `translate(-50%, -100%) rotate(${angle}rad)`;
      mark.classList.toggle('edge', !onScreen);
    }
  }

  // 연결 상태 글자 (게임 시작 전, 1초에 4번)
  setInterval(() => {
    if (!$('socBox') || $('socBox').hidden) return;
    for (const player of players) {
      const box = $(`socIn_${player.key}`);
      if (!box) continue;
      const fresh = performance.now() - player.sensor.at < 2000;
      box.textContent = !player.received ? '신호 없음'
        : `${fresh ? '받는 중' : '끊김'} · ${player.received}개 · ${player.hasForward ? '좌우+앞뒤' : '좌우만'}`;
    }
  }, 250);

  // 버튼 연결 (index.html에 버튼이 있을 때만)
  $('socBtn')?.addEventListener('click', () => (active() ? stop() : start()));
  $('socAgain')?.addEventListener('click', start);
  $('socClose')?.addEventListener('click', stop);
  $('socQuit')?.addEventListener('click', stop);
  setButton(false);

  return {
    group, load, start, stop, update, handleSensor, placeCamera, placeSortCamera, placeMarkers, players, ball, goals, props,
    get state() { return state; },
    get split() { return active(); },                 // 반반 화면으로 그릴 때인지 (scene.js가 봅니다)
  };
}

export const soccerGame = createSoccerGame();
window.__soccer = soccerGame;   // 콘솔에서 들여다볼 때 씁니다
