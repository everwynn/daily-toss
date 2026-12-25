// 存档导出/导入（P1-8，v0.4.20）：纯函数模块
// - 纯 JS SHA-256 / HMAC-SHA256（不依赖 crypto.subtle，file:// 与 Node 单测均可用）
// - 备份格式：JSON 信封 { app, format, exportedAt, data, integrity:{ alg, value } }
// - 备份不含对局中状态（progress 不导出、导入时丢弃，也不覆盖本机 progress）
// - HMAC 密钥随前端公开，仅用于发现误改/损坏，不能防止人为篡改（UI 已明示）
import { validateState } from './storage.js';

export const BACKUP_APP = 'daily-toss';
export const BACKUP_FORMAT = 1;
export const BACKUP_ALG = 'HMAC-SHA256';
export const BACKUP_HMAC_KEY = 'daily-toss-backup-integrity-v1';
export const BACKUP_MAX_BYTES = 256 * 1024;

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const HEX64_RE = /^[0-9a-f]{64}$/;
const HISTORY_LIMIT = 30;

// ---------- SHA-256（FIPS 180-4，纯 JS 同步实现） ----------
const K256 = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(x, n) {
  return ((x >>> n) | (x << (32 - n))) >>> 0;
}

// UTF-8 编码（不依赖 TextEncoder；代理对按 4 字节码点编码）
function utf8Bytes(str) {
  const s = String(str);
  const out = [];
  for (let i = 0; i < s.length; i++) {
    const cp = s.codePointAt(i);
    if (cp > 0xffff) i += 1;
    if (cp < 0x80) {
      out.push(cp);
    } else if (cp < 0x800) {
      out.push(0xc0 | (cp >> 6), 0x80 | (cp & 0x3f));
    } else if (cp < 0x10000) {
      out.push(0xe0 | (cp >> 12), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    } else {
      out.push(0xf0 | (cp >> 18), 0x80 | ((cp >> 12) & 0x3f), 0x80 | ((cp >> 6) & 0x3f), 0x80 | (cp & 0x3f));
    }
  }
  return Uint8Array.from(out);
}

function sha256Bytes(bytes) {
  const h = new Uint32Array([
    0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19,
  ]);
  const len = bytes.length;
  const bitLen = len * 8;
  const total = ((len + 9 + 63) >> 6) << 6;
  const buf = new Uint8Array(total);
  buf.set(bytes);
  buf[len] = 0x80;
  const hi = Math.floor(bitLen / 0x100000000);
  const lo = bitLen >>> 0;
  buf[total - 8] = (hi >>> 24) & 0xff;
  buf[total - 7] = (hi >>> 16) & 0xff;
  buf[total - 6] = (hi >>> 8) & 0xff;
  buf[total - 5] = hi & 0xff;
  buf[total - 4] = (lo >>> 24) & 0xff;
  buf[total - 3] = (lo >>> 16) & 0xff;
  buf[total - 2] = (lo >>> 8) & 0xff;
  buf[total - 1] = lo & 0xff;

  const w = new Uint32Array(64);
  for (let off = 0; off < total; off += 64) {
    for (let i = 0; i < 16; i++) {
      const j = off + i * 4;
      w[i] = ((buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3]) >>> 0;
    }
    for (let i = 16; i < 64; i++) {
      const x = w[i - 15];
      const y = w[i - 2];
      const s0 = rotr(x, 7) ^ rotr(x, 18) ^ (x >>> 3);
      const s1 = rotr(y, 17) ^ rotr(y, 19) ^ (y >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let a = h[0];
    let b = h[1];
    let c = h[2];
    let d = h[3];
    let e = h[4];
    let f = h[5];
    let g = h[6];
    let hh = h[7];
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K256[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] = (h[0] + a) >>> 0;
    h[1] = (h[1] + b) >>> 0;
    h[2] = (h[2] + c) >>> 0;
    h[3] = (h[3] + d) >>> 0;
    h[4] = (h[4] + e) >>> 0;
    h[5] = (h[5] + f) >>> 0;
    h[6] = (h[6] + g) >>> 0;
    h[7] = (h[7] + hh) >>> 0;
  }
  const out = new Uint8Array(32);
  for (let i = 0; i < 8; i++) {
    out[i * 4] = (h[i] >>> 24) & 0xff;
    out[i * 4 + 1] = (h[i] >>> 16) & 0xff;
    out[i * 4 + 2] = (h[i] >>> 8) & 0xff;
    out[i * 4 + 3] = h[i] & 0xff;
  }
  return out;
}

function toHex(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i++) s += bytes[i].toString(16).padStart(2, '0');
  return s;
}

function concatBytes(a, b) {
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

export function sha256Hex(message) {
  return toHex(sha256Bytes(utf8Bytes(message)));
}

export function hmacSha256Hex(key, message) {
  let k = utf8Bytes(key);
  if (k.length > 64) k = sha256Bytes(k);
  const ipad = new Uint8Array(64);
  const opad = new Uint8Array(64);
  for (let i = 0; i < 64; i++) {
    const kb = i < k.length ? k[i] : 0;
    ipad[i] = kb ^ 0x36;
    opad[i] = kb ^ 0x5c;
  }
  const inner = sha256Bytes(concatBytes(ipad, utf8Bytes(message)));
  return toHex(sha256Bytes(concatBytes(opad, inner)));
}

// ---------- 规范化 JSON（对象 key 递归排序，用于确定性签名） ----------
export function canonicalJson(value) {
  if (value === null) return 'null';
  const t = typeof value;
  if (t === 'number') return Number.isFinite(value) ? JSON.stringify(value) : 'null';
  if (t === 'boolean' || t === 'string') return JSON.stringify(value);
  if (Array.isArray(value)) {
    const parts = value.map((v) => {
      const tv = typeof v;
      return v === undefined || tv === 'function' || tv === 'symbol' ? 'null' : canonicalJson(v);
    });
    return '[' + parts.join(',') + ']';
  }
  if (t === 'object') {
    const keys = Object.keys(value)
      .filter((k) => {
        const v = value[k];
        return v !== undefined && typeof v !== 'function' && typeof v !== 'symbol';
      })
      .sort();
    return '{' + keys.map((k) => JSON.stringify(k) + ':' + canonicalJson(value[k])).join(',') + '}';
  }
  return 'null';
}

function integrityOf(app, format, data) {
  return hmacSha256Hex(BACKUP_HMAC_KEY, canonicalJson({ app, format, data }));
}

// ---------- 导出 ----------
// 归一后的备份数据：validateState 逐字段校验后去掉 progress（不含对局中状态）
function backupDataOf(state) {
  const src = state && typeof state === 'object' && !Array.isArray(state) ? state : {};
  const norm = validateState({ ...src, version: 1, progress: null });
  delete norm.progress;
  return norm;
}

export function buildBackupExport(state, now = Date.now()) {
  const data = backupDataOf(state);
  const at = Number.isFinite(now) ? Math.trunc(now) : Date.now();
  return {
    app: BACKUP_APP,
    format: BACKUP_FORMAT,
    exportedAt: at,
    data,
    integrity: { alg: BACKUP_ALG, value: integrityOf(BACKUP_APP, BACKUP_FORMAT, data) },
  };
}

export function backupFileName(dateKey) {
  const d = typeof dateKey === 'string' && DATE_RE.test(dateKey) ? dateKey : 'unknown';
  return `daily-toss-backup-${d}.json`;
}

// ---------- 导入解析 ----------
// 返回 { ok:true, data } 或 { ok:false, error }；
// error ∈ invalid-json | unsupported | invalid-integrity | integrity-failed | invalid-data
export function parseBackup(text) {
  if (typeof text !== 'string' || !text.trim()) return { ok: false, error: 'invalid-json' };
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return { ok: false, error: 'invalid-json' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return { ok: false, error: 'unsupported' };
  if (raw.app !== BACKUP_APP || raw.format !== BACKUP_FORMAT) return { ok: false, error: 'unsupported' };
  const integ = raw.integrity;
  if (
    !integ ||
    typeof integ !== 'object' ||
    Array.isArray(integ) ||
    integ.alg !== BACKUP_ALG ||
    typeof integ.value !== 'string' ||
    !HEX64_RE.test(integ.value)
  ) {
    return { ok: false, error: 'invalid-integrity' };
  }
  if (integrityOf(raw.app, raw.format, raw.data) !== integ.value) {
    return { ok: false, error: 'integrity-failed' };
  }
  const d = raw.data;
  if (!d || typeof d !== 'object' || Array.isArray(d) || d.version !== 1) {
    return { ok: false, error: 'invalid-data' };
  }
  // 导入时同样丢弃 progress（备份不含对局中状态）
  const norm = validateState({ ...d, progress: null });
  delete norm.progress;
  return { ok: true, data: norm };
}

// ---------- 冲突合并（不无脑覆盖本地数据） ----------
// 规则：
// - history：按 date 并集；同日取 total 更高者（相等保留本地）；按日期升序保留最近 30 条
// - today：取 dateKey 更晚者；同日取 total 更高者（相等保留本地）；并保证与 history 一致
// - streak / lastCompletedDate：lastCompletedDate 更晚的一方提供；同日取较大 streak；
//   maxStreak 取双方与合并后 streak 的最大值
// - charms：取较大值；flags：逐项 OR（任一方见过即不再提示）
// - soundOn：保留本地（本机偏好）；progress：保留本地（同日已完成则作废本机未完成进度）
export function mergeBackupState(localState, remoteData) {
  const local = validateState(localState && typeof localState === 'object' ? localState : { version: 1 });
  const remote = validateState({
    ...(remoteData && typeof remoteData === 'object' ? remoteData : {}),
    version: 1,
    progress: null,
  });

  const byDate = new Map();
  for (const h of local.history) byDate.set(h.date, { ...h });
  for (const h of remote.history) {
    const cur = byDate.get(h.date);
    if (!cur || h.total > cur.total) byDate.set(h.date, { ...h });
  }

  let today = local.today ? { ...local.today, rounds: local.today.rounds.slice() } : null;
  if (remote.today) {
    const r = remote.today;
    if (!today || r.dateKey > today.dateKey || (r.dateKey === today.dateKey && r.total > today.total)) {
      today = { ...r, rounds: r.rounds.slice() };
    }
  }
  if (today) {
    const cur = byDate.get(today.dateKey);
    if (!cur || today.total > cur.total) {
      byDate.set(today.dateKey, {
        date: today.dateKey,
        total: today.total,
        gradeKey: today.gradeKey,
        symbols: today.symbols,
      });
    }
  }
  const history = [...byDate.values()]
    .sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0))
    .slice(-HISTORY_LIMIT);

  const lDate = local.lastCompletedDate;
  const rDate = remote.lastCompletedDate;
  let streak;
  let lastCompletedDate;
  if (lDate === rDate) {
    streak = Math.max(local.streak, remote.streak);
    lastCompletedDate = lDate;
  } else if (rDate && (!lDate || rDate > lDate)) {
    streak = remote.streak;
    lastCompletedDate = rDate;
  } else {
    streak = local.streak;
    lastCompletedDate = lDate;
  }
  const maxStreak = Math.max(local.maxStreak, remote.maxStreak, streak);

  const flags = {};
  for (const k of Object.keys(local.flags)) {
    flags[k] = !!(local.flags[k] || remote.flags[k]);
  }

  let progress = local.progress
    ? {
        dateKey: local.progress.dateKey,
        currentRound: local.progress.currentRound,
        shotsByRound: local.progress.shotsByRound.map((a) => a.slice()),
      }
    : null;
  if (progress && today && today.dateKey === progress.dateKey) progress = null;

  return {
    version: 1,
    streak,
    maxStreak,
    lastCompletedDate,
    history,
    soundOn: local.soundOn,
    flags,
    charms: Math.max(local.charms, remote.charms),
    today,
    progress,
  };
}
