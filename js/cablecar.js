// 샌프란 케이블카 2대: 경로 계산, 센서 값 → 속도, 매 프레임 이동
// 이동 규칙은 기존 샌프란 페이지와 똑같고, 달라진 점은 "차마다 상태를 따로 가진다"는 것입니다.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneModel } from 'three/addons/utils/SkeletonUtils.js';

// ───────── 경로 (기존 페이지의 값 그대로) ─────────
export const ROUTE = {
  lower: new THREE.Vector3(-3.2, 0.65, 5.3),   // 출발점. 이름은 기존 코드의 '아래지점'을 따랐습니다
  upperZ: -2,                                   // 반대쪽 끝의 z
  yawDeg: 90,                                   // 차 방향: Y축으로 90°
  pitchDeg: -7,                                 // 차 기울기: 차의 Z축으로 -7°
  carSize: 0.4,                                 // 케이블카 크기 (가장 긴 변 기준)
};
const ONE_WAY_SECONDS = 10;       // 최대 기울기일 때 끝에서 끝까지 걸리는 시간
const SENSOR_TIMEOUT_MS = 1000;   // 이 시간 동안 신호가 없으면 멈춥니다
const DEAD_ZONE_DEG = 5;          // 이 각도 이하는 "수평"으로 보고 멈춤
const FULL_SPEED_RANGE_DEG = 25;  // 5° + 25° = 30°에서 최고 속도

// ───────── 두 대의 설정 ─────────
// x만 다릅니다. 각 차의 X는 고정이고, 움직이는 축은 두 대 모두 월드 Z입니다.
const CAR_SETUP = [
// labelLift는 이름표 높이입니다. 두 차가 가까워서, 이름표가 겹치지 않게 한쪽을 더 높이 띄웁니다.
  { key: 'phone', label: '폰',      color: '#ffd24a', x: ROUTE.lower.x,        labelLift: 0.25 },  // 원래 있던 차 (빨간 차선)
  { key: 'mpu',   label: 'MPU6050', color: '#6fe3ff', x: ROUTE.lower.x - 0.19, labelLift: 0.45 },  // 복제한 차. 폰 차 바로 왼쪽에 조금 띄워 둡니다 (전에는 -0.32라서 나무와 주차된 차를 지나갔습니다)
];

// 기울기 각도 → 속도(-1 ~ 1). 왼쪽(음수)으로 기울이면 +: -Z 방향으로 내려갑니다.
export function tiltSpeed(gamma) {
  const size = Math.abs(gamma);
  if (size <= DEAD_ZONE_DEG) return 0;
  return -Math.sign(gamma) * Math.min(1, (size - DEAD_ZONE_DEG) / FULL_SPEED_RANGE_DEG);
}

// p = 0(출발점) ~ 1(끝). 내려갈 때 월드 -Z로 가면서 Y가 줄고, X는 고정입니다.
export function routePosition(p, x, target = new THREE.Vector3()) {
  const distance = Math.abs(ROUTE.lower.z - ROUTE.upperZ) * p;
  const drop = distance * Math.tan(THREE.MathUtils.degToRad(Math.abs(ROUTE.pitchDeg)));
  return target.set(x, ROUTE.lower.y - drop, ROUTE.lower.z - distance);
}

function placeCar(object, p, x) {
  routePosition(p, x, object.position);
  object.rotation.set(
    0,
    THREE.MathUtils.degToRad(ROUTE.yawDeg),
    THREE.MathUtils.degToRad(ROUTE.pitchDeg),
    'YZX'                                       // 회전 순서: Y 먼저, 그다음 Z
  );
}

// 차 위에 띄우는 이름표 (누가 조종하는 차인지 구분)
function makeLabel(text, color) {
  const canvas = document.createElement('canvas');
  canvas.width = 256; canvas.height = 80;
  const context = canvas.getContext('2d');
  context.fillStyle = 'rgba(6, 11, 18, 0.8)';
  context.beginPath(); context.roundRect(4, 4, 248, 72, 20); context.fill();
  context.strokeStyle = color; context.lineWidth = 4; context.stroke();
  context.fillStyle = color; context.font = 'bold 40px sans-serif';
  context.textAlign = 'center'; context.textBaseline = 'middle';
  context.fillText(text, 128, 42);
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: texture, depthTest: false }));
  sprite.scale.set(0.58, 0.18, 1);
  return sprite;
}

