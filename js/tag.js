// 사색의 광장 술래잡기: 1분 동안 술래가 도망자를 잡으면 술래 승리, 못 잡으면 도망자 승리.
// 유니티와 견주면 이렇습니다.
//   Update()              → update(elapsed)    : scene.js가 화면을 그릴 때마다 한 번 부릅니다
//   Animator              → AnimationMixer     : 대기(Idle)와 달리기(Run) 동작을 바꿔 틉니다
//   CharacterController   → move()             : 물리 엔진이 없어서 "벽 안으로 들어가는가"를 직접 계산합니다
//   OnTriggerEnter        → 거리 비교           : 두 캐릭터(또는 캐릭터와 코인)의 거리가 가까우면 닿은 것으로 봅니다
//   Canvas UI             → HTML 글자           : 역할, 속도, 남은 시간은 index.html의 div입니다
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// ───────── 게임 규칙 (숫자만 바꾸면 난이도가 바뀝니다) ─────────
const GAME_SECONDS = 60;          // 한 판의 길이
const COUNTDOWN_SECONDS = 3;      // 시작 전 3, 2, 1
const BASE_SPEED = 7;             // 속도 1일 때 1초에 가는 거리 (맵 가로가 약 50)
const COIN_BOOST = 0.1;           // 코인 하나를 먹을 때마다 속도가 이만큼 늘어납니다 (1.0 → 1.1 → 1.2 …)
const CHAR_HEIGHT = 3;            // 캐릭터 키
const BODY_RADIUS = 0.9;          // 캐릭터의 몸 반지름 (콜라이더). 두 몸이 닿으면 잡힌 것
const COIN_REACH = 1.7;           // 코인과 이 거리 안이면 먹습니다
const MAX_COINS = 8;              // 동시에 떠 있는 코인 수
const COIN_GAP = [1.2, 2.5];      // 다음 코인이 나올 때까지 기다리는 시간 (초, 이 사이에서 무작위)
const COIN_LIFE = 12;             // 코인이 떠 있는 시간 (초)
const DEAD_DEG = 6;               // 이 각도보다 덜 기울이면 가만히 있습니다
const FULL_DEG = 25;              // 이 각도 이상 기울이면 최고 속도
const SENSOR_TIMEOUT_MS = 700;    // 이 시간 동안 센서 값이 안 오면 멈춥니다 (연결이 끊겼을 때 계속 달리지 않게)
const FORWARD_SIGN = { phone: -1, mpu: 1 };   // 앞뒤 기울기(beta)의 부호. 반대로 움직이면 여기를 바꿉니다
// 카메라: 캐릭터 뒤(back)·위(up)에서, 캐릭터보다 앞(ahead)의 땅 근처를 바라봅니다
const CAMERA = { back: 9, up: 6.5, ahead: 6, lookUp: 1.5 };
const ROLES = {
  tagger: { name: '술래', color: '#ff5a5a' },
  runner: { name: '도망자', color: '#5ab4ff' },
};

// ───────── 맵 (스캔 파일에서 잰 값) ─────────
// 캡처한 위에서 본 그림의 네모가 맵입니다. 그림의 위쪽(분수대 쪽)이 "앞"입니다.
const FIELD = {
  center: [-1.118, 4.434],                  // 맵 한가운데의 월드 좌표 (x, z)
  yawDeg: 19.75,                            // 광장이 스캔 안에서 돌아가 있는 각도
  ground: [0.01288, -0.01922, -2.3806],     // 바닥 평면: y = a·x + b·z + c (살짝 기울어 있습니다)
  lift: 0.05,                               // 바닥에 발이 묻히지 않게 살짝 띄웁니다
  halfWidth: 24.76,                         // 맵 가로의 절반
  halfLength: 48.7,                         // 맵 세로의 절반
  sideInset: 2.4,                           // 그림의 양옆 끝에는 화단이 있어서, 이만큼 안쪽까지만 갈 수 있습니다
  block: { x0: -13.2, x1: 12.4, z0: -35.7, z1: 26.6 },   // 연못과 벽돌 단: 지나갈 수 없는 네모
};
// 맵 안의 자리는 (x, z)로 적습니다. x는 오른쪽이 +, z는 뒤쪽(그림의 아래)이 +, 가운데가 (0, 0)입니다.

