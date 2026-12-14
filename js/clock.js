// 세 곳의 "지금 시간"과 전구(LED) 색을 계산해서 지구본 화면 왼쪽에 보여 줍니다.
//
//  · 지금 시간  : 이 컴퓨터의 시계(new Date) + 브라우저 안에 들어 있는 시간대 표(Intl)
//  · 일출·일몰 : Open-Meteo API (열쇠 없이 쓰는 공개 날씨 서비스). 못 받으면 12월 중순 대략값을 씁니다
//  · 색 규칙(기획서) : 일출~정오 노랑, 정오~일몰 빨강, 일몰~다음 일출 파랑
//  · 시연용     : 색 버튼을 누르면 그 장소의 전구를 그 색으로 고정합니다 ("실시간 색으로"를 누르면 되돌아감)
//
// 정해진 색은 apply(colors) 함수로 넘깁니다. 예: { sasaek: 'blue', sf: 'yellow', virginia: 'red' }
// globe.js가 이 값을 지구본 위 점의 색으로 칠하고, MQTT로 실물 지구본(ESP32)에 보냅니다.

export const LED_HEX = { yellow: '#f2c200', red: '#e03131', blue: '#1c7ed6' };   // 화면에 칠할 색
const COLOR_NAME = { yellow: '노랑', red: '빨강', blue: '파랑' };
const NOON = 12 * 60;               // 정오를 "자정부터 몇 분"으로 나타낸 값 (720분)
const SEND_EVERY_MS = 5000;         // 색이 안 바뀌어도 이 간격으로 다시 보냅니다 (ESP32가 늦게 켜져도 따라오게)
const SUN_REFRESH_MS = 3 * 60 * 60 * 1000;   // 일출·일몰은 3시간마다 다시 받습니다

// 장소 id → 시간대 이름과 일출·일몰(자정부터 몇 분). 숫자는 API를 못 받을 때 쓰는 12월 중순 대략값입니다.
const CITY = {
  sasaek:   { timeZone: 'Asia/Seoul',          sunrise: 7 * 60 + 38, sunset: 17 * 60 + 15, fromApi: false },
  sf:       { timeZone: 'America/Los_Angeles', sunrise: 7 * 60 + 16, sunset: 16 * 60 + 52, fromApi: false },
  virginia: { timeZone: 'America/New_York',    sunrise: 7 * 60 + 10, sunset: 16 * 60 + 51, fromApi: false },
};

const pad = number => String(number).padStart(2, '0');
const clockText = minutes => `${pad(Math.floor(minutes / 60))}:${pad(minutes % 60)}`;

// 색 규칙. minutes, sunrise, sunset 모두 "그 도시의 자정부터 몇 분"입니다.
export function colorAt(minutes, sunrise, sunset) {
  if (minutes < sunrise || minutes >= sunset) return 'blue';   // 밤
  return minutes < NOON ? 'yellow' : 'red';                    // 오전은 노랑, 오후는 빨강
}

