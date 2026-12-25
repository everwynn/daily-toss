// Pointer Events 横拉状态机：统一触屏/鼠标；单轴水平位移 |Δx|，显示=判定同坐标
import { resolvePower } from './physics.js';

const JITTER_PX = 2;
const EMA_ALPHA = 0.5;

export function createInput(el, opts) {
  const { getDragMaxPx, cancelDist, onDrag, onCancel, onLaunch, onPress } = opts;
  let active = null;

  function onDown(e) {
    if (e.pointerType === 'mouse' && e.button !== 0) return; // 鼠标只认左键
    if (active) return; // 多点触控只认首指
    if (e.cancelable) e.preventDefault();
    active = { id: e.pointerId, startX: e.clientX, sx: e.clientX };
    try {
      el.setPointerCapture(e.pointerId);
    } catch {
      /* ignore */
    }
    if (onPress) onPress();
    if (onDrag) onDrag({ dx: 0, power: 0 });
  }

  function onMove(e) {
    if (!active || e.pointerId !== active.id) return;
    if (e.cancelable) e.preventDefault();
    const raw = e.clientX;
    // 忽略 <2px 抖动；EMA 平滑过滤高频抖动
    if (Math.abs(raw - active.sx) >= JITTER_PX) {
      active.sx += (raw - active.sx) * EMA_ALPHA;
    }
    const dx = active.sx - active.startX;
    const power = resolvePower(dx, getDragMaxPx());
    if (onDrag) onDrag({ dx, power });
  }

  function finish(e, cancelled) {
    if (!active || e.pointerId !== active.id) return;
    if (e.cancelable) e.preventDefault();
    const a = active;
    active = null;
    try {
      el.releasePointerCapture(a.id);
    } catch {
      /* ignore */
    }
    if (cancelled) {
      if (onCancel) onCancel();
      return;
    }
    // 修复 M2：松手力度必须取与显示一致的平滑坐标，而不是原始 e.clientX
    const dx = a.sx - a.startX;
    const rawDx = Number.isFinite(e.clientX) ? e.clientX - a.startX : dx;
    // 取消判定同时看平滑位移与原始松手位置：快速拖回起点时 EMA 有滞后，仍应视为取消
    if (Math.abs(dx) < cancelDist || Math.abs(rawDx) < cancelDist) {
      if (onCancel) onCancel();
      return;
    }
    const power = resolvePower(dx, getDragMaxPx());
    if (onLaunch) onLaunch({ power, dx });
  }

  const onUp = (e) => finish(e, false);
  const onCancelEv = (e) => finish(e, true);
  const onContext = (e) => e.preventDefault();

  el.addEventListener('pointerdown', onDown);
  el.addEventListener('pointermove', onMove);
  el.addEventListener('pointerup', onUp);
  el.addEventListener('pointercancel', onCancelEv);
  el.addEventListener('contextmenu', onContext);

  return {
    destroy() {
      el.removeEventListener('pointerdown', onDown);
      el.removeEventListener('pointermove', onMove);
      el.removeEventListener('pointerup', onUp);
      el.removeEventListener('pointercancel', onCancelEv);
      el.removeEventListener('contextmenu', onContext);
    },
  };
}
