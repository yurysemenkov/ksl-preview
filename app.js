'use strict';

/*
 * Когда появятся записи: положить файлы в audio/ и указать путь в src.
 * С файлом буквы двигаются от реальной громкости, без него — от условной огибающей.
 *
 * wght/wdth/slnt — оси шрифта; fill — доля высоты блока, которую занимает фраза;
 * freq/axis/tear — рисунок, направление и сила разрыва; rest — сколько разрыва остаётся в покое.
 */
const VOICES = [
  { id: 'clean', name: 'Чисто', want: 'чистый вокал', about: 'Ровный тон, ни одной трещины. С него всё начинается.',
    wght: 480, wdth: 100, slnt: 0, fill: 0.72, freq: '0.01', axis: 'both', tear: 0, rest: 0, lift: 0.05, shake: 0, src: null },
  { id: 'falsetto', name: 'Фальцет', want: 'фальцет', about: 'Лёгкий верх: почти воздух, почти без веса.',
    wght: 130, wdth: 60, slnt: 0, fill: 0.92, freq: '0.01', axis: 'both', tear: 0, rest: 0, lift: 0.16, shake: 0, src: null },
  { id: 'drive', name: 'Драйв', want: 'драйв', about: 'Нота слышна, а поверх неё — хрип.',
    wght: 820, wdth: 105, slnt: -10, fill: 0.78, freq: '0.045', axis: 'both', tear: 26, rest: 0.55, lift: 0.05, shake: 2, src: null },
  { id: 'harsh', name: 'Харш', want: 'харш', about: 'Звук рвётся на полосы, мелодия уходит в шум.',
    wght: 900, wdth: 90, slnt: 0, fill: 0.86, freq: '0.002 0.075', axis: 'x', tear: 120, rest: 0.4, lift: 0.03, shake: 5, src: null },
  { id: 'scream', name: 'Скрим', want: 'скрим', about: 'Высокий, острый, на весь зал. И всё это — техника.',
    wght: 1000, wdth: 40, slnt: 0, fill: 1, freq: '0.07 0.003', axis: 'y', tear: 130, rest: 0.4, lift: 0.14, shake: 6, src: null },
  { id: 'growl', name: 'Гроул', want: 'гроул', about: 'Низкий рык. Его слышно животом.',
    wght: 1000, wdth: 151, slnt: 0, fill: 0.6, freq: '0.014', axis: 'both', tear: 70, rest: 0.5, lift: -0.12, shake: 3, src: null },
];

const TELEGRAM_URL = 'https://t.me/Elenril27';
const PROBE_SIZE = 200;
const CAP_HEIGHT = 0.711; // высота прописных Roboto Flex в em
const DEMO_MS = 2400;
const INTRO_DELAY_MS = 1100;
const NOISE_FRAME_MS = 70;
const PHRASE = 'Я БОЛЬШЕ НЕ МОЛЧУ';
const HERO_SIZE = 320; // примерный кегль фразы на первом экране
const LAST_STEP = 2;
const FIRST_LESSON = { wght: 260, wdth: 100, slnt: 0 };
const FFT_SIZE = 512;
const LEVEL_GAIN = 4;

// Матрицы оставляют шум по нужной оси и держат вторую на нейтральных 0.5.
const AXIS = {
  both: '1 0 0 0 0  0 1 0 0 0  0 0 0 0 0  0 0 0 0 1',
  x: '1 0 0 0 0  0 0 0 0 .5  0 0 0 0 0  0 0 0 0 1',
  y: '0 0 0 0 .5  0 1 0 0 0  0 0 0 0 0  0 0 0 0 1',
};

const $ = (id) => document.getElementById(id);
const ink = $('ink');
const lines = [...document.querySelectorAll('.line')];
const calm = matchMedia('(prefers-reduced-motion: reduce)');
let current = VOICES[0];
let frame = 0;
let touched = false;
let audio = null;
let audioContext = null;

for (const line of lines) {
  const glyphs = line.firstElementChild;
  const letters = [...glyphs.textContent].map((char) => {
    const letter = document.createElement('i');
    letter.textContent = char;
    return letter;
  });
  glyphs.replaceChildren(...letters);
}
const letters = [...ink.querySelectorAll('.glyphs i')];

