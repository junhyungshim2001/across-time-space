// 지구본 첫 화면: 지구 + 세 장소 표시 + 비행기(임시 모양) + 마우스 이동 + 도착 판정
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { createPlaceScenes } from './scene.js?v=20261214j';
import { setupMemory } from './memory.js?v=20261214c';
import { cableCars } from './cablecar.js?v=20261214d';
import { setupClockPanel, LED_HEX } from './clock.js?v=20261214b';
import { setupCableCarPanel } from './mqtt.js?v=20261214e';   // ?v=… : 고친 파일을 브라우저가 새로 받게 하는 표시
import { tagGame } from './tag.js?v=20261214i';            // 사색의 광장 술래잡기 (scene.js와 똑같은 주소)
import { soccerGame } from './soccer.js?v=20261214j';      // 버지니아 비치 미니 축구 (scene.js와 똑같은 주소)

// ───────── 1. 설정값 (숫자를 바꾸며 실험하는 곳) ─────────
const EARTH_RADIUS = 1;          // 지구 반지름. 모든 크기의 기준
const PLANE_HEIGHT = 1.06;       // 비행기가 떠 있는 높이 (반지름의 1.06배)
const ARRIVE_DEG = 4;            // 이 각도 안으로 들어오면 "가까이 왔다"
const LEAVE_DEG = 7;             // 이 각도 밖으로 나가야 "떠났다" (경계에서 깜빡임 방지)
const DWELL_MS = 800;            // 가까이에서 이만큼 머물러야 도착으로 인정
const MAX_SPEED_DEG = 90;        // 비행기 최고 속도 (1초에 몇 도)
const DEVICE_SPEED_DEG = 40;     // 실물 지구본 신호로 날아갈 때의 속도. 느리게 해서 이동이 눈에 보이게 합니다
const DEVICE_HOLD_MS = 500;      // 도착한 뒤 장면을 열기 전에 잠깐 멈추는 시간
// 가벼운 비행기 모델 (1.3MB). 처음 모델(plane.glb, Meshy, 46MB)은 삼각형 53만 개에 4K 그림 3장이라 늦게 떴습니다.
// 지구본 위에서는 아주 작게 보이므로, 삼각형 4만 개와 1024px 그림 1장으로 다시 만들었습니다 (짝 3차 피드백 반영).
const PLANE_MODEL_URL = './assets/plane_light.glb';
const PLANE_LENGTH = 0.16;       // 비행기 크기 (가장 긴 변, 지구 반지름이 1)
const PLANE_MODEL_YAW_DEG = 90;  // 이 모델은 코가 -X를 보고 있어서, 90° 돌려 코가 진행 방향(+Z)을 보게 합니다

// 세 장소의 위도·경도
const PLACES = [
  { id: 'sasaek',   name: '사색의 광장',   lat: 37.2431, lon: 127.0801 },
  { id: 'sf',       name: '샌프란시스코',  lat: 37.7749, lon: -122.4194 },
  { id: 'virginia', name: '버지니아 비치', lat: 36.8529, lon: -75.9780 },
];

// ───────── 2. 위도·경도 → 공 위의 점 ─────────
// 위도는 위아래(북극 +90, 남극 -90), 경도는 좌우(-180 ~ 180).
// 지구 사진(가로로 펼친 지도)을 공에 입혔을 때의 위치와 맞도록 만든 식입니다.
function latLonToVector(lat, lon, radius = EARTH_RADIUS) {
  const phi = THREE.MathUtils.degToRad(90 - lat);     // 북극에서부터 내려온 각도
  const theta = THREE.MathUtils.degToRad(lon + 180);  // 지도 왼쪽 끝에서부터 돈 각도
  return new THREE.Vector3(
    -radius * Math.sin(phi) * Math.cos(theta),
     radius * Math.cos(phi),
     radius * Math.sin(phi) * Math.sin(theta)
  );
}

// 두 방향 사이의 각도(도). 지구 위 두 지점이 얼마나 떨어져 있는지 잽니다.
function angleBetweenDeg(a, b) {
  return THREE.MathUtils.radToDeg(a.angleTo(b));
}

