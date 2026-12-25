// UTC+8 日期与题号工具（与设备时区无关）
import { CONFIG } from './config.js';

const DAY_MS = 86400000;
const OFFSET_MS = 8 * 3600 * 1000;

export function utc8DateKey(now = Date.now()) {
  return new Date(now + OFFSET_MS).toISOString().slice(0, 10);
}

export function dateKeyToMs(dateKey) {
  return Date.parse(dateKey + 'T00:00:00Z');
}

export function puzzleNumberFor(dateKey, epochDate = CONFIG.EPOCH_DATE) {
  return Math.round((dateKeyToMs(dateKey) - dateKeyToMs(epochDate)) / DAY_MS) + 1;
}

// 距离下一个 UTC+8 00:00 的毫秒数
export function msToNextUtc8Midnight(now = Date.now()) {
  const shifted = now + OFFSET_MS;
  const next = (Math.floor(shifted / DAY_MS) + 1) * DAY_MS;
  return next - shifted;
}

export function formatCountdown(ms) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = String(Math.floor(s / 3600)).padStart(2, '0');
  const m = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const sec = String(s % 60).padStart(2, '0');
  return `${h}:${m}:${sec}`;
}
