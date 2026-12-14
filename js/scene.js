// 장소 장면(3DGS) 열기와 닫기
// 지구본과 같은 화면(렌더러)을 쓰고, 그릴 대상만 바꿉니다.
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { SparkRenderer, SplatMesh } from '@sparkjsdev/spark';
import { cableCars, ROUTE, routePosition } from './cablecar.js?v=20261214d';   // globe.js와 똑같은 주소여야 같은 케이블카를 함께 씁니다
import { ringGame } from './game.js?v=20261214h';        // 샌프란 링 게임 (링 띄우기, 점수, 30초)
import { tagGame } from './tag.js?v=20261214i';          // 사색의 광장 술래잡기 (globe.js와 똑같은 주소여야 같은 게임을 씁니다)
import { soccerGame } from './soccer.js?v=20261214k';    // 버지니아 비치 미니 축구 (globe.js와 똑같은 주소)

// 장소별 설정. 카메라 값은 화면을 보며 맞추는 숫자입니다.
const PLACE_SCENES = {
  sf: {
    splat: './assets/sf.spz',
    parts: 2,                            // 90MB 조각 수 (tools/split_assets.py가 만든 개수)
    bytes: 128010924,                    // 전체 크기. 진행률(받은 양 ÷ 전체)을 계산할 때 씁니다
    cameraPosition: [-3.2, 1.15, 6.5],   // 케이블카 바로 뒤, 선로 위에서 시작 (X가 선로와 같음)
    cameraTarget: [-3.2, 0.8, 5.3],      // 케이블카 출발 위치를 바라봅니다
    flipUpsideDown: true,                // 이 파일은 위아래가 뒤집혀 저장돼 있어서 돌려 세웁니다
    cableCar: './assets/cablecar.glb',
    polaroid: { position: [-3.44, 0.78, 5.72], size: 0.1 },   // 추억 사진을 여는 폴라로이드 카메라의 자리와 크기
  },
  sasaek: {
    splat: './assets/sasaek.spz',
    parts: 3,
    bytes: 196292295,
    cameraPosition: [12.3, 5.0, 44.5],   // "We ♥ KHU" 문구 바로 앞에서 본관을 바라보는 구도
    cameraTarget: [5.7, 0, 24.6],
    flipUpsideDown: false,               // 이 파일은 이미 바로 서 있습니다 (돌리면 거꾸로 보임)
    polaroid: { position: [9.13, 2.96, 40.65], size: 0.6 },   // "We ♥ KHU" 문구 왼쪽 위
    tagGame: true,                       // 술래잡기 캐릭터 두 명을 함께 올립니다
  },
  virginia: {
    splat: './assets/virginia.spz',
    parts: 2,
    bytes: 101422063,
    cameraPosition: [3.9, -0.1, 15],     // 모래사장 위 눈높이. 왼쪽이 바다, 오른쪽이 호텔 (이 스캔은 모래 높이가 y = -1.8쯤입니다)
    cameraTarget: [3.9, -0.45, 7],
    flipUpsideDown: false,               // 이 파일은 바로 서 있습니다
    polaroid: { position: [2.7, -0.63, 12], size: 0.45 },
    soccerGame: true,                    // 미니 축구 캐릭터 두 명을 함께 올립니다 (코트와 공은 게임을 시작하면 나타남)
  },
};