// ───────── 3. 기본 화면 준비 ─────────
const canvas = document.getElementById('view');
// antialias(가장자리 다듬기)는 끕니다. 스플랫을 그릴 때 부담만 커지기 때문입니다 (기존 샌프란 페이지와 같음)
const renderer = new THREE.WebGLRenderer({ canvas, antialias: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));

const scene = new THREE.Scene();
scene.background = new THREE.Color(0x060b12);

const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 100);

const controls = new OrbitControls(camera, canvas);
controls.enablePan = false;       // 지구본은 돌리기와 확대만
controls.enableDamping = true;
controls.minDistance = 1.5;
controls.maxDistance = 6;

scene.add(new THREE.AmbientLight(0xffffff, 1.6));
// 조명을 카메라에 붙여서, 어느 쪽에서 보든 보는 면이 밝게 보이게 합니다
const sun = new THREE.DirectionalLight(0xffffff, 1.6);
sun.position.set(1, 1, 2);
camera.add(sun);
scene.add(camera);

// ───────── 4. 지구 ─────────
const earth = new THREE.Mesh(
  new THREE.SphereGeometry(EARTH_RADIUS, 64, 64),
  new THREE.MeshStandardMaterial({ color: 0x2a6f97, roughness: 0.9 })
);
scene.add(earth);

// 지구 사진. three.js 공식 예제의 그림을 같은 버전(r180)에서 가져옵니다.
// 불러오기에 실패해도 파란 공은 남아서 나머지 기능은 동작합니다.
const EARTH_TEXTURE_URL =
  'https://cdn.jsdelivr.net/gh/mrdoob/three.js@r180/examples/textures/planets/earth_atmos_2048.jpg';
new THREE.TextureLoader().load(EARTH_TEXTURE_URL, texture => {
  texture.colorSpace = THREE.SRGBColorSpace;
  earth.material.map = texture;
  earth.material.color.set(0xffffff);
  earth.material.needsUpdate = true;
});

// ───────── 5. 장소 표시와 이름표 ─────────
const labelBox = document.getElementById('labels');
for (const place of PLACES) {
  place.direction = latLonToVector(place.lat, place.lon).normalize();   // 지구 중심 → 장소 방향

  place.marker = new THREE.Mesh(
    new THREE.SphereGeometry(0.018, 16, 16),
    new THREE.MeshBasicMaterial({ color: 0xffd24a })
  );
  place.marker.position.copy(place.direction).multiplyScalar(EARTH_RADIUS * 1.005);
  scene.add(place.marker);

  place.label = document.createElement('div');
  place.label.className = 'label';
  place.label.textContent = place.name;
  labelBox.appendChild(place.label);
}

// ───────── 6. 비행기 ─────────
// 먼저 임시 모양을 띄우고, Meshy 모델(46MB)을 다 받으면 바꿔 끼웁니다.
// 약속: 비행기 앞쪽은 +Z, 위쪽은 +Y.
function makePlaceholderPlane() {
  const group = new THREE.Group();
  const white = new THREE.MeshStandardMaterial({ color: 0xf4f6f8, roughness: 0.5 });
  const red = new THREE.MeshStandardMaterial({ color: 0xe5484d, roughness: 0.5 });

  const body = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.09, 12), white);
  body.rotation.x = Math.PI / 2;                    // 원뿔 끝이 +Z(앞)를 보게
  const wing = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.004, 0.022), red);
  const tail = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.004, 0.012), red);
  tail.position.z = -0.038;
  const fin = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.02, 0.014), red);
  fin.position.set(0, 0.01, -0.038);

  group.add(body, wing, tail, fin);
  return group;
}

const plane = new THREE.Group();          // 비행기 전체 (위치·방향은 이 묶음에 줍니다)
let planeBody = makePlaceholderPlane();   // 눈에 보이는 몸체. 나중에 Meshy 모델로 바뀝니다
// 눈에 안 보이는 큰 공: 마우스로 잡기 쉽게 하는 손잡이
const grip = new THREE.Mesh(
  new THREE.SphereGeometry(0.09, 12, 12),
  new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false })
);
plane.add(planeBody, grip);
scene.add(plane);

