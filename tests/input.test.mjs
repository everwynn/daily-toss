import test from 'node:test';
import assert from 'node:assert/strict';
import { createInput } from '../src/input.js';

function makeEl() {
  const listeners = new Map();
  return {
    addEventListener(type, fn) {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    },
    removeEventListener(type, fn) {
      const arr = listeners.get(type) || [];
      const i = arr.indexOf(fn);
      if (i !== -1) arr.splice(i, 1);
    },
    setPointerCapture() {},
    releasePointerCapture() {},
    fire(type, ev = {}) {
      const e = { cancelable: true, pointerId: 1, pointerType: 'touch', button: 0, clientX: 0, clientY: 0, preventDefault() {}, ...ev };
      for (const fn of listeners.get(type) || []) fn(e);
    },
    listenerCount(type) {
      return (listeners.get(type) || []).length;
    },
  };
}

function setup(overrides = {}) {
  const el = makeEl();
  const calls = { drags: [], launches: [], cancels: 0, presses: 0 };
  const api = createInput(el, {
    getDragMaxPx: () => 200,
    cancelDist: 8,
    onDrag: (d) => calls.drags.push(d),
    onCancel: () => { calls.cancels += 1; },
    onLaunch: (d) => calls.launches.push(d),
    onPress: () => { calls.presses += 1; },
    ...overrides,
  });
  return { el, calls, api };
}

test('横拉：水平左右均可；显示力度与松手判定使用同一平滑坐标（M2）', () => {
  const { el, calls } = setup();
  el.fire('pointerdown', { clientX: 100, clientY: 300 });
  assert.equal(calls.presses, 1);
  // 快速甩到 200：EMA α=0.5 → sx=150, dx=50, power=0.25（显示值）
  el.fire('pointermove', { clientX: 200, clientY: 300 });
  assert.equal(calls.drags[calls.drags.length - 1].power, 0.25);
  // 松手原始 clientX=200（若用原始值会得到 0.5）——必须仍用平滑值 0.25
  el.fire('pointerup', { clientX: 200, clientY: 300 });
  assert.equal(calls.launches.length, 1);
  assert.equal(calls.launches[0].power, 0.25);
  assert.equal(calls.cancels, 0);

  // 向右拖（dx>0）同样得到正力度
  el.fire('pointerdown', { clientX: 100, clientY: 300 });
  el.fire('pointermove', { clientX: 180, clientY: 300 });
  el.fire('pointerup', { clientX: 180, clientY: 300 });
  assert.equal(calls.launches.length, 2);
  assert.ok(calls.launches[1].power > 0 && calls.launches[1].dx > 0);
});

test('drag-back：快速拖回起点松手取消（EMA 滞后不误发射；|rawDx|==cancelDist 仍发射）', () => {
  const { el, calls } = setup();
  el.fire('pointerdown', { clientX: 100, clientY: 200 });
  el.fire('pointermove', { clientX: 180, clientY: 200 }); // sx=140, dx=40, power=0.20
  assert.equal(calls.drags[calls.drags.length - 1].power, 0.2);
  el.fire('pointermove', { clientX: 100, clientY: 200 }); // sx=120, dx=20（平滑滞后）
  assert.equal(calls.drags[calls.drags.length - 1].power, 0.1);
  el.fire('pointerup', { clientX: 100, clientY: 200 }); // 原始位移 0 < 8 → 取消
  assert.equal(calls.launches.length, 0);
  assert.equal(calls.cancels, 1);

  // 边界：原始位移恰好 8px 不满足 < cancelDist，按平滑坐标发射
  el.fire('pointerdown', { clientX: 100, clientY: 200 });
  el.fire('pointermove', { clientX: 200, clientY: 200 }); // sx=150
  el.fire('pointermove', { clientX: 108, clientY: 200 }); // sx=129, rawDx=8
  el.fire('pointerup', { clientX: 108, clientY: 200 });
  assert.equal(calls.launches.length, 1);
  assert.equal(calls.launches[0].dx, 29);
  assert.equal(calls.launches[0].power, 29 / 200);
  assert.equal(calls.cancels, 1);

  // 慢速回到起点：多次小步回拖，平滑位移收敛到 < 8px → 取消
  el.fire('pointerdown', { clientX: 100, clientY: 200 });
  for (let x = 110; x <= 200; x += 10) el.fire('pointermove', { clientX: x, clientY: 200 });
  for (let x = 190; x >= 100; x -= 10) el.fire('pointermove', { clientX: x, clientY: 200 });
  for (let i = 0; i < 4; i++) el.fire('pointermove', { clientX: 100, clientY: 200 });
  el.fire('pointerup', { clientX: 100, clientY: 200 });
  assert.equal(calls.launches.length, 1);
  assert.equal(calls.cancels, 2);
});