// ── 폴라로이드 카메라 (누르면 추억 사진 창이 열립니다) ──
// 모델: "Retro Polaroid Camera" by Jackmcm (Sketchfab), CC BY 4.0
const POLAROID_URL = './assets/polaroid.glb';
let polaroidJob = null;                  // 한 번 불러오면 다음 장면에서도 같은 것을 씁니다
function loadPolaroid() {
  polaroidJob ??= new GLTFLoader().loadAsync(POLAROID_URL).then(async gltf => {
    const model = gltf.scene;
    // 이 파일은 색 그림을 예전 방식(specular-glossiness)으로 적어 두어서 three.js가 그림을 찾지 못합니다.
    // 그래서 파일 안의 그림을 직접 꺼내 입힙니다. 파일 자체는 고치지 않습니다.
    const old = gltf.parser.json.materials?.[0]?.extensions?.KHR_materials_pbrSpecularGlossiness;
    const map = old?.diffuseTexture ? await gltf.parser.getDependency('texture', old.diffuseTexture.index) : null;
    if (map) map.colorSpace = THREE.SRGBColorSpace;
    model.traverse(object => {
      if (!object.isMesh) return;
      if (map) { object.material.map = map; object.material.color.set(0xffffff); }
      object.material.metalness = 0;            // 금속처럼 계산하면 주변이 없는 곳에서 검게 보입니다
      object.material.roughness = 0.6;
      object.material.needsUpdate = true;
    });
    // 가운데가 원점, 가장 긴 변이 1이 되게 맞춥니다. 장면마다 size만 곱하면 됩니다.
    const box = new THREE.Box3().setFromObject(model);
    const size = box.getSize(new THREE.Vector3());
    model.position.sub(box.getCenter(new THREE.Vector3()));
    const spinner = new THREE.Group();            // 천천히 도는 부분
    spinner.add(model);
    spinner.scale.setScalar(1 / Math.max(size.x, size.y, size.z));
    // "추억 보기" 이름표: 항상 화면을 보는 그림(Sprite)입니다
    const paper = document.createElement('canvas');
    paper.width = 320; paper.height = 96;
    const pen = paper.getContext('2d');
    pen.fillStyle = 'rgba(6, 11, 18, .85)'; pen.strokeStyle = '#ffd24a'; pen.lineWidth = 5;
    pen.beginPath(); pen.roundRect(4, 4, 312, 88, 30); pen.fill(); pen.stroke();
    pen.fillStyle = '#ffd24a'; pen.font = 'bold 44px "Malgun Gothic", sans-serif';
    pen.textAlign = 'center'; pen.textBaseline = 'middle'; pen.fillText('추억 보기', 160, 50);
    const label = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(paper), depthTest: false }));
    label.scale.set(1.1, 0.33, 1);
    label.position.y = 0.85;
    // 누르기 쉽도록, 보이지 않는 공으로 카메라보다 넉넉한 범위를 잡습니다
    const hit = new THREE.Mesh(new THREE.SphereGeometry(0.7), new THREE.MeshBasicMaterial({ transparent: true, opacity: 0, depthWrite: false }));
    const root = new THREE.Group();
    root.add(spinner, label, hit);
    root.userData = { spinner, targets: [hit, label] };
    return root;
  });
  return polaroidJob;
}

// GitHub는 100MB가 넘는 파일을 받지 않아서, 큰 스캔 파일은 90MB 조각으로 올려 두었습니다.
// 조각을 모두 받아 순서대로 이어 붙이면 원래 파일과 똑같은 바이트가 됩니다.
async function downloadInParts(baseUrl, parts, totalBytes, onProgress) {
  let loaded = 0;                                  // 지금까지 받은 바이트 수 (모든 조각 합계)
  const buffers = await Promise.all(
    Array.from({ length: parts }, async (_, index) => {
      const response = await fetch(`${baseUrl}.part${index}`);
      if (!response.ok) throw new Error(`조각 ${index}을 받지 못했습니다 (${response.status})`);
      // 파일은 한 번에 오지 않고 작은 덩어리로 나뉘어 옵니다. 덩어리가 올 때마다 진행률을 알립니다.
      const reader = response.body.getReader();
      const chunks = [];
      let size = 0;
      for (;;) {
        const { done, value } = await reader.read();
        if (done) break;
        chunks.push(value);
        size += value.length;
        loaded += value.length;
        onProgress(Math.min(1, loaded / totalBytes));
      }
      const buffer = new Uint8Array(size);
      let offset = 0;
      for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.length; }
      return buffer;
    })
  );
  const whole = new Uint8Array(buffers.reduce((sum, buffer) => sum + buffer.length, 0));
  let offset = 0;
  for (const buffer of buffers) { whole.set(buffer, offset); offset += buffer.length; }
  return whole;
}