new GLTFLoader().load(PLANE_MODEL_URL, gltf => {
  const model = gltf.scene;
  // 모델마다 크기와 중심이 달라서, 중심을 원점으로 옮기고 가장 긴 변을 PLANE_LENGTH로 맞춥니다
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  model.position.sub(box.getCenter(new THREE.Vector3()));
  const holder = new THREE.Group();
  holder.add(model);
  holder.scale.setScalar(PLANE_LENGTH / Math.max(size.x, size.y, size.z));
  holder.rotation.y = THREE.MathUtils.degToRad(PLANE_MODEL_YAW_DEG);
  plane.remove(planeBody);
  planeBody = holder;
  plane.add(holder);
  console.log('[비행기 모델 준비 완료] 원래 크기', size.toArray().map(v => v.toFixed(2)).join(' × '));
}, undefined, error => console.warn('비행기 모델을 불러오지 못해 임시 모양을 씁니다.', error));

// 비행기 상태: 지금 방향, 가고 싶은 방향, 앞머리 방향
const planeDirection = latLonToVector(25, -170).normalize();   // 시작: 태평양 위
const targetDirection = planeDirection.clone();
const heading = new THREE.Vector3(1, 0, 0);

// 비행기를 지구 표면에 세웁니다. 위쪽 = 지구 바깥 방향, 앞쪽 = 가는 방향.
function placePlane() {
  const up = planeDirection;
  // 앞머리 방향에서 "위쪽 성분"을 빼서 지면과 나란하게 만듭니다
  const forward = heading.clone().addScaledVector(up, -heading.dot(up));
  if (forward.lengthSq() < 1e-8) forward.set(0, 1, 0).addScaledVector(up, -up.y);
  forward.normalize();
  const right = new THREE.Vector3().crossVectors(up, forward);
  plane.matrixAutoUpdate = false;
  plane.matrix.makeBasis(right, up, forward);
  plane.matrix.setPosition(up.clone().multiplyScalar(PLANE_HEIGHT));
  plane.matrixWorldNeedsUpdate = true;
}
placePlane();

// 카메라는 비행기가 보이는 쪽에서 시작
camera.position.copy(planeDirection).multiplyScalar(3.2).add(new THREE.Vector3(0, 0.8, 0));
controls.update();

// ───────── 7. 마우스로 비행기 끌기 ─────────
// 마우스 위치에서 화면 안쪽으로 보이지 않는 선을 쏘고(레이캐스트),
// 그 선이 지구와 만나는 점을 비행기의 목적지로 삼습니다.
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
let dragging = false;

function setPointer(event) {
  const rect = canvas.getBoundingClientRect();
  pointer.x = (event.clientX - rect.left) / rect.width * 2 - 1;
  pointer.y = -((event.clientY - rect.top) / rect.height * 2 - 1);
  raycaster.setFromCamera(pointer, camera);
}

// capture: true → OrbitControls보다 먼저 이벤트를 받아서, 비행기를 잡았을 때는 지구본이 돌지 않게 합니다
canvas.addEventListener('pointerdown', event => {
  if (event.button !== 0 || places.openId) return;   // 장소 장면이 열려 있으면 비행기는 잡지 않습니다
  setPointer(event);
  plane.updateMatrixWorld(true);
  if (raycaster.intersectObject(grip).length === 0) return;   // 비행기(손잡이)를 안 잡았으면 지구본 돌리기
  dragging = true;
  deviceFlight = null;            // 손으로 잡으면 자동 비행은 그만둡니다
  controls.enabled = false;
  canvas.setPointerCapture(event.pointerId);
  event.stopImmediatePropagation();
}, { capture: true });

canvas.addEventListener('pointermove', event => {
  if (!dragging) return;
  setPointer(event);
  const hit = raycaster.intersectObject(earth)[0];
  if (hit) targetDirection.copy(hit.point).normalize();
});

function endDrag(event) {
  if (!dragging) return;
  dragging = false;
  controls.enabled = true;
  if (canvas.hasPointerCapture(event.pointerId)) canvas.releasePointerCapture(event.pointerId);
}
canvas.addEventListener('pointerup', endDrag);
canvas.addEventListener('pointercancel', endDrag);