function createCableCars() {
  // 차마다 따로 가지는 상태
  const cars = CAR_SETUP.map(setup => ({
    ...setup,
    p: 0,                       // 경로 위 위치 (0 ~ 1)
    speed: 0,                   // 마지막으로 받은 센서 속도 (-1 ~ 1)
    lastSensorAt: -Infinity,    // 마지막 센서 신호를 받은 시각
    simTime: 0,                 // 자동 시뮬레이션용 시간
    manualSpeed: 0,             // 키보드 · 화면 버튼으로 정한 속도 (-1 ~ 1)
    object: null,               // 화면의 3D 물체
    mixer: null,                // 모델에 애니메이션이 있을 때만 사용
  }));
  const byKey = Object.fromEntries(cars.map(car => [car.key, car]));
  let simulating = false;
  let manual = false;           // true면 센서 대신 키보드 · 화면 버튼으로 움직입니다 (링 게임의 시뮬레이션 모드)
  let group = null;             // 두 대를 담는 묶음 (한 번 불러오면 다시 씁니다)
  let loading = null;

  // GLB를 한 번만 불러오고, 두 번째 차는 복제해서 만듭니다
  function load(url) {
    if (loading) return loading;
    loading = new GLTFLoader().loadAsync(url).then(gltf => {
      const model = gltf.scene;
      // Meshy 모델은 크기가 제각각이라, 가장 긴 변을 1로 맞춥니다
      const box = new THREE.Box3().setFromObject(model);
      const size = box.getSize(new THREE.Vector3());
      model.scale.setScalar(1 / Math.max(size.x, size.y, size.z));
      // 모델의 가장 낮은 점이 y = 0에 오도록 올립니다 (바닥에 붙이기)
      box.setFromObject(model);
      model.position.y -= box.min.y;
      const height = box.max.y - box.min.y;

      group = new THREE.Group();
      cars.forEach((car, index) => {
        const body = index === 0 ? model : cloneModel(model);   // 첫 차는 원본, 둘째 차는 복제
        car.object = new THREE.Group();
        car.object.add(body);
        const label = makeLabel(car.label, car.color);
        label.position.y = height + car.labelLift;
        car.object.add(label);
        car.object.scale.setScalar(ROUTE.carSize);
        if (gltf.animations.length) {
          car.mixer = new THREE.AnimationMixer(body);
          car.mixer.clipAction(gltf.animations[0]).play();
        }
        placeCar(car.object, car.p, car.x);
        group.add(car.object);
      });
      return group;
    });
    return loading;
  }

  // 센서 값 하나를 받아 해당 차의 속도를 정합니다 (폰과 ESP32가 같은 형식으로 보냅니다)
  function handleSensor(key, data) {
    const car = byKey[key];
    if (!car) return;
    if (simulating || manual || document.hidden) return;    // 시뮬레이션과 실제 조종은 섞지 않습니다
    if (data.active === false) {                            // "멈춤" 신호
      car.speed = 0; car.lastSensorAt = performance.now(); return;
    }
    if (!Number.isFinite(data.gamma) || Math.abs(data.gamma) > 90) return;   // 이상한 값은 버립니다
    car.speed = tiltSpeed(data.gamma);
    car.lastSensorAt = performance.now();
  }

  // 한 대(key를 주면) 또는 모두를 멈춥니다
  function stopSensors(key) {
    for (const car of cars) {
      if (key && car.key !== key) continue;
      car.speed = 0; car.lastSensorAt = -Infinity;
    }
  }

  // 키보드 조종을 켜고 끕니다. 켜면 센서 값은 받지 않습니다.
  function setManual(on) {
    if (manual === on) return;
    manual = on;
    stopSensors();
    for (const car of cars) car.manualSpeed = 0;
  }
  function setManualSpeed(key, speed) {
    const car = byKey[key];
    if (car) car.manualSpeed = Math.max(-1, Math.min(1, speed || 0));
  }

  function startSimulation() {
    stopSensors();
    // 지금 위치에서 자연스럽게 이어지도록 시작 시간을 거꾸로 계산합니다
    for (const car of cars) car.simTime = Math.acos(1 - 2 * car.p) / Math.PI * ONE_WAY_SECONDS;
    simulating = true;
  }
  function stopSimulation() { simulating = false; stopSensors(); }

  function reset() {
    stopSimulation();
    setManual(false);
    for (const car of cars) car.p = 0;
  }

  // 지금 실제로 적용되는 속도. 신호가 1초 넘게 끊겼거나 창이 가려지면 0입니다.
  function liveSpeed(car) {
    if (manual) return document.hidden ? 0 : car.manualSpeed;
    const fresh = performance.now() - car.lastSensorAt < SENSOR_TIMEOUT_MS;
    return !document.hidden && fresh ? car.speed : 0;
  }

  // 매 프레임 호출. dt는 최대 0.1초로 자른 시간, realElapsed는 실제로 흐른 시간입니다.
  function update(dt, realElapsed) {
    for (const car of cars) {
      if (simulating) {
        car.simTime += realElapsed;
        car.p = (1 - Math.cos((car.simTime % (ONE_WAY_SECONDS * 2)) / ONE_WAY_SECONDS * Math.PI)) / 2;
      } else {
        // 경로 끝(0과 1)을 넘지 않게 자릅니다
        car.p = Math.max(0, Math.min(1, car.p + liveSpeed(car) * dt / ONE_WAY_SECONDS));
      }
      if (car.object) placeCar(car.object, car.p, car.x);
      if (car.mixer) car.mixer.update(dt);
    }
  }

  // 화면에 보여 줄 상태 글자
  function status(key) {
    const car = byKey[key];
    const speed = liveSpeed(car);
    const motion = simulating ? '자동 시뮬레이션'
      : speed > 0 && car.p < 1 ? '하강 (-Z)'
      : speed < 0 && car.p > 0 ? '상승 (+Z)' : '정지';
    return { motion, percent: Math.round(car.p * 100) };
  }

  return {
    load, handleSensor, stopSensors, startSimulation, stopSimulation, reset, update, status, setManual, setManualSpeed,
    get simulating() { return simulating; },
    cars,                                       // 콘솔에서 값을 들여다볼 때 씁니다
  };
}

// 페이지 전체에서 하나만 씁니다 (MQTT 쪽과 장면 쪽이 같은 상태를 봅니다)
export const cableCars = createCableCars();