export function createPlaceScenes(renderer, canvas, { onPolaroid = () => {} } = {}) {
  const scene = new THREE.Scene();
  // 마지막 숫자(far)는 "이 거리보다 먼 것은 그리지 않는다"는 한계입니다.
  // 200이면 먼 배경이 잘려서, 멀리까지 보이도록 크게 잡았습니다.
  const camera = new THREE.PerspectiveCamera(60, 1, 0.05, 5000);
  const controls = new OrbitControls(camera, canvas);
  controls.enableDamping = true;
  controls.enabled = false;                       // 장면이 열렸을 때만 켭니다

  const spark = new SparkRenderer({ renderer });  // 스플랫은 이 물체가 그립니다
  scene.add(spark);
  scene.add(new THREE.AmbientLight(0xffffff, 0.9));   // 스플랫은 조명이 필요 없지만 GLB는 필요합니다
  const sun = new THREE.DirectionalLight(0xffffff, 1.6);
  sun.position.set(2, 4, 3);
  scene.add(sun);

  // ── 키보드로 걸어 다니기 (W/A/S/D, Q·E는 아래·위, Shift는 빠르게) ──
  // event.code는 "자판의 어느 자리인가"를 알려 줘서, 한글 입력 상태여도 똑같이 동작합니다.
  const MOVE_KEYS = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'];
  const pressed = new Set();
  window.addEventListener('keydown', event => {
    if (!openId || !MOVE_KEYS.includes(event.code)) return;
    if (event.target instanceof HTMLInputElement) return;      // 글자를 입력하는 중이면 무시
    pressed.add(event.code);
    event.preventDefault();
  });
  window.addEventListener('keyup', event => pressed.delete(event.code));
  window.addEventListener('blur', () => pressed.clear());     // 창을 떠나면 키가 눌린 채로 남지 않게

  const forward = new THREE.Vector3(), right = new THREE.Vector3(), move = new THREE.Vector3();
  const UP = new THREE.Vector3(0, 1, 0);
  let moveSpeed = 2;        // 1초에 움직이는 거리
  let speedScale = 1;       // 화면의 속도 버튼으로 바꾸는 배수

  function walk(dt) {
    if (splitOn) { pressed.clear(); return; }      // 게임 중(반반 화면)에는 키보드가 캐릭터를 움직입니다
    if (pressed.size === 0) return;
    camera.getWorldDirection(forward);            // 카메라가 보는 방향
    forward.y = 0;                                // 위아래 성분을 빼서 땅과 나란하게
    if (forward.lengthSq() < 1e-6) return;        // 정확히 위나 아래를 볼 때는 방향을 알 수 없음
    forward.normalize();
    right.crossVectors(forward, UP);              // 앞 × 위 = 오른쪽
    move.set(0, 0, 0);
    if (pressed.has('KeyW')) move.add(forward);
    if (pressed.has('KeyS')) move.sub(forward);
    if (pressed.has('KeyD')) move.add(right);
    if (pressed.has('KeyA')) move.sub(right);
    if (pressed.has('KeyE')) move.add(UP);
    if (pressed.has('KeyQ')) move.sub(UP);
    if (move.lengthSq() === 0) return;
    const fast = pressed.has('ShiftLeft') || pressed.has('ShiftRight');
    move.normalize().multiplyScalar(moveSpeed * speedScale * (fast ? 3 : 1) * dt);
    camera.position.add(move);                    // 카메라와
    controls.target.add(move);                    // 바라보는 점을 함께 옮겨야 시선이 그대로 유지됩니다
  }

  let openId = null;        // 지금 열려 있는 장소 id
  let splat = null;         // 지금 장면의 스플랫
  let extras = [];          // 케이블카처럼 함께 올린 물체들
  let hasCableCars = false; // 지금 장면에 케이블카가 있는가
  let hasTag = false;       // 지금 장면에 술래잡기 캐릭터가 있는가
  let hasSoccer = false;    // 지금 장면에 축구 캐릭터가 있는가
  let openToken = 0;        // 불러오는 도중 닫았을 때, 늦게 도착한 결과를 버리기 위한 번호
  let polaroid = null;      // 지금 장면에 놓인 폴라로이드 카메라
  let polaroidTime = 0;

  // ── 폴라로이드 누르기 ──
  // 화면의 한 점에서 3D 공간으로 보이지 않는 선(ray)을 쏘아서, 그 선이 카메라에 닿는지 봅니다.
  const raycaster = new THREE.Raycaster();
  const pointer = new THREE.Vector2();
  function hitsPolaroid(event) {
    if (!openId || !polaroid) return false;
    const rect = canvas.getBoundingClientRect();
    pointer.set(((event.clientX - rect.left) / rect.width) * 2 - 1, -((event.clientY - rect.top) / rect.height) * 2 + 1);
    if (ringGame.split || tagGame.split || soccerGame.split) return false;   // 게임 중(반반 화면)에는 폴라로이드를 누를 수 없습니다
    raycaster.setFromCamera(pointer, camera);
    return raycaster.intersectObjects(polaroid.userData.targets, false).length > 0;
  }
  let downAt = null;        // 누르기 시작한 자리. 끌어서 시점을 돌린 것과 '누른 것'을 구별합니다
  canvas.addEventListener('pointerdown', event => { downAt = openId ? [event.clientX, event.clientY] : null; });
  canvas.addEventListener('pointerup', event => {
    if (!downAt) return;
    const moved = Math.hypot(event.clientX - downAt[0], event.clientY - downAt[1]);
    downAt = null;
    if (moved < 6 && hitsPolaroid(event)) onPolaroid(openId);
  });
  canvas.addEventListener('pointermove', event => {
    if (!openId || event.buttons) return;
    canvas.style.cursor = hitsPolaroid(event) ? 'pointer' : '';   // 카메라 위에서는 손가락 모양
  });

  function has(id) { return id in PLACE_SCENES; }

  // 장면 열기. onProgress(글자)로 진행 상황을 알려 주고, 끝나면 걸린 시간(초)을 돌려줍니다.
  async function open(id, onProgress = () => {}) {
    const config = PLACE_SCENES[id];
    if (!config) throw new Error('아직 준비되지 않은 장소입니다: ' + id);
    close();
    const token = ++openToken;
    openId = id;
    const startedAt = performance.now();

    moveSpeed = config.moveSpeed ?? 2;
    pressed.clear();
    camera.position.set(...config.cameraPosition);
    controls.target.set(...config.cameraTarget);
    controls.enabled = true;
    controls.update();

    // onProgress(글자, 0~1 사이 진행률)
    onProgress('배경 내려받는 중', 0);
    const fileBytes = await downloadInParts(config.splat, config.parts, config.bytes,
      fraction => onProgress('배경 내려받는 중', fraction));
    if (token !== openToken) return null;         // 받는 사이에 닫았으면 그만둡니다
    onProgress('압축 풀고 준비하는 중…', 1);
    const mesh = new SplatMesh({ fileBytes, fileName: config.splat });
    // 스캔 파일 중에는 Y축이 아래를 향하는 것이 있습니다 → X축으로 180° 돌려 바로 세웁니다
    if (config.flipUpsideDown) mesh.quaternion.set(1, 0, 0, 0);
    splat = mesh;
    scene.add(mesh);

    const jobs = [mesh.initialized];
    if (config.cableCar) {
      // 케이블카 2대 묶음. 한 번 불러오면 다음에 들어올 때는 바로 씁니다
      jobs.push(cableCars.load(config.cableCar).then(carGroup => {
        if (token !== openToken) return;          // 그 사이에 닫았으면 버립니다
        extras.push(carGroup, ringGame.group);    // 링 묶음도 케이블카와 같이 넣고, 나갈 때 같이 뺍니다
        scene.add(carGroup, ringGame.group);
        hasCableCars = true;
      }));
    }
    if (config.tagGame) {
      jobs.push(tagGame.load().then(tagGroup => {
        if (token !== openToken) return;
        extras.push(tagGroup);
        scene.add(tagGroup);
        hasTag = true;
      }));
    }
    if (config.soccerGame) {
      jobs.push(soccerGame.load().then(soccerGroup => {
        if (token !== openToken) return;
        extras.push(soccerGroup);
        scene.add(soccerGroup);
        hasSoccer = true;
      }));
    }
    if (config.polaroid) {
      jobs.push(loadPolaroid().then(object => {
        if (token !== openToken) return;
        object.position.set(...config.polaroid.position);
        object.scale.setScalar(config.polaroid.size);
        object.userData.baseY = object.position.y;   // 기준 높이. 여기서 위아래로 살짝 떠다닙니다
        polaroid = object;
        extras.push(object);
        scene.add(object);
      }).catch(error => console.warn('폴라로이드 카메라를 불러오지 못했습니다', error)));   // 없어도 장면은 열립니다
    }
    await Promise.all(jobs);
    if (token !== openToken) return null;
    return (performance.now() - startedAt) / 1000;
  }

  // 장면 닫기: 화면에서 빼고 메모리도 돌려줍니다
  function close() {
    openToken++;
    if (splat) { scene.remove(splat); splat.dispose?.(); splat = null; }
    for (const object of extras) scene.remove(object);
    extras = [];
    polaroid = null;
    canvas.style.cursor = '';
    if (hasCableCars) { ringGame.stop(); cableCars.stopSimulation(); hasCableCars = false; }   // 장면을 나가면 게임을 끄고 차를 세웁니다
    if (hasTag) { tagGame.stop(); hasTag = false; }
    if (hasSoccer) { soccerGame.stop(); hasSoccer = false; }
    controls.enabled = false;
    openId = null;
  }

  function resize(width, height) {
    camera.aspect = width / height;
    camera.updateProjectionMatrix();
  }

  function render(dt = 0, realElapsed = dt) {
    walk(dt);
    if (hasCableCars) {
      cableCars.update(dt, realElapsed);            // 1) 차를 먼저 움직이고
      ringGame.update(realElapsed);                 // 2) 그 자리에서 링을 먹었는지 봅니다
    }
    if (polaroid) {                                  // 천천히 돌면서 위아래로 떠다녀서, 누를 수 있는 물건임을 알립니다
      polaroidTime += realElapsed;
      polaroid.userData.spinner.rotation.y = polaroidTime * 0.7;
      polaroid.position.y = polaroid.userData.baseY + Math.sin(polaroidTime * 1.6) * 0.06 * polaroid.scale.y;
    }
    if (hasTag) tagGame.update(realElapsed);        // 술래잡기: 캐릭터를 움직이고 잡았는지 봅니다
    if (hasSoccer) soccerGame.update(realElapsed);  // 축구: 캐릭터와 공을 움직이고 골인지 봅니다
    if (hasCableCars && ringGame.split) { renderSplit(placeRingView); return; }   // 게임 중에는 화면을 반으로 나눠 그립니다
    if (hasTag && tagGame.split) { renderSplit(tagGame.placeCamera, tagGame.placeMarkers); return; }
    if (hasSoccer && soccerGame.split) { renderSplit(soccerGame.placeCamera, soccerGame.placeMarkers, soccerGame.placeSortCamera); return; }
    if (splitOn) endSplit();
    controls.update();
    renderer.render(scene, camera);
  }

  // ───────── 게임 중 반반 화면 ─────────
  // 카메라 두 대가 각자 한 명(케이블카 한 대, 캐릭터 한 명)을 뒤에서 따라갑니다.
  // 아래 숫자는 링 게임의 카메라입니다. 숫자를 바꾸면 보는 각도가 바뀝니다. (술래잡기의 카메라 숫자는 tag.js에 있습니다)
  const FOLLOW_BACK = 1.5;      // 차 뒤로 얼마나 떨어질지
  const FOLLOW_UP = 0.8;        // 차 위로 얼마나 올라갈지
  const FOLLOW_AHEAD = 1.5;     // 차 앞 어디를 바라볼지 (멀수록 먼 곳을 봅니다)
  const followCameras = [new THREE.PerspectiveCamera(60, 1, 0.05, 5000), new THREE.PerspectiveCamera(60, 1, 0.05, 5000)];
  const followTarget = new THREE.Vector3();
  const canvasSize = new THREE.Vector2();
  const slope = Math.tan(THREE.MathUtils.degToRad(Math.abs(ROUTE.pitchDeg)));   // 언덕 기울기 (1 갈 때 내려가는 높이)
  let splitOn = false;
  let radialBefore = true;

  // 링 게임: index번째 화면의 카메라를 그 차선의 케이블카 뒤에 놓습니다
  function placeRingView(index, view) {
    const car = [...cableCars.cars].sort((a, b) => a.x - b.x)[index];   // 왼쪽 차선의 차가 왼쪽 화면
    routePosition(car.p, car.x, view.position);     // 차의 자리에서
    followTarget.copy(view.position);
    view.position.y += FOLLOW_UP + FOLLOW_BACK * slope;   // 위로, 그리고 언덕 위쪽(뒤)으로 물러납니다
    view.position.z += FOLLOW_BACK;
    followTarget.y -= FOLLOW_AHEAD * slope;         // 차보다 앞(언덕 아래)을 바라봅니다
    followTarget.z -= FOLLOW_AHEAD;
    view.lookAt(followTarget);
  }

  // ───────── 서로 반대쪽을 보는 두 화면 (축구) ─────────
  // 스플랫은 "먼 것부터" 그려야 하는데, Spark는 그 순서표를 한 벌만 가집니다.
  // 축구에서는 두 카메라가 정반대를 보기 때문에, 한쪽에서 "먼 것부터"인 순서가 다른 쪽에서는 "가까운 것부터"가 됩니다.
  // 그래서 움직이지 않는 기준 카메라로 순서를 한 번만 정하고, 그 순서표를 거꾸로 뒤집은 사본을 하나 더 만들어
  // 반대쪽을 보는 화면을 그릴 때만 바꿔 끼웁니다.
  const sortCamera = new THREE.PerspectiveCamera(60, 1, 0.05, 5000);
  let opposed = false;          // 지금 "반대쪽을 보는 두 화면" 방식인가
  let autoUpdateBefore = true;
  let sortBusy = false;
  let latestOrder = null;       // Spark가 가장 최근에 정한 순서표 { ordering, activeSplats }
  let reversedOrder = null;     // 그것을 뒤집어 만든 텍스처
  let reversedFrom = null;      // 어느 순서표로 만들었는지 (새 순서표가 오면 다시 만듭니다)
  function watchSorter() {      // Spark의 정렬 일꾼(worker)이 돌려주는 순서표를 옆에서 받아 둡니다
    const worker = spark.sortWorker;
    if (!worker || worker.__watched) return;
    worker.__watched = true;
    const call = worker.call.bind(worker);
    worker.call = async (name, args) => {
      const result = await call(name, args);
      if (name === 'sortSplats32' && result?.ordering) latestOrder = { ordering: result.ordering, activeSplats: result.activeSplats };
      return result;
    };
  }
  function refreshReversedOrder() {
    if (!latestOrder || latestOrder === reversedFrom) return;
    reversedFrom = latestOrder;
    const { ordering, activeSplats } = latestOrder;
    const flipped = new Uint32Array(ordering.length);
    for (let i = 0; i < activeSplats; i++) flipped[i] = ordering[activeSplats - 1 - i];   // 맨 뒤의 것이 맨 앞으로
    reversedOrder?.dispose();
    reversedOrder = new THREE.DataTexture(flipped, 4096, ordering.length / 16384, THREE.RGBAIntegerFormat, THREE.UnsignedIntType);
    reversedOrder.internalFormat = 'RGBA32UI';
    reversedOrder.needsUpdate = true;
  }
  function driveOpposedSort(placeSort) {
    watchSorter();
    placeSort(sortCamera);
    sortCamera.updateMatrixWorld(true);
    if (!sortBusy) {            // Spark에게 "이 기준 카메라로 순서를 정해 줘"라고 직접 부탁합니다 (바뀐 것이 없으면 아무 일도 안 합니다)
      sortBusy = true;
      spark.updateInternal({ scene, camera: sortCamera, autoUpdate: true })
        .catch(error => console.warn('스플랫 순서를 정하지 못했습니다:', error))
        .finally(() => { sortBusy = false; });
    }
    refreshReversedOrder();
  }

  // placeView(index, 카메라): 게임마다 다른 "카메라를 어디에 둘지"를 정하는 함수
  // afterViews(카메라들, 화면 반의 너비, 높이): 다 그린 뒤 한 번 부릅니다 (술래잡기의 상대 위치 표시)
  // placeSort(카메라): 두 화면이 서로 반대쪽을 볼 때만 줍니다 (축구). 순서를 정할 기준 카메라를 놓는 함수
  function renderSplit(placeView, afterViews, placeSort) {
    if (!splitOn) {
      splitOn = true;
      opposed = Boolean(placeSort);
      if (opposed) {
        autoUpdateBefore = spark.autoUpdate; spark.autoUpdate = false; latestOrder = null;
        spark.sortedDir.set(0, 0, 0);               // "방향이 바뀌었다"고 알려서 순서를 반드시 새로 정하게 합니다
      }
      controls.enabled = false;                     // 게임 중에는 마우스로 시점을 돌리지 않습니다
      // 스플랫은 뒤에서 앞으로 순서대로 그려야 합니다. Spark는 이 순서를 카메라 하나 기준으로만 정합니다.
      // 두 카메라가 같은 방향을 보게 하고 "보는 방향의 깊이"로 순서를 정하면, 한 번 정한 순서를 둘이 같이 쓸 수 있습니다.
      radialBefore = spark.sortRadial;
      spark.sortRadial = false;
      if (polaroid) polaroid.visible = false;       // 게임 중에는 폴라로이드를 숨깁니다
    }
    renderer.getSize(canvasSize);
    const half = canvasSize.x / 2;
    if (opposed) driveOpposedSort(placeSort);
    renderer.setScissorTest(true);                  // 정해 준 네모 안에만 그리게 합니다
    followCameras.forEach((view, index) => {
      placeView(index, view);
      view.aspect = half / canvasSize.y;
      view.updateProjectionMatrix();
      renderer.setViewport(index * half, 0, half, canvasSize.y);
      renderer.setScissor(index * half, 0, half, canvasSize.y);
      const flip = opposed && index === 1 && reversedOrder && reversedFrom === latestOrder;   // 오른쪽 화면은 뒤집은 순서표로
      const normalOrder = spark.orderingTexture;
      if (flip) spark.orderingTexture = reversedOrder;
      renderer.render(scene, view);
      if (flip) spark.orderingTexture = normalOrder;
    });
    renderer.setScissorTest(false);
    afterViews?.(followCameras, half, canvasSize.y);
  }

  function endSplit() {
    splitOn = false;
    spark.sortRadial = radialBefore;
    if (opposed) {
      opposed = false;
      spark.autoUpdate = autoUpdateBefore;
      reversedOrder?.dispose();
      reversedOrder = null; reversedFrom = null; latestOrder = null;
    }
    if (polaroid) polaroid.visible = true;
    renderer.getSize(canvasSize);
    renderer.setViewport(0, 0, canvasSize.x, canvasSize.y);
    controls.enabled = openId !== null;
  }

  return {
    has, open, close, resize, render,
    setSpeedScale(value) { speedScale = value; },
    get openId() { return openId; },
    get polaroid() { return polaroid; },                  // 자리를 맞출 때 콘솔에서 옮겨 보려고 열어 둡니다
    scene, camera, controls,                              // 시점을 맞출 때 콘솔에서 들여다보려고 열어 둡니다
  };
}