for (const box of document.querySelectorAll('.step-ink')) {
  const glyphs = document.createElement('span');
  glyphs.className = 'glyphs';
  glyphs.textContent = PHRASE;
  box.append(glyphs);
}

const probe = document.createElement('span');
probe.className = 'glyphs';
probe.setAttribute('aria-hidden', 'true');
Object.assign(probe.style, { visibility: 'hidden', transition: 'none', fontSize: `${PROBE_SIZE}px` });
const probeBox = document.createElement('div'); // обрезает измеритель, чтобы он не расширял страницу
probeBox.className = 'probe';
probeBox.append(probe);
$('phrase').append(probeBox);

const axes = (v) => `"wght" ${v.wght}, "wdth" ${v.wdth}, "slnt" ${v.slnt}, "opsz" 144`;

/** Кегль, при котором строка занимает ровно width. */
function sizeFor(text, voice, width) {
  probe.style.fontVariationSettings = axes(voice);
  probe.replaceChildren(...[...text].map((char) => {
    const letter = document.createElement('i');
    letter.textContent = char;
    return letter;
  }));
  return (width / probe.offsetWidth) * PROBE_SIZE;
}

/** Растягивает обе строки на всю ширину, а высоту берёт из характера голоса. */
function fit() {
  const width = ink.clientWidth;
  const gap = parseFloat(getComputedStyle(ink).rowGap);
  const height = ((ink.clientHeight - gap) / lines.length) * current.fill;
  for (const line of lines) {
    const glyphs = line.firstElementChild;
    const size = sizeFor(glyphs.textContent, current, width);
    line.style.height = `${height}px`;
    glyphs.style.fontSize = `${size}px`;
    glyphs.style.fontVariationSettings = axes(current);
    glyphs.style.transform = `scaleY(${height / (size * CAP_HEIGHT)})`;
  }
}

/** Путь обучения: от робкой фразы (0) через половину пути к выбранному голосу (1). */
function fitSteps() {
  const mix = (from, to, t) => Math.round(from + (to - from) * t);
  for (const box of document.querySelectorAll('.step-ink')) {
    const step = Number(box.dataset.step);
    const t = step / LAST_STEP;
    const voice = {
      wght: mix(FIRST_LESSON.wght, current.wght, t),
      wdth: mix(FIRST_LESSON.wdth, current.wdth, t),
      slnt: mix(FIRST_LESSON.slnt, current.slnt, t),
    };
    const glyphs = box.firstElementChild;
    const size = sizeFor(PHRASE, voice, box.clientWidth);
    box.style.height = `${size * CAP_HEIGHT}px`;
    glyphs.style.fontSize = `${size}px`;
    glyphs.style.fontVariationSettings = axes(voice);
    if (step === 0) continue;
    // Разрыв убывает быстрее кегля: в мелкой строке он иначе съедает просветы букв.
    const [noise, axis, tear] = $(`step-${step}`).children;
    const k = Math.min(1, size / HERO_SIZE); // мельче буквы — мельче и рисунок разрыва
    const freq = current.freq.split(' ').map((f) => (f / k).toFixed(4)).join(' ');
    noise.setAttribute('baseFrequency', freq);
    axis.setAttribute('values', AXIS[current.axis]);
    tear.setAttribute('scale', String(current.tear * current.rest * t * k * Math.sqrt(k)));
    box.style.filter = current.tear ? `url(#step-${step})` : 'none';
  }
}

/** level: 0 — тишина, 1 — пик громкости. */
function draw(level, time) {
  const v = current;
  const k = Math.min(1, ink.clientWidth / 900); // на телефоне буквы меньше, разрыв тоже
  $('tear').setAttribute('scale', (v.tear * k * (v.rest + (1 - v.rest) * level)).toFixed(1));
  if (level > 0) $('noise').setAttribute('seed', String(Math.floor(time / NOISE_FRAME_MS) % 50));
  letters.forEach((letter, i) => {
    const wave = Math.sin(time / 130 - i * 0.55);
    const stretch = 1 + v.lift * level * (0.6 + 0.4 * wave);
    const jitter = v.shake * k * level * Math.sin(time / 17 + i * 2.4);
    letter.style.transform = level ? `translateX(${jitter.toFixed(1)}px) scaleY(${stretch.toFixed(3)})` : '';
  });
}