// ───────── 8. 도착 판정과 장면 열기 ─────────
// 입력(마우스·나중의 리드 스위치)과 반응(장면 열기)을 나누는 연결점입니다.
// 누가 불렀는지와 상관없이 onArrive(place)만 부르면 그 장소의 장면이 열립니다.
// 추억 화면(사진·글귀·노래). 장소로 가는 동안 보여 주고, 장면 안의 폴라로이드를 누르면 다시 엽니다 (memory.js)
const memory = setupMemory({ onBack: () => backToGlobe() });
const places = createPlaceScenes(renderer, canvas, { onPolaroid: id => memory.showPopup(id) });

const globeUi = [document.getElementById('title'), document.getElementById('labels'), document.getElementById('status'),
  document.getElementById('clockPanel')];
const arriveBox = document.getElementById('arrive');
const arriveName = document.getElementById('arriveName');
const arriveText = document.getElementById('arriveText');
const reopenBtn = document.getElementById('reopenBtn');
const placeBar = document.getElementById('placeBar');
const placeName = document.getElementById('placeName');
const placeInfo = document.getElementById('placeInfo');
const loadBar = document.getElementById('loadBar');
const loadFill = document.getElementById('loadFill');
const speedBox = document.getElementById('speedBox');
const sceneHint = document.getElementById('sceneHint');   // 폴라로이드 안내 글 (장소 장면에서만 보임)
const sfPanel = document.getElementById('sfPanel');   // 기기 연결 화면 (지구본 화면과 샌프란 장면에서 보임)
const carOnly = document.getElementById('carOnly');   // 그 안에서 케이블카에만 쓰는 부분
const tryBox = document.getElementById('tryBox');     // "장비 없이 케이블카 움직여 보기" 버튼 (샌프란 장면에서만 보임)
// 연결 화면을 준비합니다. 실물 지구본에서 도착 신호가 오면 arriveFromDevice(장소 id)를 부릅니다
const tagBox = document.getElementById('tagBox');     // 술래잡기 시작 버튼 상자 (사색의 광장에서만 보임)
const socBox = document.getElementById('socBox');     // 축구 시작 버튼 상자 (버지니아 비치에서만 보임)
const carPanel = setupCableCarPanel(cableCars, id => arriveFromDevice(id),
  (key, data) => { tagGame.handleSensor(key, data); soccerGame.handleSensor(key, data); });    // 폰·MPU6050의 기울기를 술래잡기·축구 캐릭터에도 보냅니다
const speedValue = document.getElementById('speedValue');
// 세 곳의 시간과 전구 색 (clock.js). 색이 정해질 때마다 지구본 위 점을 그 색으로 칠하고,
// 같은 값을 MQTT로 실물 지구본에 보냅니다. 연결 전이면 화면에만 나타납니다.
const clock = setupClockPanel(PLACES, colors => {
  for (const place of PLACES) place.marker.material.color.set(LED_HEX[colors[place.id]]);
  return carPanel.sendLed ? carPanel.sendLed(colors) : false;
});

// 이동 속도 단계. 버튼을 누를 때마다 한 칸씩 옮깁니다.
const SPEED_STEPS = [0.25, 0.5, 1, 2, 4, 8];
let speedIndex = 2;                                  // 처음은 1×
function changeSpeed(direction) {
  speedIndex = Math.max(0, Math.min(SPEED_STEPS.length - 1, speedIndex + direction));
  places.setSpeedScale(SPEED_STEPS[speedIndex]);
  speedValue.textContent = SPEED_STEPS[speedIndex] + '×';
}
document.getElementById('slowerBtn').addEventListener('click', () => changeSpeed(-1));
document.getElementById('fasterBtn').addEventListener('click', () => changeSpeed(+1));
let arrivedPlace = null;      // 지금 도착해 있는 장소
let nearSince = null;         // 가까이 들어온 시각
let deviceFlight = null;      // 실물 지구본 신호를 받아 날아가는 중인 목적지 (없으면 null)
let landedAt = null;          // 그 목적지에 닿은 시각
let loadSeconds = null;       // 이번 장면을 불러오는 데 걸린 시간

