// 추억 화면: 사진 + 글귀 + 노래
// 1) 장소로 가는 동안(장면을 내려받는 동안) 화면 가득 보여 주고,
// 2) 장면 안에서 폴라로이드 카메라를 누르면 같은 내용을 작은 창으로 다시 보여 줍니다.
// 글귀와 사진 목록은 assets/memories/memories.json에 있습니다. 글을 고치려면 그 파일만 고치면 됩니다.
const $ = id => document.getElementById(id);

// 페이지가 열릴 때 글귀 파일을 한 번 읽어 둡니다. 못 읽으면 추억 화면 없이 예전처럼 동작합니다.
const DATA = await fetch('./assets/memories/memories.json?v=20261214c')
  .then(response => (response.ok ? response.json() : {}))
  .catch(() => ({}));

const MUSIC_VOLUME = 0.5;        // 노래 크기 (0~1)

export function setupMemory({ onBack }) {
  const box = $('memory');
  let openFor = null;            // 지금 추억 화면에 떠 있는 장소 id (닫혀 있으면 null)
  let mode = null;               // 'loading'(가는 중) · 'only'(장면이 없는 장소) · 'popup'(폴라로이드)
  let index = 0;                 // 지금 보고 있는 사진 번호 (0부터)
  let ready = false;             // 장면 준비가 끝났는가

  // ── 노래 ──
  const audio = new Audio();
  audio.loop = true;
  audio.volume = MUSIC_VOLUME;
  let musicFor = null;           // 지금 노래가 걸려 있는 장소 id
  const chip = $('songChip');

  function showChip() {
    if (!musicFor) { chip.hidden = true; return; }
    chip.hidden = false;
    chip.textContent = audio.paused ? `♪ 노래 켜기 · ${DATA[musicFor].song}` : `♪ ${DATA[musicFor].song} · 끄기`;
  }
  function playMusic(id) {
    if (musicFor === id) return;                 // 같은 장소면 이어서 재생합니다
    musicFor = id;
    audio.src = DATA[id].audio;
    // 브라우저는 사용자가 페이지를 한 번도 누르지 않았으면 소리를 막습니다.
    // 막히면 "노래 켜기" 버튼만 보여 주고, 누르면 재생합니다.
    audio.play().catch(() => {}).finally(showChip);
    showChip();
  }
  function stopMusic() {
    audio.pause();
    audio.removeAttribute('src');
    musicFor = null;
    showChip();
  }
  chip.addEventListener('click', () => {
    if (audio.paused) audio.play().catch(() => {}).finally(showChip);
    else { audio.pause(); showChip(); }
  });
  audio.addEventListener('error', () => { if (musicFor) { musicFor = null; showChip(); } });   // 노래 파일이 없으면 조용히 넘어갑니다

  // ── 사진 넘기기 ──
  function showPhoto() {
    const photos = DATA[openFor].photos;
    const photo = photos[index];
    $('memImg').src = photo.src;
    $('memImg').alt = photo.text;
    $('memCap').textContent = photo.text;
    $('memCount').textContent = `${index + 1} / ${photos.length}`;
  }
  function step(direction) {
    if (!openFor) return;
    const count = DATA[openFor].photos.length;
    index = (index + direction + count) % count;   // 끝에서 넘기면 처음으로 돌아옵니다
    showPhoto();
  }
  $('memPrev').addEventListener('click', () => step(-1));
  $('memNext').addEventListener('click', () => step(+1));

  // ── 열기와 닫기 ──
  function open(id, newMode) {
    const place = DATA[id];
    openFor = id;
    mode = newMode;
    index = 0;
    ready = false;
    box.dataset.mode = newMode;
    $('memPeriod').textContent = place.period;
    $('memTitle').textContent = `${place.name} · ${place.theme}`;
    $('memSub').textContent = place.subtitle;
    $('memSong').textContent = '♪ ' + place.song;
    $('memIntro').textContent = place.intro;
    for (const photo of place.photos) new Image().src = photo.src;   // 넘길 때 바로 보이도록 미리 받아 둡니다
    showPhoto();
    $('memLoad').hidden = newMode !== 'loading';
    $('memFill').style.width = '0%';
    $('memLoadText').textContent = '';
    $('memNote').hidden = newMode !== 'only';
    $('memEnter').hidden = true;
    $('memBack').hidden = newMode === 'popup';
    $('memClose').hidden = newMode !== 'popup';
    box.hidden = false;
  }
  function close() {
    box.hidden = true;
    openFor = null;
    mode = null;
  }
  $('memEnter').addEventListener('click', close);            // 닫으면 뒤에 이미 열려 있는 장면이 보입니다
  $('memClose').addEventListener('click', close);
  $('memBack').addEventListener('click', () => onBack());
  box.addEventListener('click', event => { if (mode === 'popup' && event.target === box) close(); });   // 창 바깥을 누르면 닫힘

  window.addEventListener('keydown', event => {
    if (!openFor || event.target instanceof HTMLInputElement) return;
    if (event.key === 'ArrowLeft') step(-1);
    else if (event.key === 'ArrowRight') step(+1);
    else if (event.key === 'Enter' && mode === 'loading' && ready) close();
    else if (event.key === 'Escape' && mode === 'popup') close();
  });

  return {
    has: id => id in DATA,
    // 장소로 가는 동안: 진행 막대가 함께 보입니다
    showLoading(id) { open(id, 'loading'); playMusic(id); },
    setProgress(text, fraction) {
      if (mode !== 'loading') return;
      $('memFill').style.width = Math.round(fraction * 100) + '%';
      $('memLoadText').textContent = text;
    },
    // 장면 준비가 끝났습니다 → "장소로 들어가기" 버튼을 보여 줍니다
    setReady() {
      if (mode !== 'loading') return;
      ready = true;
      $('memLoad').hidden = true;
      $('memEnter').hidden = false;
    },
    setError(text) { if (mode === 'loading') $('memLoadText').textContent = text; },
    // 3D 장면이 아직 없는 장소: 추억 화면만 보여 줍니다
    showOnly(id) { open(id, 'only'); playMusic(id); },
    // 장면 안에서 폴라로이드 카메라를 눌렀을 때
    showPopup(id) { if (id in DATA) open(id, 'popup'); },
    close, stopMusic,
    get openFor() { return openFor; },
    get mode() { return mode; },
    get musicFor() { return musicFor; },
    get musicPaused() { return audio.paused; },
  };
}