function demoLevel(elapsed) {
  const t = elapsed / DEMO_MS;
  if (t >= 1) return 0;
  const attack = Math.min(1, t / 0.08);
  const release = Math.min(1, (1 - t) / 0.35);
  return attack * release * (0.78 + 0.22 * Math.sin(elapsed / 90));
}

function stop() {
  cancelAnimationFrame(frame);
  if (audio) audio.pause();
  audio = null;
  draw(0, 0);
}

function animate(getLevel, isDone) {
  if (calm.matches) return;
  const start = performance.now();
  const tick = (now) => {
    if (isDone(now - start)) return draw(0, 0);
    draw(getLevel(now - start), now);
    frame = requestAnimationFrame(tick);
  };
  frame = requestAnimationFrame(tick);
}

async function playFile(src) {
  const track = new Audio(src);
  audio = track;
  audioContext ??= new AudioContext();
  const analyser = audioContext.createAnalyser();
  analyser.fftSize = FFT_SIZE;
  audioContext.createMediaElementSource(track).connect(analyser).connect(audioContext.destination);
  await audioContext.resume();
  await track.play();
  const samples = new Float32Array(analyser.fftSize);
  animate(() => {
    analyser.getFloatTimeDomainData(samples);
    const power = samples.reduce((sum, s) => sum + s * s, 0) / samples.length;
    return Math.min(1, Math.sqrt(power) * LEVEL_GAIN);
  }, () => track.ended || audio !== track);
}

function select(voice) {
  stop();
  current = voice;
  document.body.dataset.voice = voice.id;
  ink.style.filter = voice.tear ? 'url(#voice)' : 'none';
  $('noise').setAttribute('baseFrequency', voice.freq);
  $('axis').setAttribute('values', AXIS[voice.axis]);
  for (const button of document.querySelectorAll('.voices button')) button.setAttribute('aria-pressed', String(button.dataset.id === voice.id));
  $('about').textContent = voice.src ? voice.about : `${voice.about} (Макет, пока без звука.)`;
  const message = `Здравствуйте! Хочу записаться на первое занятие. Интересует ${voice.want}.`;
  for (const link of document.querySelectorAll('[data-telegram]')) link.href = `${TELEGRAM_URL}?text=${encodeURIComponent(message)}`;
  for (const slot of document.querySelectorAll('[data-want]')) slot.textContent = voice.want;
  fit();
  fitSteps();
  draw(0, 0);
}

function perform(voice) {
  select(voice);
  if (!voice.src) return animate(demoLevel, (elapsed) => elapsed >= DEMO_MS);
  playFile(voice.src).catch((error) => {
    if (audio === null) return; // остановлено другим голосом
    console.error('Не удалось воспроизвести запись', error);
    $('about').textContent = 'Запись не загрузилась. Нажмите ещё раз.';
  });
}

// На первом экране кнопки исполняют фразу, у записи только выбирают голос для сообщения.
for (const group of document.querySelectorAll('[data-voices]')) {
  const plays = group.dataset.voices === 'play';
  for (const voice of VOICES) {
    const button = document.createElement('button');
    button.type = 'button';
    button.dataset.id = voice.id;
    if (plays) button.innerHTML = '<svg viewBox="0 0 14 16" aria-hidden="true"><path d="M1 1v14l12-7z"/></svg>';
    button.append(voice.name);
    button.addEventListener('click', () => {
      touched = true;
      if (plays) perform(voice);
      else select(voice);
    });
    group.append(button);
  }
}

select(VOICES[0]);
new ResizeObserver(() => { fit(); fitSteps(); }).observe($('phrase'));
document.fonts.load(`${PROBE_SIZE}px "Roboto Flex"`, PHRASE).then(() => {
  fit();
  fitSteps();
  // Единственная сцена при загрузке: спокойная фраза срывается в скрим.
  setTimeout(() => {
    if (!touched && !calm.matches && scrollY === 0) perform(VOICES.find((v) => v.id === 'scream'));
  }, INTRO_DELAY_MS);
});