async function openPlace(place) {
  arriveName.textContent = place.name;
  arriveBox.hidden = false;
  reopenBtn.hidden = true;
  if (!places.has(place.id)) {
    loadBar.hidden = true;
    arriveText.textContent = '도착했습니다. 이 장소의 장면은 아직 준비 중입니다.';
    if (memory.has(place.id)) memory.showOnly(place.id);   // 3D 장면이 없어도 사진과 노래는 보여 줍니다
    return;
  }
  // 장면을 내려받는 동안 추억 화면을 띄우고 그 장소의 노래를 틉니다
  if (memory.has(place.id)) { memory.showLoading(place.id); arriveBox.hidden = true; }
  // 지구본 화면을 숨기고 장소 화면으로 바꿉니다
  controls.enabled = false;
  for (const element of globeUi) element.hidden = true;
  placeBar.hidden = false;
  speedBox.hidden = false;
  sceneHint.hidden = false;
  sfPanel.hidden = place.id !== 'sf';                // 장면 안에서는 샌프란에서만 연결 화면을 보여 줍니다
  carOnly.hidden = place.id !== 'sf';                // 케이블카 버튼과 상태도 샌프란에서만
  tryBox.hidden = place.id !== 'sf';
  tagBox.hidden = place.id !== 'sasaek';
  socBox.hidden = place.id !== 'virginia';
  loadBar.hidden = false;
  loadFill.style.width = '0%';
  placeName.textContent = place.name;
  placeInfo.textContent = '';
  loadSeconds = null;
  try {
    const seconds = await places.open(place.id, (text, fraction) => {
      const percent = Math.round(fraction * 100);
      loadFill.style.width = percent + '%';
      arriveText.textContent = fraction < 1 ? `${text} ${percent}%` : text;
      memory.setProgress(arriveText.textContent, fraction);
    });
    if (seconds === null) return;                 // 불러오는 도중에 닫은 경우
    loadSeconds = seconds;
    arriveBox.hidden = true;
    memory.setReady();                            // "장소로 들어가기" 버튼이 나타납니다
    console.log('[장면 준비 완료]', place.id, seconds.toFixed(1) + '초');
  } catch (error) {
    console.error(error);
    loadBar.hidden = true;
    arriveText.textContent = '장면을 불러오지 못했습니다: ' + (error?.message || error);
    memory.setError(arriveText.textContent);
  }
}

function backToGlobe() {
  places.close();
  memory.close();                                     // 지구본으로 돌아오면 추억 화면을 닫고
  memory.stopMusic();                                 // 노래도 끕니다
  placeBar.hidden = true;
  speedBox.hidden = true;
  sceneHint.hidden = true;
  sfPanel.hidden = false;                             // 지구본 화면에서는 연결 화면이 다시 보입니다
  carOnly.hidden = true;
  tryBox.hidden = true;
  tagBox.hidden = true;
  socBox.hidden = true;
  carPanel.stopSimulation();
  cableCars.reset();                                  // 장면을 나가면 케이블카 두 대를 출발점으로 돌려놓습니다 (다시 들어오면 처음 자리에서 시작)
  loadBar.hidden = true;
  for (const element of globeUi) element.hidden = false;
  controls.enabled = true;
  // 비행기는 아직 그 장소 위에 있으므로, 다시 들어갈 수 있는 버튼을 보여 줍니다
  if (arrivedPlace) {
    arriveName.textContent = arrivedPlace.name;
    arriveText.textContent = '비행기가 아직 이곳에 있습니다.';
    reopenBtn.hidden = !(places.has(arrivedPlace.id) || memory.has(arrivedPlace.id));
    arriveBox.hidden = false;
  }
}
document.getElementById('backBtn').addEventListener('click', backToGlobe);
reopenBtn.addEventListener('click', () => { if (arrivedPlace) openPlace(arrivedPlace); });

export function onArrive(place) {
  console.log('[도착]', place.id);
  openPlace(place);
}
export function onLeave(place) {
  console.log('[출발]', place.id);
  arriveBox.hidden = true;
  memory.close();
  memory.stopMusic();
}