// 바닥 높이표: 실제 바닥은 완전히 평평하지 않습니다(연못 옆이 조금 높습니다). 스캔에서 약 2 간격으로 잰
// "평면보다 얼마나 높은가"(단위 0.01)를 가로 25 × 세로 49개 적어 둔 것입니다. 사이 값은 groundAt()이 섞어서 구합니다.
const GROUND_NX = 25, GROUND_NZ = 49;
const GROUND_MAP = '-12 -12 -12 -12 -12 -8 -8 -8 -8 -8 -8 -8 -8 -8 -8 -8 -8 -8 -12 -12 -12 -12 -12 40 40 -12 -12 -12 -12 -12 -8 -8 -8 -8 -8 -8 -8 -8 -8 -8 -8 -8 -8 -12 -12 -12 -12 -12 40 40 -12 -12 -12 -12 -12 -8 -8 -8 -8 -8 -4 -4 -4 -4 -8 -8 -8 -8 -12 -12 -12 -12 -12 -12 40 -12 -8 -8 -8 -8 -8 -8 -8 -4 -4 -4 -4 -4 -4 -4 -8 -8 -8 -8 -8 -12 -12 -12 -12 -8 -12 -8 -8 -8 -8 -8 -4 -4 -4 -4 -4 -4 -4 -4 -4 -4 -8 -8 -8 -8 -8 -12 -12 -12 -12 -8 -8 -8 -8 -8 -4 -4 -4 -4 -4 -4 -4 -4 -4 -4 -4 -4 -4 -4 -8 -8 -8 -8 -8 -8 -8 -8 -8 -8 -4 -4 -4 -4 -4 -4 0 0 0 0 -4 -4 -4 -4 -4 -4 -8 -8 -8 -12 -12 -8 -8 -8 -4 -4 -4 -4 -4 -4 0 0 0 0 0 0 -4 -4 -4 0 -4 -4 -8 -8 -8 -8 -8 -8 -4 -4 -4 -4 -4 -4 0 0 0 0 0 0 0 -4 -4 0 0 0 -4 -8 -8 -8 -8 -8 -8 -4 -4 -4 0 0 0 0 0 0 0 0 0 0 0 4 4 0 0 -4 -8 -8 -8 -8 -8 -8 -4 -4 0 0 0 0 0 0 0 0 0 0 0 4 4 4 4 0 0 -4 -8 -8 -8 -8 -8 -4 0 0 0 4 4 4 4 4 0 0 0 4 4 4 4 4 4 0 -4 -8 -8 -8 -8 -4 -4 0 0 4 4 4 4 4 4 4 4 4 4 4 4 4 4 4 0 -4 -4 -8 -8 -4 -4 0 0 4 4 4 4 4 4 4 4 4 8 8 8 8 8 8 4 0 -4 -4 -8 -8 -4 -4 0 4 4 8 8 8 8 8 4 8 8 8 8 8 8 8 8 8 4 0 -4 -4 -4 -4 -4 0 4 8 8 8 8 8 8 8 8 12 12 12 12 12 12 12 8 4 0 -4 -4 -4 -4 -4 0 8 8 12 12 12 12 12 12 12 12 12 12 12 12 12 12 12 8 0 0 -4 -4 -4 0 0 8 12 12 12 12 12 12 12 12 16 16 16 16 16 16 12 12 8 4 0 0 0 0 0 4 8 12 12 16 16 16 16 16 16 16 16 16 16 16 16 16 12 8 4 0 0 0 0 4 4 8 12 16 16 16 16 16 16 16 16 20 20 20 20 20 16 16 8 4 0 0 0 4 4 4 12 12 16 16 16 16 16 16 20 20 20 20 20 20 20 20 16 12 8 4 0 0 4 4 8 12 16 16 20 20 20 20 20 20 20 20 20 20 20 20 20 16 12 8 8 4 4 4 8 8 12 16 20 20 20 20 20 20 20 20 24 24 24 24 24 20 20 16 8 8 8 8 8 8 8 16 20 20 20 20 20 20 20 24 24 24 24 24 24 24 24 20 16 12 8 8 8 8 8 12 16 20 24 24 24 24 24 24 24 24 24 24 24 24 24 24 20 16 12 8 8 8 8 12 12 20 24 24 24 24 24 24 24 24 28 28 28 28 28 28 24 24 20 12 12 8 8 12 12 12 20 24 24 28 28 28 28 28 28 28 28 28 28 28 28 28 24 20 16 12 12 12 12 12 16 20 24 28 28 28 28 28 28 28 28 32 32 32 32 32 32 28 20 16 16 12 12 12 16 16 24 28 28 32 32 28 28 16 28 32 32 32 32 32 32 32 32 24 20 16 16 16 16 16 16 24 28 32 32 32 16 16 16 16 32 36 36 36 36 36 32 32 24 20 16 16 16 16 16 16 20 28 28 16 16 16 16 16 16 16 36 36 36 36 36 32 28 20 16 16 16 16 0 0 4 4 12 16 16 16 16 16 16 16 12 12 12 12 12 12 12 12 12 8 4 0 0 0 0 0 4 8 8 12 16 16 16 16 8 8 8 12 12 12 12 12 12 8 4 0 0 0 0 0 0 4 8 8 8 8 16 16 8 8 8 8 8 12 12 12 12 8 4 4 0 0 0 0 0 0 4 4 8 8 8 8 8 8 8 8 8 8 8 12 12 8 8 4 0 0 0 0 -4 -4 0 0 4 4 8 8 8 8 8 8 8 8 8 8 8 8 8 8 4 0 0 -4 -4 -4 -4 -4 0 0 4 8 8 8 8 8 8 8 8 8 8 8 8 4 4 0 0 -4 -4 -4 -4 -4 -4 0 0 4 4 4 8 8 8 4 4 4 8 8 4 4 4 4 0 -4 -4 -4 -4 -8 -8 -8 -4 0 0 4 4 4 4 4 4 4 4 4 4 4 4 4 0 0 -4 -8 -8 -8 -12 -12 -8 -8 -4 0 0 0 0 0 0 0 0 0 0 0 0 0 0 0 -4 -8 -12 -12 -12 -16 -16 -12 -8 -8 -4 -4 0 0 0 -4 -4 -4 -4 -4 -4 -4 -4 -4 -4 -8 -12 -12 -16 -16 -20 -16 -16 -12 -8 -8 -4 -4 -4 -4 -4 -4 -8 -8 -4 -4 -4 -4 -4 -8 -12 -12 -16 -16 -16 -20 -20 -16 -16 -12 -12 -8 -8 -8 -8 -8 -8 -12 -12 -12 -12 -8 -8 -8 -12 -12 -16 -20 -20 -20 -24 -24 -20 -16 -16 -12 -12 -12 -12 -12 -12 -12 -12 -12 -12 -12 -12 -12 -12 -12 -16 -20 -20 -24 -24 -24 -24 -24 -20 -16 -16 -16 -12 -12 -12 -12 -16 -16 -16 -16 -16 -16 -16 -16 -16 -20 -20 -24 -28 -28 -24 -24 -24 -24 -20 -20 -16 -16 -16 -16 -16 -16 -16 -20 -20 -16 -16 -16 -16 -20 -24 -24 -28 -28 -28 -24 -24 -24 -24 -24 -24 -20 -20 -20 -20 -20 -20 -20 -20 -20 -20 -20 -20 -20 -24 -24 -28 -28 -28 -28 -24 -24 -24 -24 -24 -24 -24 -20 -20 -20 -20 -20 -24 -24 -24 -24 -24 -24 -24 -24 -28 -32 -36 -36 -36 -24 -24 -24 -24 -28 -24 -24 -24 -20 -20 -20 -24 -24 -24 -24 -24 -24 -24 -28 -28 -32 -36 -36 -36 -36'.split(' ').map(Number);
function groundAt(x, z) {
  const gx = clamp((x + FIELD.halfWidth) / (2 * FIELD.halfWidth) * (GROUND_NX - 1), 0, GROUND_NX - 1.001);
  const gz = clamp((z + FIELD.halfLength) / (2 * FIELD.halfLength) * (GROUND_NZ - 1), 0, GROUND_NZ - 1.001);
  const i = Math.floor(gx), j = Math.floor(gz), u = gx - i, v = gz - j;
  const at = (ii, jj) => GROUND_MAP[jj * GROUND_NX + ii];
  // 둘레 네 점의 높이를 거리에 따라 섞습니다 (bilinear 보간)
  return ((at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v) / 100;
}

const PLAYERS = [
  { key: 'mpu', label: 'MPU6050', model: './assets/characters/curly_city.glb', spawn: [-19, 0],
    keys: { up: 'KeyW', down: 'KeyS', left: 'KeyA', right: 'KeyD' } },                          // 왼쪽 화면
  { key: 'phone', label: '폰', model: './assets/characters/polo_city.glb', spawn: [18.6, 0],
    keys: { up: 'ArrowUp', down: 'ArrowDown', left: 'ArrowLeft', right: 'ArrowRight' } },       // 오른쪽 화면
];
const GAME_KEYS = new Set(PLAYERS.flatMap(info => Object.values(info.keys)));

const randomBetween = (low, high) => low + Math.random() * (high - low);
const clamp = (value, low, high) => Math.max(low, Math.min(high, value));
// 기울기(도) → -1 ~ 1. 조금 기울인 것은 0으로 보고(데드존), FULL_DEG에서 1이 됩니다.
function tiltToAxis(degrees) {
  const size = Math.abs(degrees);
  if (size <= DEAD_DEG) return 0;
  return Math.sign(degrees) * Math.min(1, (size - DEAD_DEG) / (FULL_DEG - DEAD_DEG));
}
// 네모(연못)를 몸 반지름만큼 키운 범위 안인가
function insideBlock(x, z, margin) {
  const b = FIELD.block;
  return x > b.x0 - margin && x < b.x1 + margin && z > b.z0 - margin && z < b.z1 + margin;
}

function createTagGame() {
  const $ = id => document.getElementById(id);
  const UP = new THREE.Vector3(0, 1, 0);

  // 맵 전체를 담는 묶음. 이 묶음을 광장의 자리·방향·기울기에 맞춰 놓으면,
  // 그 안에서는 "x는 오른쪽, z는 뒤, y = 0이 바닥"으로 단순하게 계산할 수 있습니다.
  const group = new THREE.Group();
  {
    const [a, b, c] = FIELD.ground;
    const [cx, cz] = FIELD.center;
    const yaw = new THREE.Quaternion().setFromAxisAngle(UP, THREE.MathUtils.degToRad(FIELD.yawDeg));
    const tilt = new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(-a, 1, -b).normalize());
    group.quaternion.copy(tilt).multiply(yaw);        // 먼저 돌리고(yaw), 바닥 기울기만큼 눕힙니다(tilt)
    group.position.set(cx, a * cx + b * cz + c + FIELD.lift, cz);
  }

  // 맵 경계선: 얇은 흰 띠 네 개. 게임 중에만 보입니다.
  const border = new THREE.Group();
  {
    const material = new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.55, depthWrite: false });
    const w = FIELD.halfWidth, l = FIELD.halfLength, t = 0.3;
    for (const [x, z, sx, sz] of [[0, -l, w * 2, t], [0, l, w * 2, t], [-w, 0, t, l * 2], [w, 0, t, l * 2]]) {
      const strip = new THREE.Mesh(new THREE.BoxGeometry(sx, 0.04, sz), material);
      strip.position.set(x, 0.05, z);
      border.add(strip);
    }
    border.visible = false;
    group.add(border);
  }

  // 플레이어 두 명의 상태
  const players = PLAYERS.map((info, index) => {
    const body = new THREE.Group();                   // 자리와 바라보는 방향을 가진 빈 물체. 모델은 이 안에 넣습니다
    const ring = new THREE.Mesh(                      // 발밑의 동그란 띠: 역할 색으로 칠합니다
      new THREE.RingGeometry(BODY_RADIUS * 0.85, BODY_RADIUS * 1.15, 32),
      new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.85, side: THREE.DoubleSide, depthWrite: false }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.06;
    ring.visible = false;
    body.add(ring);
    group.add(body);
    return {
      ...info, index, body, ring,
      mixer: null, actions: {}, clip: null,
      x: info.spawn[0], z: info.spawn[1], facing: Math.PI,   // facing: 몸이 보는 방향 (π = 앞쪽)
      speed: 1, coins: 0, role: 'runner',
      sensor: { x: 0, y: 0, at: -Infinity },          // 센서에서 온 입력 (-1 ~ 1)과 받은 시각
      neutral: null, neutralSum: 0, neutralCount: 0,  // 앞뒤 기울기의 기준 자세 (3·2·1 동안 잡습니다)
      received: 0, hasForward: false,                 // 받은 메시지 수, 앞뒤 값이 들어오는지
    };
  });
  const byKey = Object.fromEntries(players.map(player => [player.key, player]));

  function placeBody(player) {
    player.body.position.set(player.x, groundAt(player.x, player.z), player.z);   // 그 자리의 바닥 높이에 세웁니다
    player.body.rotation.y = player.facing;
  }
  function toSpawn(player) {
    [player.x, player.z] = player.spawn;
    player.facing = Math.PI;
    placeBody(player);
  }
  for (const player of players) toSpawn(player);

  // ───────── 캐릭터 불러오기 ─────────
  let loadJob = null;                       // 한 번 불러오면 다음에 들어올 때는 바로 씁니다
  function load() {
    loadJob ??= Promise.all(players.map(player =>
      new GLTFLoader().loadAsync(player.model).then(gltf => {
        const model = gltf.scene;
        model.scale.setScalar(CHAR_HEIGHT);           // 파일 안의 키가 1이라서, 곱한 숫자가 그대로 키가 됩니다
        model.traverse(object => { if (object.isMesh) object.frustumCulled = false; });   // 뼈로 움직이는 모델은 "화면 밖" 판정이 틀릴 수 있어 끕니다
        player.body.add(model);
        player.mixer = new THREE.AnimationMixer(model);
        for (const clip of gltf.animations) player.actions[clip.name] = player.mixer.clipAction(clip);
        play(player, 'Idle');
      }).catch(error => {
        // 모델 파일이 없어도 게임은 되게, 알약 모양으로 대신합니다
        console.warn('캐릭터를 불러오지 못해 알약 모양으로 대신합니다:', player.model, error);
        const pill = new THREE.Mesh(new THREE.CapsuleGeometry(BODY_RADIUS * 0.8, CHAR_HEIGHT - BODY_RADIUS * 1.6, 6, 16),
          new THREE.MeshStandardMaterial({ color: player.index ? '#ffd24a' : '#6fe3ff' }));
        pill.position.y = CHAR_HEIGHT / 2;
        player.body.add(pill);
      })
    )).then(() => group);
    return loadJob;
  }

  // 동작 바꾸기: 0.15초 동안 앞 동작과 섞어서 뚝 끊기지 않게 합니다
  function play(player, name) {
    if (player.clip === name || !player.actions[name]) return;
    player.actions[player.clip]?.fadeOut(0.15);
    player.actions[name].reset().fadeIn(0.15).play();
    player.clip = name;
  }

  // ───────── 입력: 센서(폰·MPU6050)와 키보드 ─────────
  // 센서 값 하나를 받습니다. mqtt.js가 케이블카에 보내는 것과 같은 메시지입니다.
  //   좌우: tilt(폰이 보내는 보정된 각도) 또는 gamma    앞뒤: beta
  function handleSensor(key, data) {
    const player = byKey[key];
    if (!player || document.hidden) return;
    const now = performance.now();
    player.received++;
    if (data.active === false) {                      // "멈춤" 신호
      player.sensor.x = player.sensor.y = 0; player.sensor.at = now; return;
    }
    const side = Number.isFinite(data.tilt) ? data.tilt : data.gamma;
    if (!Number.isFinite(side) || Math.abs(side) > 90) return;      // 이상한 값은 버립니다
    player.sensor.x = tiltToAxis(side);
    player.hasForward = Number.isFinite(data.beta);
    if (player.hasForward) {
      if (state === 'countdown') { player.neutralSum += data.beta; player.neutralCount++; }   // 기준 자세를 모읍니다
      if (player.neutral === null) player.neutral = data.beta;      // 기준이 아직 없으면 처음 온 값을 기준으로
      player.sensor.y = tiltToAxis((data.beta - player.neutral) * FORWARD_SIGN[key]);
    } else {
      player.sensor.y = 0;                            // 앞뒤 값을 보내지 않는 기기는 좌우로만 움직입니다
    }
    player.sensor.at = now;
  }

  const held = new Set();                             // 지금 눌려 있는 키
  window.addEventListener('keydown', event => {
    if (!active() || !GAME_KEYS.has(event.code)) return;
    if (event.target instanceof HTMLInputElement) return;
    held.add(event.code);
    event.preventDefault();                           // 방향키로 화면이 밀리지 않게
  });
  window.addEventListener('keyup', event => held.delete(event.code));
  window.addEventListener('blur', () => held.clear());

  // 이 플레이어의 지금 입력 (x: 오른쪽 +, y: 앞 +). 키를 누르고 있으면 키보드가, 아니면 센서가 정합니다.
  function readInput(player, out) {
    const k = player.keys;
    out.x = (held.has(k.right) ? 1 : 0) - (held.has(k.left) ? 1 : 0);
    out.y = (held.has(k.up) ? 1 : 0) - (held.has(k.down) ? 1 : 0);
    if (out.x === 0 && out.y === 0 && performance.now() - player.sensor.at < SENSOR_TIMEOUT_MS) {
      out.x = player.sensor.x; out.y = player.sensor.y;
    }
    const size = Math.hypot(out.x, out.y);
    if (size > 1) { out.x /= size; out.y /= size; }   // 대각선으로 가도 더 빠르지 않게
    return Math.min(1, size);
  }

  // ───────── 코인 ─────────
  const coins = [];
  const coinShape = new THREE.CylinderGeometry(0.75, 0.75, 0.14, 28);
  const coinMaterial = new THREE.MeshStandardMaterial({ color: '#ffd24a', emissive: '#8a6200', metalness: 0.2, roughness: 0.35 });
  let coinIn = 0;                                     // 다음 코인까지 남은 시간

  function spawnCoin() {
    for (let attempt = 0; attempt < 20; attempt++) {
      const x = randomBetween(-FIELD.halfWidth + FIELD.sideInset + 1, FIELD.halfWidth - FIELD.sideInset - 1);
      const z = randomBetween(-FIELD.halfLength + 2, FIELD.halfLength - 2);
      if (insideBlock(x, z, 1.6)) continue;                                           // 연못 안에는 만들지 않습니다
      if (players.some(player => Math.hypot(player.x - x, player.z - z) < 5)) continue;   // 캐릭터 바로 옆도 피합니다
      if (coins.some(coin => Math.hypot(coin.x - x, coin.z - z) < 4)) continue;
      const mesh = new THREE.Mesh(coinShape, coinMaterial.clone());
      mesh.material.transparent = true;
      mesh.rotation.z = Math.PI / 2;                  // 눕혀 있는 원통을 세웁니다
      const spinner = new THREE.Group();              // 세운 코인을 빙글빙글 돌리는 부분
      spinner.add(mesh);
      const floor = groundAt(x, z);
      spinner.position.set(x, floor + 1.4, z);
      group.add(spinner);
      coins.push({ x, z, floor, age: 0, spinner, mesh });
      return;
    }
  }
  function removeCoin(coin) {
    group.remove(coin.spinner);
    coin.mesh.material.dispose();
    coins.splice(coins.indexOf(coin), 1);
  }
  function clearCoins() { for (const coin of [...coins]) removeCoin(coin); }

  // ───────── 화면 글자 (HUD) ─────────
  function showStat(player) {
    const role = ROLES[player.role];
    const box = $(`tagRole_${player.key}`);
    if (box) { box.textContent = role.name; box.parentElement.style.color = role.color; }
    if ($(`tagStat_${player.key}`)) $(`tagStat_${player.key}`).textContent = `속도 ${player.speed.toFixed(1)} · 코인 ${player.coins}`;
  }
  function showTime() { if ($('tagTime')) $('tagTime').textContent = Math.ceil(timeLeft); }
  function showBig(text) {
    const big = $('gameBig');                         // 3·2·1 글자는 링 게임과 같은 자리를 씁니다
    if (!big) return;
    big.hidden = !text;
    big.textContent = text || '';
  }
  function showBanners(on) {                          // 화면마다 "술래" / "도망자"를 크게 알려 줍니다
    for (const player of players) {
      const banner = $(`tagBanner_${player.key}`);
      if (!banner) continue;
      banner.hidden = !on;
      banner.textContent = player.role === 'tagger' ? '술래! 잡으러 가세요' : '도망자! 도망치세요';
      banner.style.color = ROLES[player.role].color;
    }
  }
  function hideMarkers() { for (const player of players) if ($(`tagMark_${player.key}`)) $(`tagMark_${player.key}`).hidden = true; }
  function setButton(playing) { if ($('tagBtn')) $('tagBtn').textContent = playing ? '게임 그만하기' : `술래잡기 시작 (${GAME_SECONDS}초)`; }

  // ───────── 게임 흐름 ─────────
  let state = 'idle';                                 // idle(대기) → countdown(3,2,1) → playing(진행) → ended(결과)
  let timeLeft = 0;
  let countdownLeft = 0;
  const active = () => state === 'countdown' || state === 'playing';

  function start() {
    clearCoins();
    held.clear();
    const taggerIndex = Math.random() < 0.5 ? 0 : 1;  // 술래는 무작위로 정합니다
    for (const player of players) {
      player.role = player.index === taggerIndex ? 'tagger' : 'runner';
      player.speed = 1; player.coins = 0;
      player.neutral = null; player.neutralSum = 0; player.neutralCount = 0;
      player.sensor.x = player.sensor.y = 0;
      player.ring.material.color.set(ROLES[player.role].color);
      player.ring.visible = true;
      toSpawn(player);                                // 왼쪽 화면은 맵 왼쪽, 오른쪽 화면은 맵 오른쪽에서 시작
      play(player, 'Idle');
      showStat(player);
    }
    coinIn = 0.5;
    timeLeft = GAME_SECONDS;
    countdownLeft = COUNTDOWN_SECONDS;
    state = 'countdown';
    border.visible = true;
    showTime();
    showBanners(true);
    if ($('tagHud')) $('tagHud').hidden = false;
    if ($('tagResult')) $('tagResult').hidden = true;
    setButton(true);
    document.body.classList.add('game-split');        // 반반 화면: 다른 상자들을 숨깁니다 (index.html의 CSS)
  }

  function leaveSplit() {
    document.body.classList.remove('game-split');
    showBig('');
    showBanners(false);
    hideMarkers();
    border.visible = false;
    held.clear();
    for (const player of players) { player.ring.visible = false; play(player, 'Idle'); }
    if ($('tagHud')) $('tagHud').hidden = true;
    setButton(false);
  }

  function finish(caught) {
    state = 'ended';
    clearCoins();
    leaveSplit();
    const winner = players.find(player => player.role === (caught ? 'tagger' : 'runner'));
    if ($('tagWinner')) {
      $('tagWinner').textContent = `${winner.label} (${ROLES[winner.role].name}) 승리!`;
      $('tagWinner').style.color = ROLES[winner.role].color;
    }
    if ($('tagFinal')) $('tagFinal').textContent = (caught
      ? `${Math.max(1, Math.round(GAME_SECONDS - timeLeft))}초 만에 잡았습니다.`
      : `${GAME_SECONDS}초 동안 잡히지 않았습니다.`)
      + '  ' + players.map(player => `${player.label} 속도 ${player.speed.toFixed(1)}`).join(' · ');
    if ($('tagResult')) $('tagResult').hidden = false;
  }

  // 게임을 완전히 끕니다 (그만하기 버튼, 결과 닫기, 장면에서 나갈 때)
  function stop() {
    state = 'idle';
    clearCoins();
    leaveSplit();
    for (const player of players) toSpawn(player);
    if ($('tagResult')) $('tagResult').hidden = true;
  }

  // 한 명을 움직입니다. 가로(x)와 세로(z)를 따로 시도해서, 벽에 비스듬히 닿으면 벽을 따라 미끄러집니다.
  const input = { x: 0, y: 0 };
  function move(player, dt) {
    const strength = readInput(player, input);
    if (strength < 0.05) { play(player, 'Idle'); return; }
    const step = BASE_SPEED * player.speed * dt;
    const r = BODY_RADIUS;
    const sideLimit = FIELD.halfWidth - FIELD.sideInset - r;
    const nextX = clamp(player.x + input.x * step, -sideLimit, sideLimit);                       // 맵 밖(양옆 화단)으로 못 나갑니다
    if (!insideBlock(nextX, player.z, r)) player.x = nextX;                                        // 연못 안으로 못 들어갑니다
    const nextZ = clamp(player.z - input.y * step, -FIELD.halfLength + r, FIELD.halfLength - r);  // 앞(y +)은 z가 줄어드는 쪽
    if (!insideBlock(player.x, nextZ, r)) player.z = nextZ;
    // 가는 방향으로 몸을 돌립니다 (가까운 쪽으로, 1초에 약 4바퀴 빠르기)
    const want = Math.atan2(input.x, -input.y);
    const turn = Math.atan2(Math.sin(want - player.facing), Math.cos(want - player.facing));
    player.facing += clamp(turn, -dt * 14, dt * 14);
    placeBody(player);
    play(player, 'Run');
    if (player.actions.Run) player.actions.Run.timeScale = 0.55 + 0.45 * strength * player.speed;   // 빠를수록 발도 빨리
  }

  // 매 프레임 한 번 (유니티의 Update). elapsed는 지난 프레임부터 흐른 시간(초)입니다.
  function update(elapsed) {
    const dt = Math.min(elapsed, 0.1);                // 창을 가렸다 돌아와도 시간이 한꺼번에 흐르지 않게
    for (const player of players) player.mixer?.update(dt);   // 동작은 게임 중이 아니어도 계속 틉니다 (서서 숨쉬기)
    if (!active()) return;

    if (state === 'countdown') {
      countdownLeft -= dt;
      showBig(countdownLeft > 0 ? String(Math.ceil(countdownLeft)) : '');
      if (countdownLeft <= 0) {
        // 3·2·1 동안 들고 있던 자세의 평균을 "가만히 있는 자세"로 삼습니다
        for (const player of players) if (player.neutralCount) player.neutral = player.neutralSum / player.neutralCount;
        state = 'playing';
        setTimeout(() => { if (state === 'playing') showBanners(false); }, 1500);
      }
      return;
    }

    timeLeft -= dt;
    if (timeLeft <= 0) { timeLeft = 0; showTime(); finish(false); return; }   // 1분을 버티면 도망자 승리
    showTime();

    for (const player of players) move(player, dt);

    // 잡았는가: 두 몸(원)이 닿으면 술래 승리
    const [one, two] = players;
    if (Math.hypot(one.x - two.x, one.z - two.z) < BODY_RADIUS * 2) { finish(true); return; }

    // 코인: 새로 띄우기, 먹기, 사라지기
    coinIn -= dt;
    if (coinIn <= 0) {
      if (coins.length < MAX_COINS) spawnCoin();
      coinIn = randomBetween(...COIN_GAP);
    }
    for (const coin of [...coins]) {
      coin.age += dt;
      const eater = players.find(player => Math.hypot(player.x - coin.x, player.z - coin.z) < COIN_REACH);
      if (eater) {
        eater.coins++;
        eater.speed = 1 + eater.coins * COIN_BOOST;   // 먹을수록 빨라집니다
        showStat(eater);
        removeCoin(coin);
        continue;
      }
      const remaining = COIN_LIFE - coin.age;
      if (remaining <= 0) { removeCoin(coin); continue; }
      coin.spinner.rotation.y = coin.age * 3;
      coin.spinner.position.y = coin.floor + 1.4 + Math.sin(coin.age * 3) * 0.15;
      coin.spinner.scale.setScalar(Math.min(1, coin.age / 0.25));              // 처음 0.25초 동안 커지며 나타남
      coin.mesh.material.opacity = remaining < 2 ? 0.35 + 0.65 * Math.abs(Math.sin(coin.age * 10)) : 1;   // 사라지기 전 깜빡임
    }
  }

  // ───────── 반반 화면 (scene.js가 부릅니다) ─────────
  // index번째 화면(0 = 왼쪽)의 카메라를 그 플레이어 뒤에 놓습니다.
  // 두 카메라가 똑같은 방향을 보기 때문에, 스플랫을 그리는 순서를 둘이 같이 쓸 수 있습니다.
  const eye = new THREE.Vector3(), look = new THREE.Vector3();
  function placeCamera(index, view) {
    const player = players[index];
    group.updateMatrixWorld();
    const floor = groundAt(player.x, player.z);
    eye.set(player.x, floor + CAMERA.up, player.z + CAMERA.back).applyMatrix4(group.matrixWorld);       // 맵 안의 자리 → 월드 자리
    look.set(player.x, floor + CAMERA.lookUp, player.z - CAMERA.ahead).applyMatrix4(group.matrixWorld);
    view.position.copy(eye);
    view.up.copy(UP);
    view.lookAt(look);
  }

  // 화면마다 상대의 머리 위에 작은 삼각형을 띄웁니다. 상대가 화면 밖이면 가장자리에서 그쪽을 가리킵니다.
  const spot = new THREE.Vector3(), inCamera = new THREE.Vector3();
  function placeMarkers(views, halfWidth, height) {
    for (const player of players) {
      const mark = $(`tagMark_${player.key}`);
      if (!mark) continue;
      if (!active()) { mark.hidden = true; continue; }
      const rival = players[1 - player.index];
      const view = views[player.index];
      spot.set(rival.x, groundAt(rival.x, rival.z) + CHAR_HEIGHT + 0.9, rival.z).applyMatrix4(group.matrixWorld);
      inCamera.copy(spot).applyMatrix4(view.matrixWorldInverse);      // 카메라에서 본 자리 (z가 −면 앞)
      const inFront = inCamera.z < -0.1;
      if (inFront) spot.project(view);                                // 화면 좌표 (−1 ~ 1)
      let sx = spot.x, sy = spot.y, angle = 0;
      const onScreen = inFront && Math.abs(sx) < 0.88 && sy > -0.9 && sy < 0.72;
      if (!onScreen) {
        // 화면 가운데에서 상대 쪽으로 가는 방향을 구해, 가장자리까지 밀어 놓습니다
        const dx = inFront ? sx : inCamera.x, dy = inFront ? sy : Math.min(inCamera.y, -0.001);
        const scale = Math.max(Math.abs(dx) / 0.88, Math.abs(dy) / (dy > 0 ? 0.72 : 0.9), 1e-6);
        sx = dx / scale; sy = dy / scale;
        angle = Math.atan2(-dx, -dy);                                 // 삼각형(▼)을 그 방향으로 돌립니다
      }
      mark.hidden = false;
      mark.style.left = `${player.index * halfWidth + (sx * 0.5 + 0.5) * halfWidth}px`;
      mark.style.top = `${(-sy * 0.5 + 0.5) * height}px`;
      mark.style.color = ROLES[rival.role].color;
      mark.style.transform = `translate(-50%, -100%) rotate(${angle}rad)`;
      mark.classList.toggle('edge', !onScreen);
    }
  }

  // 연결 상태 글자 (게임 시작 전, 1초에 4번)
  setInterval(() => {
    if (!$('tagBox') || $('tagBox').hidden) return;
    for (const player of players) {
      const box = $(`tagIn_${player.key}`);
      if (!box) continue;
      const fresh = performance.now() - player.sensor.at < 2000;
      box.textContent = !player.received ? '신호 없음'
        : `${fresh ? '받는 중' : '끊김'} · ${player.received}개 · ${player.hasForward ? '좌우+앞뒤' : '좌우만'}`;
    }
  }, 250);

  // 버튼 연결 (index.html에 버튼이 있을 때만)
  $('tagBtn')?.addEventListener('click', () => (active() ? stop() : start()));
  $('tagAgain')?.addEventListener('click', start);
  $('tagClose')?.addEventListener('click', stop);
  $('tagQuit')?.addEventListener('click', stop);
  setButton(false);

  return {
    group, load, start, stop, update, handleSensor, placeCamera, placeMarkers, players, coins,
    get state() { return state; },
    get split() { return active(); },                 // 반반 화면으로 그릴 때인지 (scene.js가 봅니다)
    get timeLeft() { return timeLeft; },
  };
}

export const tagGame = createTagGame();
window.__tag = tagGame;   // 콘솔에서 들여다볼 때 씁니다
