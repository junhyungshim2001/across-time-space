// MQTT 연결 화면: 브로커에 붙어서 폰과 ESP32(MPU6050)의 신호를 각각의 케이블카로 보내고,
// 실물 지구본(ESP32의 리드 스위치)이 보낸 도착 신호를 지구본 화면에 알려 줍니다.
// 주소·사용자 이름·비밀번호·ID는 화면에서 직접 입력합니다. 코드나 저장소에는 넣지 않습니다.
// MQTT.js(전역 mqtt)는 index.html의 <script> 태그가 먼저 읽어 둡니다.

import { control } from './control.js?v=20261215b';   // 조종 방식: 센서 / 시뮬레이션 (모든 파일이 똑같은 주소를 써야 같은 것을 봅니다)
const $ = id => document.getElementById(id);

// Connection Address만 붙여넣어도 보안 WebSocket 주소(wss://…:8084/mqtt)로 바꿉니다 (기존 페이지와 같은 규칙)
function brokerURL(value) {
  const raw = value.trim();
  if (!raw) throw new Error('EMQX Connection Address를 입력하세요.');
  const url = new URL(raw.includes('://') ? raw : 'wss://' + raw);
  if (url.protocol !== 'wss:' || url.username || url.password || url.search || url.hash)
    throw new Error('wss 주소 또는 EMQX 호스트 이름을 입력하세요.');
  if (!url.port) url.port = '8084';
  if (url.pathname === '/') url.pathname = '/mqtt';
  return url.href;
}

const topicOf = id => `khu/pcomp/${id}/sensor`;      // 폰·ESP32와 약속한 주소 형식
const placeTopicOf = id => `khu/pcomp/${id}/place`;  // 실물 지구본의 도착 신호 주소 (ESP32의 globe_auto.py와 같음)
// 장비가 없는 사람도 바로 눌러 볼 수 있는 버튼의 글자 (짝 피드백 반영: 무엇을 하는 버튼인지 이름에 적음)
const SIM_START = '장비 없이 케이블카 움직여 보기';
const SIM_STOP = '케이블카 멈추기';
const ledTopicOf = id => `khu/pcomp/${id}/led`;      // 웹이 실물 지구본의 전구(LED) 색을 보내는 주소

function readForm() {
  const url = brokerURL($('mqttUrl').value);
  const username = $('mqttUser').value.trim(), password = $('mqttPass').value;
  if (!username || !password) throw new Error('MQTT 사용자 이름과 비밀번호를 입력하세요.');
  const ids = { phone: $('phoneId').value.trim(), mpu: $('mpuId').value.trim() };
  const globeId = $('globeId').value.trim();
  for (const id of [...Object.values(ids), globeId]) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw new Error('ID는 영문·숫자·밑줄·하이픈만 사용합니다.');
  }
  if (ids.phone === ids.mpu) throw new Error('폰과 MPU의 ID는 서로 달라야 합니다.');
  // 주소(토픽) → 어느 차인지
  const routes = { [topicOf(ids.phone)]: 'phone', [topicOf(ids.mpu)]: 'mpu' };
  return { url, username, password, routes, placeTopic: placeTopicOf(globeId), ledTopic: ledTopicOf(globeId) };
}