test('横拉：垂直位移不参与力度；水平位移 <8px 取消；pointercancel 取消', () => {
  const { el, calls } = setup();
  el.fire('pointerdown', { clientX: 100, clientY: 100 });
  el.fire('pointermove', { clientX: 100, clientY: 400 });
  assert.equal(calls.drags[calls.drags.length - 1].power, 0);
  el.fire('pointerup', { clientX: 100, clientY: 400 });
  assert.equal(calls.launches.length, 0);
  assert.equal(calls.cancels, 1);

  el.fire('pointerdown', { clientX: 100, clientY: 100 });
  el.fire('pointermove', { clientX: 110, clientY: 100 });
  el.fire('pointerup', { clientX: 110, clientY: 100 });
  // 平滑后 dx=5 < 8 → 取消
  assert.equal(calls.launches.length, 0);
  assert.equal(calls.cancels, 2);

  el.fire('pointerdown', { clientX: 100, clientY: 100 });
  el.fire('pointermove', { clientX: 200, clientY: 100 });
  el.fire('pointercancel', { clientX: 200, clientY: 100 });
  assert.equal(calls.launches.length, 0);
  assert.equal(calls.cancels, 3);
});

test('横拉：忽略鼠标右键、多点触控只认首指、<2px 抖动被过滤', () => {
  const { el, calls } = setup();
  el.fire('pointerdown', { pointerType: 'mouse', button: 2, clientX: 100, clientY: 100 });
  assert.equal(calls.presses, 0);

  el.fire('pointerdown', { pointerId: 1, clientX: 100, clientY: 100 });
  el.fire('pointerdown', { pointerId: 2, clientX: 300, clientY: 100 }); // 第二指被忽略
  el.fire('pointermove', { pointerId: 2, clientX: 300, clientY: 100 });
  assert.equal(calls.presses, 1);
  assert.equal(calls.drags[calls.drags.length - 1].power, 0);

  el.fire('pointermove', { pointerId: 1, clientX: 101, clientY: 100 }); // <2px 抖动不更新
  assert.equal(calls.drags[calls.drags.length - 1].power, 0);
  el.fire('pointermove', { pointerId: 1, clientX: 104, clientY: 100 }); // 4px → sx=102
  assert.equal(calls.drags[calls.drags.length - 1].dx, 2);
  el.fire('pointerup', { pointerId: 1, clientX: 104, clientY: 100 });
  assert.equal(calls.cancels, 1); // dx=2 < 8

  // 松手后第二指不再生效
  el.fire('pointermove', { pointerId: 2, clientX: 300, clientY: 100 });
  assert.equal(calls.launches.length, 0);
});

test('destroy：移除全部监听', () => {
  const { el, api } = setup();
  assert.ok(el.listenerCount('pointerdown') > 0);
  api.destroy();
  assert.equal(el.listenerCount('pointerdown'), 0);
  assert.equal(el.listenerCount('pointermove'), 0);
  assert.equal(el.listenerCount('pointerup'), 0);
  assert.equal(el.listenerCount('pointercancel'), 0);
  assert.equal(el.listenerCount('contextmenu'), 0);
});
