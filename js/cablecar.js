// 샌프란 케이블카: 경로 계산과 모델 불러오기
// 이동 규칙은 기존 샌프란 페이지와 똑같습니다. (다음 단계에서 2대 + MQTT 조종을 여기에 추가합니다)
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

// 기존 페이지의 값 그대로
export const ROUTE = {
  lower: new THREE.Vector3(-3.2, 0.65, 5.3),   // 출발점(위쪽 정류장). 변수 이름은 기존 코드의 '아래지점'을 따랐습니다
  upperZ: -2,                                   // 반대쪽 끝의 z
  yawDeg: 90,                                   // 차 방향: Y축으로 90°
  pitchDeg: -7,                                 // 차 기울기: 차의 Z축으로 -7°
  carSize: 0.4,                                 // 케이블카 크기 (가장 긴 변 기준, m)
};

// p = 0(출발점) ~ 1(끝). 내려갈 때 월드 -Z로 가면서 Y가 줄고, X는 고정입니다.
export function routePosition(p, target = new THREE.Vector3()) {
  const distance = Math.abs(ROUTE.lower.z - ROUTE.upperZ) * p;
  const drop = distance * Math.tan(THREE.MathUtils.degToRad(Math.abs(ROUTE.pitchDeg)));
  return target.set(ROUTE.lower.x, ROUTE.lower.y - drop, ROUTE.lower.z - distance);
}

// 케이블카를 경로 위 p 위치에 놓습니다
export function placeCar(car, p) {
  routePosition(p, car.position);
  car.rotation.set(
    0,
    THREE.MathUtils.degToRad(ROUTE.yawDeg),
    THREE.MathUtils.degToRad(ROUTE.pitchDeg),
    'YZX'                                       // 회전 순서: Y 먼저, 그다음 Z
  );
}

// GLB를 불러와 크기를 맞추고 바닥에 붙입니다
export async function loadCableCar(url) {
  const gltf = await new GLTFLoader().loadAsync(url);
  const model = gltf.scene;

  // Meshy 모델은 크기가 제각각이라, 가장 긴 변을 1로 맞춥니다
  const box = new THREE.Box3().setFromObject(model);
  const size = box.getSize(new THREE.Vector3());
  model.scale.setScalar(1 / Math.max(size.x, size.y, size.z));

  // 모델의 가장 낮은 점이 y = 0에 오도록 올립니다 (바닥에 붙이기)
  box.setFromObject(model);
  model.position.y -= box.min.y;

  const car = new THREE.Group();
  car.add(model);
  car.scale.setScalar(ROUTE.carSize);
  placeCar(car, 0);
  return car;
}
