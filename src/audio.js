// WebAudio 程序化合成音效：7 项事件（蓄力/发射/落点/PERFECT/环级/MISS/日结算）+ 环级与评级分档 + 静音
let ctx = null;
let muted = false;

export function isMuted() {
  return muted;
}

export function setMuted(m) {
  muted = !!m;
}

export function initAudio() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  try {
    ctx = new AC();
  } catch {
    ctx = null;
  }
  return ctx;
}

// 需在用户手势内调用（iOS 解锁）
export function unlockAudio() {
  const c = initAudio();
  if (c && c.state === 'suspended') c.resume().catch(() => {});
}

function tone({ freq = 440, to = freq, dur = 0.12, type = 'sine', gain = 0.08, delay = 0 }) {
  if (muted || !ctx) return;
  const t0 = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const g = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(Math.max(20, freq), t0);
  osc.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + dur);
  g.gain.setValueAtTime(0, t0);
  g.gain.linearRampToValueAtTime(Math.max(0.0001, gain), t0 + 0.012);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + dur);
  osc.connect(g).connect(ctx.destination);
  osc.start(t0);
  osc.stop(t0 + dur + 0.02);
}

function noise({ dur = 0.08, gain = 0.05, delay = 0 }) {
  if (muted || !ctx) return;
  const t0 = ctx.currentTime + delay;
  const len = Math.max(1, Math.floor(ctx.sampleRate * dur));
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const data = buf.getChannelData(0);
  for (let i = 0; i < len; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / len);
  const src = ctx.createBufferSource();
  const g = ctx.createGain();
  src.buffer = buf;
  g.gain.value = gain;
  src.connect(g).connect(ctx.destination);
  src.start(t0);
}

const clamp01 = (v) => Math.max(0, Math.min(1, Number(v) || 0));

// 1. 拖拽蓄力：轻弦音随力度渐强（quarter 步进触发）
function playCharge(detail) {
  const p = clamp01(detail && detail.power);
  tone({ freq: 175 + p * 95, to: 235 + p * 210, dur: 0.1 + p * 0.05, type: 'triangle', gain: 0.018 + p * 0.045 });
}

// 2. 发射：短促"咻"
function playLaunch() {
  noise({ dur: 0.09, gain: 0.055 });
  tone({ freq: 660, to: 300, dur: 0.1, gain: 0.05 });
}

// 3. 到达靶面/命中：依力度与环级变化，越准越清亮
function playLand(detail) {
  const tier = (detail && detail.tier) || 'miss';
  const power = clamp01(detail && detail.power);
  const clarity = tier === 'perfect' ? 1 : tier === 'good' ? 0.72 : tier === 'near' ? 0.45 : 0.12;
  noise({ dur: 0.045, gain: 0.03 + clarity * 0.015 });
  tone({
    freq: 132 + power * 80 + clarity * 130,
    to: 92 + power * 36,
    dur: 0.16 - clarity * 0.06,
    type: 'triangle',
    gain: 0.05 + clarity * 0.02,
  });
  if (clarity > 0.6) tone({ freq: 640 + clarity * 260, dur: 0.07, gain: 0.03, delay: 0.012 });
}

// 4. PERFECT：清脆铃音 + 上行两音
function playPerfect() {
  tone({ freq: 880, dur: 0.13, gain: 0.085 });
  tone({ freq: 1174.7, dur: 0.17, gain: 0.085, delay: 0.09 });
  tone({ freq: 1568, dur: 0.22, gain: 0.075, delay: 0.18 });
  tone({ freq: 2637, dur: 0.12, gain: 0.022, delay: 0.02, type: 'sine' });
}

// 5. 内环/外环：短确认音，good/near 两档强弱与音高可辨
function playRing(detail) {
  const good = detail && detail.tier === 'good';
  tone({ freq: good ? 680 : 490, to: good ? 760 : 515, dur: 0.1, gain: good ? 0.075 : 0.056 });
  if (good) tone({ freq: 1020, dur: 0.07, gain: 0.032, delay: 0.04 });
}

// 6. MISS：低闷短音
function playMiss() {
  tone({ freq: 150, to: 96, dur: 0.2, type: 'triangle', gain: 0.07 });
}

// 7. 日结算：三音小和弦，评级越高越明亮（S 最亮）
function playSummary(detail) {
  const gradeKey = (detail && detail.gradeKey) || 'C';
  const chords = {
    S: [659.25, 830.61, 987.77],
    A: [523.25, 659.25, 783.99],
    B: [493.88, 587.33, 739.99],
    C: [392.0, 493.88, 587.33],
  };
  const freqs = chords[gradeKey] || chords.C;
  const gain = gradeKey === 'S' ? 0.085 : gradeKey === 'A' ? 0.075 : gradeKey === 'B' ? 0.068 : 0.06;
  freqs.forEach((f, i) => {
    tone({ freq: f, dur: i === 2 ? 0.26 : 0.18, gain, delay: i * 0.1, type: gradeKey === 'S' ? 'sine' : 'triangle' });
  });
  if (gradeKey === 'S') tone({ freq: 1318.5, dur: 0.22, gain: 0.03, delay: 0.3 });
}

// 事件: charge | launch | land | perfect | ring | miss | summary
export function play(name, detail = {}) {
  if (muted) return;
  if (!ctx) initAudio();
  if (!ctx) return;
  switch (name) {
    case 'charge':
      playCharge(detail);
      break;
    case 'launch':
      playLaunch();
      break;
    case 'land':
      playLand(detail);
      break;
    case 'perfect':
      playPerfect();
      break;
    case 'ring':
      playRing(detail);
      break;
    case 'miss':
      playMiss();
      break;
    case 'summary':
      playSummary(detail);
      break;
    default:
      break;
  }
}