// 같은 순간(date)을 그 도시의 시간대로 읽습니다. 시차 계산과 서머타임은 브라우저가 해 줍니다.
function localTime(timeZone, date = new Date()) {
  const parts = new Intl.DateTimeFormat('ko-KR', {
    timeZone, month: 'numeric', day: 'numeric', weekday: 'short',
    hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(date);
  const get = type => parts.find(part => part.type === type).value;
  const hour = Number(get('hour')) % 24, minute = Number(get('minute')), second = Number(get('second'));
  return {
    minutes: hour * 60 + minute,
    text: `${pad(hour)}:${pad(minute)}:${pad(second)}`,
    day: `${get('month')}/${get('day')} (${get('weekday')})`,
  };
}

// 오늘의 일출·일몰을 Open-Meteo에서 받아 CITY에 적어 둡니다. 보내는 것은 그 장소의 위도·경도뿐입니다.
async function loadSun(place, city) {
  const url = 'https://api.open-meteo.com/v1/forecast'
    + `?latitude=${place.lat}&longitude=${place.lon}`
    + '&daily=sunrise,sunset&forecast_days=1'
    + '&timezone=' + encodeURIComponent(city.timeZone);
  const response = await fetch(url);
  if (!response.ok) throw new Error('Open-Meteo ' + response.status);
  const data = await response.json();
  // 답 예: "2026-12-14T07:38" → 앞의 날짜를 빼고 07:38만 분으로 바꿉니다
  const toMinutes = text => Number(text.slice(11, 13)) * 60 + Number(text.slice(14, 16));
  const sunrise = toMinutes(data.daily.sunrise[0]), sunset = toMinutes(data.daily.sunset[0]);
  if (!(sunrise >= 0 && sunset > sunrise && sunset < 24 * 60)) throw new Error('일출·일몰 값이 이상합니다');
  city.sunrise = sunrise;
  city.sunset = sunset;
  city.fromApi = true;
}

// places: globe.js의 PLACES (id, name, lat, lon).
// apply(colors): 색이 정해질 때마다 부르는 함수. 실물 지구본으로 보냈으면 true를 돌려줍니다.
export function setupClockPanel(places, apply) {
  const $ = id => document.getElementById(id);
  const manual = {};                 // 시연용으로 고정한 색. 예: { sf: 'red' }
  const rows = {};                   // 장소 id → 화면 요소들
  let lastKey = '', lastSent = 0, sentCount = 0;
  // 브라우저에 옛 index.html이 남아 있어 패널 자리가 없으면, 아무것도 하지 않고 지구본은 그대로 돌게 합니다
  if (!$('clockRows')) return { set() {}, colors() { return {}; }, city: CITY };

  // 장소마다 한 줄씩 만듭니다: 전구, 이름, 시간, 설명, 색 버튼 3개
  for (const place of places) {
    const row = document.createElement('div');
    row.className = 'city';
    row.innerHTML = `
      <i class="bulb"></i>
      <div class="who"><b></b><span class="time"></span><small></small></div>
      <div class="pick">${Object.keys(LED_HEX).map(color =>
        `<button type="button" data-color="${color}" style="--c:${LED_HEX[color]}" aria-label="${COLOR_NAME[color]}로 고정" title="${COLOR_NAME[color]}"></button>`).join('')}</div>`;
    row.querySelector('b').textContent = place.name;
    for (const button of row.querySelectorAll('.pick button')) {
      button.addEventListener('click', () => {
        const color = button.dataset.color;
        if (manual[place.id] === color) delete manual[place.id];   // 같은 색을 또 누르면 실시간으로 돌아갑니다
        else manual[place.id] = color;
        tick();
      });
    }
    $('clockRows').append(row);
    rows[place.id] = {
      bulb: row.querySelector('.bulb'), time: row.querySelector('.time'),
      note: row.querySelector('small'), buttons: [...row.querySelectorAll('.pick button')],
    };
  }

  $('clockAuto').addEventListener('click', () => {
    for (const id of Object.keys(manual)) delete manual[id];
    tick();
  });
  $('clockToggle').addEventListener('click', () => {
    const body = $('clockBody');
    body.hidden = !body.hidden;
    $('clockToggle').textContent = body.hidden ? '세 곳의 지금 ▸' : '세 곳의 지금 ▾';
  });
  if (window.innerWidth <= 720) $('clockToggle').click();   // 좁은 화면에서는 접어 둡니다

  // 1초마다: 시간을 다시 읽고, 색을 정하고, 화면을 고치고, 필요하면 전구로 보냅니다
  function tick() {
    const colors = {};
    for (const place of places) {
      const city = CITY[place.id], row = rows[place.id];
      const now = localTime(city.timeZone);
      const auto = colorAt(now.minutes, city.sunrise, city.sunset);
      const color = manual[place.id] || auto;
      colors[place.id] = color;

      row.bulb.style.setProperty('--c', LED_HEX[color]);
      row.time.textContent = `${now.day} ${now.text}`;
      const part = auto === 'blue' ? '밤' : auto === 'yellow' ? '오전' : '오후';
      row.note.textContent = manual[place.id]
        ? `시연용 고정: ${COLOR_NAME[color]} (실시간은 ${COLOR_NAME[auto]})`
        : `${part} → ${COLOR_NAME[color]} · 일출 ${clockText(city.sunrise)} · 일몰 ${clockText(city.sunset)}`;
      for (const button of row.buttons) button.classList.toggle('on', manual[place.id] === button.dataset.color);
    }
    $('clockAuto').hidden = Object.keys(manual).length === 0;

    // 색이 바뀌었거나 마지막으로 보낸 지 5초가 지났으면 넘깁니다
    const key = JSON.stringify(colors), nowMs = Date.now();
    if (key !== lastKey || nowMs - lastSent >= SEND_EVERY_MS) {
      lastKey = key;
      lastSent = nowMs;
      if (apply(colors)) sentCount++;
      $('clockSend').textContent = sentCount
        ? `실물 전구로 보냄 · ${sentCount}개`
        : '실물 전구: 기기 연결 전 (화면에만 표시)';
    }
  }

  async function refreshSun() {
    const results = await Promise.allSettled(places.map(place => loadSun(place, CITY[place.id])));
    const failed = results.filter(result => result.status === 'rejected').length;
    $('clockSource').textContent = failed === 0
      ? '일출·일몰: Open-Meteo에서 받은 오늘 값'
      : failed === places.length ? '일출·일몰: 12월 중순 대략값 (API를 못 받음)'
      : '일출·일몰: 일부만 Open-Meteo 값';
    tick();
  }

  tick();
  setInterval(tick, 1000);
  refreshSun();
  setInterval(refreshSun, SUN_REFRESH_MS);

  // 콘솔에서 시험할 수 있게: __globe.clock.set('sf', 'red'), __globe.clock.colors()
  return {
    set(id, color) { if (LED_HEX[color]) manual[id] = color; else delete manual[id]; tick(); },
    colors() { return JSON.parse(lastKey || '{}'); },
    city: CITY,
  };
}