// 실물 지구본에서 온 도착 신호를 처리합니다 (mqtt.js가 부릅니다).
// 바로 장면을 열지 않고, 화면 속 비행기가 그 장소까지 날아가는 모습을 먼저 보여 줍니다.
// 장면을 여는 일은 비행기가 닿은 뒤에 frame()이 onArrive로 이어 줍니다.
// 돌려주는 값: 장소 이름. 약속에 없는 id면 null.
function arriveFromDevice(id) {
  const place = PLACES.find(p => p.id === id);
  if (!place) return null;
  if (places.openId === place.id) return place.name;   // 이미 그 장면 안입니다. 같은 신호가 또 와도 다시 열지 않습니다
  if (deviceFlight === place) return place.name;       // 이미 그곳으로 날아가는 중입니다
  if (memory.openFor === place.id && memory.mode !== 'popup') return place.name;   // 그 장소의 추억 화면이 이미 떠 있습니다
  if (places.openId) backToGlobe();                    // 다른 장면 안이면 먼저 지구본으로 돌아옵니다
  if (arrivedPlace && arrivedPlace !== place) onLeave(arrivedPlace);
  arrivedPlace = null;
  nearSince = null;
  console.log('[지구본 기기 신호]', place.id);
  // 목적지만 정해 둡니다. 실제로 옮기는 일은 frame()이 매 화면마다 조금씩 합니다
  targetDirection.copy(place.direction);
  deviceFlight = place;
  landedAt = null;
  arriveName.textContent = place.name;
  arriveText.textContent = '비행기가 이동하고 있습니다.';
  reopenBtn.hidden = true;
  loadBar.hidden = true;
  arriveBox.hidden = false;
  return place.name;
}

// 자동 비행 중에는 카메라가 비행기를 따라가서, 지구 반대편으로 가도 보이게 합니다.
const followDirection = new THREE.Vector3();
function followPlane(dt) {
  const distance = camera.position.length();
  followDirection.copy(planeDirection).multiplyScalar(3.2).add(new THREE.Vector3(0, 0.8, 0)).normalize();
  const amount = 1 - Math.exp(-3 * dt);              // 매 화면마다 남은 거리의 일부만 따라가서 부드럽게 움직입니다
  camera.position.normalize().lerp(followDirection, amount).normalize().multiplyScalar(distance);
}

function checkArrival(now) {
  // 가장 가까운 장소 찾기
  let nearest = null, nearestDeg = Infinity;
  for (const place of PLACES) {
    const deg = angleBetweenDeg(planeDirection, place.direction);
    place.label.classList.toggle('near', deg < ARRIVE_DEG);
    if (deg < nearestDeg) { nearestDeg = deg; nearest = place; }
  }

  if (deviceFlight) {
    // 자동 비행 중: 지나가는 장소는 도착으로 치지 않습니다. 도착은 frame()이 목적지에서만 판정합니다
    nearSince = null;
    return { nearest, nearestDeg };
  }

  if (arrivedPlace) {
    // 이미 도착한 상태: 충분히 멀어져야 떠난 것으로 봅니다
    if (angleBetweenDeg(planeDirection, arrivedPlace.direction) > LEAVE_DEG) {
      onLeave(arrivedPlace);
      arrivedPlace = null;
      nearSince = null;
    }
  } else if (nearestDeg < ARRIVE_DEG) {
    // 가까이 들어옴: 스쳐 지나가는 것을 거르려고 잠깐 머무는지 봅니다
    if (nearSince === null) nearSince = now;
    if (now - nearSince >= DWELL_MS) {
      arrivedPlace = nearest;
      onArrive(nearest);
    }
  } else {
    nearSince = null;
  }
  return { nearest, nearestDeg };
}

// ───────── 9. 매 프레임 반복 ─────────
const statusBox = document.getElementById('status');
const screenPoint = new THREE.Vector3();
const cameraDirection = new THREE.Vector3();
let lastTime = performance.now();
let fpsFrames = 0, fpsSince = performance.now();   // FPS(1초에 그린 화면 수) 세기

