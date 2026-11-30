// MQTT 연결 화면: 브로커에 붙어서 폰과 ESP32(MPU6050)의 신호를 각각의 케이블카로 보냅니다.
// 주소·사용자 이름·비밀번호·ID는 화면에서 직접 입력합니다. 코드나 저장소에는 넣지 않습니다.
// MQTT.js(전역 mqtt)는 index.html의 <script> 태그가 먼저 읽어 둡니다.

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

function readForm() {
  const url = brokerURL($('mqttUrl').value);
  const username = $('mqttUser').value.trim(), password = $('mqttPass').value;
  if (!username || !password) throw new Error('MQTT 사용자 이름과 비밀번호를 입력하세요.');
  const ids = { phone: $('phoneId').value.trim(), mpu: $('mpuId').value.trim() };
  for (const id of Object.values(ids)) {
    if (!/^[A-Za-z0-9_-]{1,32}$/.test(id)) throw new Error('ID는 영문·숫자·밑줄·하이픈만 사용합니다.');
  }
  if (ids.phone === ids.mpu) throw new Error('폰과 MPU의 ID는 서로 달라야 합니다.');
  // 주소(토픽) → 어느 차인지
  const routes = { [topicOf(ids.phone)]: 'phone', [topicOf(ids.mpu)]: 'mpu' };
  return { url, username, password, routes };
}

export function setupCableCarPanel(cableCars) {
  let client = null;
  const received = { phone: 0, mpu: 0 };              // 차마다 받은 메시지 수
  const latency = { phone: null, mpu: null };         // 차마다 마지막 지연 시간(ms)

  function showState(text, kind = '') {
    $('connState').textContent = text;
    $('connState').dataset.kind = kind;
  }

  function stopSimulation() {
    cableCars.stopSimulation();
    $('simBtn').textContent = '기기 없이 테스트 (시뮬레이션)';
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
    const topics = Object.keys(config.routes);
    const c = client = mqtt.connect(config.url, {
      username: config.username, password: config.password,
      clientId: 'cablecar-' + crypto.randomUUID(),     // 접속 이름은 매번 새로 만들어 겹치지 않게 합니다
      reconnectPeriod: 2000, connectTimeout: 10000, clean: true,
    });
    $('topicInfo').textContent = topics.join('\n');
    $('disconnBtn').hidden = false;

    c.on('connect', () => {
      c.subscribe(topics, { qos: 0 }, (error, granted) => {
        if (client !== c) return;
        if (error || granted?.length !== topics.length || granted.some(g => g.qos >= 128)) {
          cableCars.stopSensors(); showState('구독 거부: EMQX 토픽 권한을 확인하세요.', 'error'); return;
        }
        showState('연결됨 ✔ (클라우드)', 'on');
      });
    });
    c.on('reconnect', () => { cableCars.stopSensors(); showState('클라우드 재연결 중…'); });
    c.on('close', () => { cableCars.stopSensors(); showState('연결 끊김 · 정지'); });
    c.on('error', error => { cableCars.stopSensors(); showState('연결 오류: ' + error.message, 'error'); });
    c.on('message', (topic, payload, packet) => {
      const key = config.routes[topic];                // 이 주소는 어느 차의 것인가
      if (!key || packet.retain) return;               // 모르는 주소와 "보관된 옛 메시지"는 버립니다
      let data;
      try { data = JSON.parse(payload.toString()); } catch { return; }
      if (!data || typeof data !== 'object' || Array.isArray(data)) return;
      received[key]++;
      if (Number.isFinite(data.t)) latency[key] = Date.now() - data.t;
      cableCars.handleSensor(key, data);
    });
  });

  $('disconnBtn').addEventListener('click', () => { disconnect(); showState('연결 끊김 · 정지'); });
  $('resetBtn').addEventListener('click', () => { cableCars.reset(); $('simBtn').textContent = '기기 없이 테스트 (시뮬레이션)'; });
  $('simBtn').addEventListener('click', () => {
    if (cableCars.simulating) { stopSimulation(); return; }
    cableCars.startSimulation();
    $('simBtn').textContent = '시뮬레이션 끄기';
  });
  // 창이 가려지면 조종 신호를 버리고 멈춥니다
  document.addEventListener('visibilitychange', () => { if (document.hidden) cableCars.stopSensors(); });

  // 접기/펴기
  $('panelToggle').addEventListener('click', () => {
    const body = $('panelBody');
    body.hidden = !body.hidden;
    $('panelToggle').textContent = body.hidden ? '조종 연결 ▸' : '조종 연결 ▾';
  });

  // 폰에서 열 조종기 주소를 알려 줍니다
  $('phoneLink').textContent = new URL('./phone-control.html', location.href).href;

  // 상태 글자는 1초에 5번만 고칩니다 (매 프레임 고칠 필요가 없습니다)
  setInterval(() => {
    if ($('sfPanel').hidden) return;
    for (const key of ['phone', 'mpu']) {
      const { motion, percent } = cableCars.status(key);
      const delay = latency[key] === null ? '' : ` · ${latency[key]}ms`;
      $(key + 'State').textContent = `${motion} · ${percent}% · ${received[key]}개${delay}`;
    }
  }, 200);

  return { disconnect, stopSimulation };
}