// onPlace(장소 id): 지구본에서 도착 신호가 오면 부르는 함수. 장소 이름을 돌려줍니다 (모르는 id면 null).
// onSensor(key, data): 폰·MPU6050의 센서 값을 다른 게임(술래잡기)에도 넘겨 줄 때 부르는 함수.
export function setupCableCarPanel(cableCars, onPlace = () => null, onSensor = () => {}) {
  let client = null;
  let placeCount = 0;                                 // 지구본에서 받은 도착 신호 수
  let ledTopic = null;                                // 전구 색을 보낼 주소 (연결하면 정해짐)
  const received = { phone: 0, mpu: 0 };              // 차마다 받은 메시지 수
  const latency = { phone: null, mpu: null };         // 차마다 마지막 지연 시간(ms)

  // 평평 다시 잡기(영점): 센서를 평평하게 든 지금 값을 0으로 삼습니다. 보드는 그대로 두고, 웹에서 그만큼 뺍니다.
  const ZERO_SAMPLES = 5;                             // 최근 0.5초(5개)의 평균을 씁니다
  const recent = { phone: [], mpu: [] };              // 기기마다 최근에 받은 원래 값
  const zero = { phone: null, mpu: null };            // 기기마다 뺄 값 { side: 좌우, beta: 앞뒤 }
  const rezeroNext = { phone: false, mpu: false };    // 다음 메시지에 "기준이 바뀌었다"고 알릴지

  function applyZero(key, data) {
    if (data.active === false) return;                // "멈춤" 신호는 그대로 둡니다
    const name = Number.isFinite(data.tilt) ? 'tilt' : 'gamma';   // 좌우 기울기가 든 칸
    if (!Number.isFinite(data[name])) return;
    const list = recent[key];
    list.push({ side: data[name], beta: data.beta, at: performance.now() });
    if (list.length > ZERO_SAMPLES) list.shift();
    const z = zero[key];
    if (z) {
      data[name] -= z.side;
      if (Number.isFinite(data.beta)) data.beta -= z.beta;
    }
    if (rezeroNext[key]) { data.rezero = true; rezeroNext[key] = false; }   // 게임이 앞뒤 기준을 0으로 다시 잡게 합니다
  }

  function zeroSensor(key) {
    const now = performance.now();
    const list = recent[key].filter(sample => now - sample.at < 1000);
    if (list.length < 3) return null;                 // 최근 1초에 받은 값이 없으면 잡을 수 없습니다
    const mean = pick => list.reduce((sum, sample) => sum + pick(sample), 0) / list.length;
    const hasBeta = list.every(sample => Number.isFinite(sample.beta));
    zero[key] = { side: mean(sample => sample.side), beta: hasBeta ? mean(sample => sample.beta) : 0 };
    rezeroNext[key] = true;
    return zero[key];
  }

  // 센서 메시지 하나를 받아 케이블카와 게임에 넘깁니다
  function takeSensor(key, data) {
    received[key]++;
    control.sensorSeen();                              // 센서가 연결돼 있다는 표시 (게임의 조종 방식 기본값에 씁니다)
    if (Number.isFinite(data.t)) latency[key] = Date.now() - data.t;
    applyZero(key, data);
    cableCars.handleSensor(key, data);
    onSensor(key, data);                               // 같은 값을 술래잡기에도 보냅니다
  }
  window.__sensor = { take: takeSensor, zero: zeroSensor, offsets: zero };   // 콘솔에서 시험할 때 씁니다

  for (const button of document.querySelectorAll('.zeroBtn')) {
    const label = button.textContent;
    button.addEventListener('click', () => {
      const z = zeroSensor('mpu');
      button.textContent = z ? `맞춤 ✔ 좌우 ${z.side.toFixed(1)}° · 앞뒤 ${z.beta.toFixed(1)}°` : 'MPU 신호 없음';
      button.blur();
      setTimeout(() => { button.textContent = label; }, 2500);
    });
  }

  function showState(text, kind = '') {
    $('connState').textContent = text;
    $('connState').dataset.kind = kind;
  }

  function stopSimulation() {
    cableCars.stopSimulation();
    $('simBtn').textContent = SIM_START;
  }

  function disconnect() {
    cableCars.stopSensors();
    if (client) { client.removeAllListeners(); client.end(true); client = null; }
    $('disconnBtn').hidden = true;
  }

  $('connBtn').addEventListener('click', () => {
    let config;
    try {
      config = readForm();
      if (typeof mqtt === 'undefined') throw new Error('MQTT 라이브러리를 읽지 못했습니다. 인터넷 연결 후 새로고침하세요.');
    } catch (error) { showState(error.message, 'error'); return; }

    stopSimulation();                                  // 시뮬레이션과 실제 조종은 섞지 않습니다
    disconnect();
    showState('클라우드 연결 중…');
    const carTopics = Object.keys(config.routes);
    const topics = [...carTopics, config.placeTopic];  // 케이블카 2대 + 지구본 도착 신호
    const c = client = mqtt.connect(config.url, {
      username: config.username, password: config.password,
      clientId: 'cablecar-' + crypto.randomUUID(),     // 접속 이름은 매번 새로 만들어 겹치지 않게 합니다
      reconnectPeriod: 2000, connectTimeout: 10000, clean: true,
    });
    ledTopic = config.ledTopic;
    $('topicInfo').textContent = topics.join('\n') + '\n보내는 주소: ' + ledTopic;
    $('disconnBtn').hidden = false;

    c.on('connect', () => {
      c.subscribe(topics, { qos: 0 }, (error, granted) => {
        if (client !== c) return;
        // qos가 128 이상이면 브로커가 그 주소의 구독을 거부했다는 뜻입니다
        const denied = new Set((granted || []).filter(g => g.qos >= 128).map(g => g.topic));
        if (error || granted?.length !== topics.length || carTopics.some(t => denied.has(t))) {
          cableCars.stopSensors(); showState('구독 거부: EMQX 토픽 권한을 확인하세요.', 'error'); return;
        }
        if (denied.has(config.placeTopic)) { showState('연결됨 · 지구본 주소만 구독 거부', 'error'); return; }
        showState('연결됨 ✔ (클라우드)', 'on');
      });
    });
    c.on('reconnect', () => { cableCars.stopSensors(); showState('클라우드 재연결 중…'); });
    c.on('close', () => { cableCars.stopSensors(); showState('연결 끊김 · 정지'); });
    c.on('error', error => { cableCars.stopSensors(); showState('연결 오류: ' + error.message, 'error'); });
    c.on('message', (topic, payload, packet) => {
      const key = config.routes[topic];                // 이 주소는 어느 차의 것인가
      const isPlace = topic === config.placeTopic;     // 아니면 지구본의 도착 신호인가
      if ((!key && !isPlace) || packet.retain) return; // 모르는 주소와 "보관된 옛 메시지"는 버립니다
      let data;
      try { data = JSON.parse(payload.toString()); } catch { return; }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      if (isPlace) {
        // 예: {"place": "sf"}. 창이 가려져 있으면 케이블카 신호처럼 버립니다
        if (typeof data.place !== 'string' || document.hidden) return;
        const name = onPlace(data.place);
        if (name === null) return;                     // 약속에 없는 장소 이름
        placeCount++;
        $('globeState').textContent = `${name} 도착 · ${placeCount}개`;
        return;
      }
      takeSensor(key, data);
    });
  });

  $('disconnBtn').addEventListener('click', () => { disconnect(); showState('연결 끊김 · 정지'); });
  $('resetBtn').addEventListener('click', () => { cableCars.reset(); $('simBtn').textContent = SIM_START; });
  $('simBtn').addEventListener('click', () => {
    if (cableCars.simulating) { stopSimulation(); return; }
    cableCars.startSimulation();
    $('simBtn').textContent = SIM_STOP;
  });
  // 창이 가려지면 조종 신호를 버리고 멈춥니다
  document.addEventListener('visibilitychange', () => { if (document.hidden) cableCars.stopSensors(); });

  // 접기/펴기
  $('panelToggle').addEventListener('click', () => {
    const body = $('panelBody');
    body.hidden = !body.hidden;
    $('panelToggle').textContent = body.hidden ? '기기 연결 ▸' : '기기 연결 ▾';
  });
  // 좁은 화면(폰)에서는 지구본을 가리지 않게 접어 둔 채로 시작합니다
  if (window.innerWidth <= 720) $('panelToggle').click();

  // 폰에서 열 조종기 주소를 알려 줍니다
  $('phoneLink').textContent = new URL('./phone-control.html', location.href).href;

  // 상태 글자는 1초에 5번만 고칩니다 (매 프레임 고칠 필요가 없습니다)
  setInterval(() => {
    if ($('sfPanel').hidden || $('carOnly').hidden) return;
    for (const key of ['phone', 'mpu']) {
      const { motion, percent } = cableCars.status(key);
      const delay = latency[key] === null ? '' : ` · ${latency[key]}ms`;
      $(key + 'State').textContent = `${motion} · ${percent}% · ${received[key]}개${delay}`;
    }
  }, 200);

  // 전구 색을 실물 지구본으로 보냅니다. colors 예: { sasaek: 'blue', sf: 'yellow', virginia: 'red' }
  // 듣기(구독)와 반대 방향인 보내기(발행)입니다. 연결되어 있지 않으면 보내지 않고 false를 돌려줍니다.
  function sendLed(colors) {
    if (!client || !client.connected || !ledTopic) return false;
    client.publish(ledTopic, JSON.stringify(colors), { qos: 0 });
    return true;
  }

  return { disconnect, stopSimulation, sendLed };
}