function resize() {
  const width = window.innerWidth, height = window.innerHeight;
  renderer.setSize(width, height, false);
  camera.aspect = width / height;
  camera.updateProjectionMatrix();
  places.resize(width, height);
}
window.addEventListener('resize', resize);
resize();

function updateLabels() {
  cameraDirection.copy(camera.position).normalize();
  for (const place of PLACES) {
    // 지구 뒤편에 있는 장소의 이름표는 숨깁니다
    const facing = place.direction.dot(cameraDirection) > 0.15;
    place.label.hidden = !facing;
    if (!facing) continue;
    screenPoint.copy(place.marker.position).project(camera);   // 3D 위치 → 화면 좌표(-1 ~ 1)
    const x = (screenPoint.x + 1) / 2 * window.innerWidth;
    const y = (1 - screenPoint.y) / 2 * window.innerHeight;
    place.label.style.transform = `translate(${x + 10}px, ${y - 10}px)`;
  }
}

function frame(now) {
  const realElapsed = Math.max(0, (now - lastTime) / 1000);   // 실제로 흐른 시간(초)
  const dt = Math.min(0.1, realElapsed);   // 계산에 쓰는 시간. 탭을 떠났다 돌아올 때 크게 튀지 않도록 0.1초로 자릅니다
  lastTime = now;

  // 장소 장면이 열려 있으면 그 장면만 그리고, 지구본 쪽 계산은 쉽니다
  if (places.openId) {
    places.render(dt, realElapsed);
    fpsFrames++;
    if (now - fpsSince >= 1000) {
      const fps = fpsFrames * 1000 / (now - fpsSince);
      fpsFrames = 0; fpsSince = now;
      if (loadSeconds !== null) placeInfo.textContent = `불러오기 ${loadSeconds.toFixed(1)}초 · ${fps.toFixed(0)} FPS`;
    }
    requestAnimationFrame(frame);
    return;
  }

  // 비행기를 목적지 쪽으로, 최고 속도 안에서 조금씩 옮깁니다
  const remaining = planeDirection.angleTo(targetDirection);
  if (remaining > 1e-4) {
    const speedDeg = deviceFlight ? DEVICE_SPEED_DEG : MAX_SPEED_DEG;
    const step = Math.min(remaining, THREE.MathUtils.degToRad(speedDeg) * dt);
    const before = planeDirection.clone();
    // 두 방향 사이를 비율만큼 이동 (짧은 구간이라 직선 보간 후 길이를 1로 맞춰도 충분합니다)
    planeDirection.lerp(targetDirection, step / remaining).normalize();
    heading.copy(planeDirection).sub(before);
    placePlane();
  }

  // 실물 지구본 신호로 날아가는 중이면: 카메라가 따라가고, 닿으면 잠깐 멈췄다가 장면을 엽니다
  if (deviceFlight) {
    followPlane(dt);
    if (planeDirection.angleTo(deviceFlight.direction) < 1e-3) {
      if (landedAt === null) landedAt = now;
      if (now - landedAt >= DEVICE_HOLD_MS) {
        const place = deviceFlight;
        deviceFlight = null;
        arrivedPlace = place;
        onArrive(place);
      }
    }
  }

  const { nearest, nearestDeg } = checkArrival(now);
  statusBox.textContent = `가장 가까운 장소: ${nearest.name} · ${nearestDeg.toFixed(1)}° 떨어짐`;

  controls.update();
  updateLabels();
  renderer.render(scene, camera);
  requestAnimationFrame(frame);
}
requestAnimationFrame(frame);

// 브라우저 콘솔에서 시험할 수 있게 열어 둡니다. 예: __globe.flyTo('sf')
window.__globe = {
  PLACES, places, plane, cableCars,
  flyTo(id) {
    const place = PLACES.find(p => p.id === id);
    if (place) targetDirection.copy(place.direction);
  },
  arriveFromDevice,   // 기기 없이 시험: __globe.arriveFromDevice('sf')
  get flyingTo() { return deviceFlight ? deviceFlight.id : null; },
  clock,              // 시험: __globe.clock.set('sf', 'red')
  memory,
};
