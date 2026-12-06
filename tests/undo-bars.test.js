import test from 'node:test';
import assert from 'node:assert/strict';
import { createUndoBars } from '../extension/lib/undo-bars.js';

function fixture(start = 100_000, session) {
  let time = start,
    next = 0;
  const timers = new Map(),
    restores = [];
  class Element {
    constructor(tag) {
      Object.assign(this, {
        tag,
        children: [],
        style: {},
        attributes: {},
        listeners: {},
        textContent: '',
      });
    }
    append(...nodes) {
      for (const node of nodes) {
        node.remove();
        node.parent = this;
        this.children.push(node);
      }
    }
    prepend(node) {
      node.remove();
      node.parent = this;
      this.children.unshift(node);
    }
    remove() {
      if (this.parent) this.parent.children = this.parent.children.filter((item) => item !== this);
      this.parent = undefined;
    }
    replaceWith(node) {
      node.parent = this.parent;
      this.parent.children.splice(this.parent.children.indexOf(this), 1, node);
    }
    cloneNode() {
      const copy = new Element(this.tag);
      copy.className = this.className;
      copy.attributes = { ...this.attributes };
      return copy;
    }
    setAttribute(key, value) {
      this.attributes[key] = value;
    }
    addEventListener(key, fn) {
      this.listeners[key] = fn;
    }
    contains(node) {
      return this === node || this.children.some((child) => child.contains(node));
    }
    focus() {
      document.activeElement = this;
    }
  }
  const search = new Element('input');
  const document = {
    createElement: (tag) => new Element(tag),
    querySelector: () => search,
    defaultView: { chrome: { storage: { session } } },
  };
  const container = new Element('div');
  const bars = createUndoBars(container, {
    document,
    restore: (id) => restores.push(id),
    now: () => time,
    schedule: (fn, delay) => {
      const id = ++next;
      timers.set(id, { fn, at: time + delay });
      return id;
    },
    cancel: (id) => timers.delete(id),
  });
  const advance = (ms) => {
    const until = time + ms;
    while (true) {
      const [entry] = [...timers]
        .filter(([, timer]) => timer.at <= until)
        .sort((a, b) => a[1].at - b[1].at);
      if (!entry) break;
      const [id, timer] = entry;
      time = timer.at;
      timers.delete(id);
      timer.fn();
    }
    time = until;
  };
  function byClass(node, cls) {
    if (node?.className?.split(' ').includes(cls)) return node;
    for (const child of node?.children || []) {
      const match = byClass(child, cls);
      if (match) return match;
    }
  }
  const visible = (node) =>
    Boolean(node && !node.hidden && (node === container || visible(node.parent)));
  const history = byClass(container, 'undo-history');
  const parts = (row) => {
    if (!visible(row)) return;
    return {
      heading: byClass(row, 'undo-heading'),
      detail: byClass(row, 'undo-detail'),
      copy: byClass(row, 'undo-copy'),
      button: byClass(row, 'undo-restore'),
      dismiss: byClass(row, 'undo-dismiss'),
      progress: byClass(row, 'undo-timer'),
    };
  };
  return {
    bars,
    container,
    latest: () => parts(byClass(byClass(container, 'undo-latest'), 'undo-action')),
    toggle: () => byClass(container, 'undo-history-toggle'),
    history,
    earlier: () => history.children.map(parts).filter(Boolean),
    restores,
    advance,
    timers,
    document,
    search,
  };
}
const first = {
  id: 'five',
  at: 100_000,
  expiresAt: 160_000,
  count: 5,
  preview: [
    { title: 'Planning notes', url: 'https://example.org/plan' },
    { title: 'Budget', url: 'https://example.org/budget' },
  ],
};
const second = {
  id: 'one',
  at: 120_000,
  expiresAt: 180_000,
  count: 1,
  preview: [{ title: 'Field guide', url: 'https://example.com/chapter-two' }],
};
const third = {
  id: 'three',
  at: 120_000,
  expiresAt: 180_000,
  count: 1,
  preview: [{ title: 'Field guide', url: 'https://example.com/chapter-three' }],
};

test('one named Restore is visible by default; earlier choices show titles and addresses and restore by id', () => {
  const f = fixture(120_000);
  f.bars.set([first, second, third]);
  const { heading, detail, button } = f.latest();
  const toggle = f.toggle();
  assert.equal(heading.textContent, 'Closed Field guide');
  assert.equal(detail.textContent, 'example.com/chapter-three');
  assert.equal(button.textContent, 'Restore');
  assert.equal(toggle.textContent, '2 earlier closes');
  assert.equal(toggle.attributes['aria-expanded'], 'false');
  assert.equal(f.history.hidden, true);
  assert.deepEqual(f.earlier(), []);
  button.listeners.click();
  toggle.listeners.click();
  assert.equal(f.history.hidden, false);
  assert.equal(toggle.attributes['aria-expanded'], 'true');
  const [single, bulk] = f.earlier();
  assert.equal(single.detail.textContent, 'example.com/chapter-two');
  assert.equal(bulk.heading.textContent, 'Closed 5 tabs');
  assert.equal(bulk.detail.textContent, 'Planning notes · Budget · +3 more');
  assert.match(bulk.copy.title, /https:\/\/example.org\/budget/);
  single.button.listeners.click();
  assert.deepEqual(f.restores, ['three', 'one']);
  single.button.focus();
  let stopped = false;
  f.container.listeners.keydown({
    key: 'Escape',
    preventDefault() {},
    stopPropagation() {
      stopped = true;
    },
  });
  assert.equal(stopped, true);
  assert.equal(f.document.activeElement, toggle);
  assert.equal(f.history.hidden, true);
});

test('earlier actions retain their original countdown when expanded and expire independently', () => {
  const f = fixture(120_000);
  const expiring = { ...first, at: 70_000, expiresAt: 130_000 };
  f.bars.set([expiring, second]);
  f.toggle().listeners.click();
  const [row] = f.earlier();
  assert.equal(row.progress.style.animationDuration, '60000ms');
  assert.equal(row.progress.style.animationDelay, '-50000ms');
  assert.equal(f.timers.size, 1);
  row.button.focus();
  f.advance(10_001);
  assert.equal(f.toggle().hidden, true);
  assert.equal(f.history.hidden, true);
  assert.equal(f.document.activeElement, f.latest().button);
  row.button.listeners.click();
  assert.deepEqual(f.restores, []);
  f.advance(50_000);
  assert.equal(f.container.hidden, true);
  assert.equal(f.timers.size, 0);
  assert.equal(f.document.activeElement, f.search);
});

test('rerenders retain focus targets and clocks; reopening uses the remaining time; legacy summaries work', () => {
  const legacy = { id: 'old', count: 2, at: 100_000 };
  const f = fixture();
  f.bars.set([legacy]);
  const { button, progress, heading } = f.latest();
  const toggle = f.toggle();
  assert.equal(heading.textContent, 'Closed 2 tabs');
  assert.equal(toggle.hidden, true);
  f.advance(10_000);
  f.bars.set([legacy], { disabled: true });
  assert.equal(f.latest().button, button);
  assert.equal(f.latest().progress, progress);
  button.listeners.click();
  assert.deepEqual(f.restores, []);
  f.bars.set([legacy]);
  button.listeners.click();
  assert.deepEqual(f.restores, ['old']);
  const reopened = fixture(145_000);
  reopened.bars.set([legacy]);
  assert.ok(!reopened.latest());
  assert.match(reopened.toggle().textContent, /Recently closed/i);
  reopened.toggle().listeners.click();
  assert.equal(reopened.earlier()[0].progress.style.animationDelay, '-45000ms');
  reopened.advance(15_001);
  assert.equal(reopened.container.hidden, true);
});

test('successful undo removes only its action; partial restores renew only their remaining tabs', () => {
  const f = fixture(110_000);
  f.bars.set([first, { ...second, at: 110_000, expiresAt: 170_000 }]);
  f.bars.set([first]);
  const { button, progress } = f.latest();
  f.advance(5_000);
  f.bars.set([{ ...first, count: 1, preview: [first.preview[1]], expiresAt: 175_000 }]);
  assert.equal(f.latest().button, button);
  assert.equal(f.latest().heading.textContent, 'Closed Budget');
  assert.notEqual(f.latest().progress, progress);
  f.advance(30_001);
  assert.equal(f.container.hidden, false);
  f.advance(30_000);
  assert.equal(f.container.hidden, true);
});

test('leaving preview recreates only the remaining countdown', () => {
  const f = fixture();
  f.bars.set([first]);
  f.bars.set([first], { hidden: true });
  assert.equal(f.container.hidden, true);
  f.advance(15_000);
  f.bars.set([first]);
  assert.equal(f.latest().progress.style.animationDelay, '-15000ms');
  f.advance(3_000);
  assert.ok(!f.latest());
  assert.match(f.toggle().textContent, /Recently closed/i);
  f.advance(42_000);
  assert.equal(f.container.hidden, true);
});

test('the banner lasts 18 seconds and its batch can still be restored for the full minute', () => {
  const f = fixture();
  f.bars.set([first]);
  const { progress, button } = f.latest();
  assert.equal(progress.style.animationDuration, '18000ms');
  button.focus();
  f.advance(17_999);
  assert.equal(f.latest().button, button);
  f.advance(1);
  assert.ok(!f.latest());
  assert.equal(f.toggle().hidden, false);
  assert.match(f.toggle().textContent, /Recently closed/i);
  assert.equal(f.document.activeElement, f.toggle());
  assert.equal(f.history.hidden, true);
  f.toggle().listeners.click();
  const [row] = f.earlier();
  assert.equal(row.button.textContent, 'Restore 5 tabs');
  f.advance(41_999);
  row.button.listeners.click();
  assert.deepEqual(f.restores, ['five']);
  f.advance(1);
  assert.equal(f.container.hidden, true);
  row.button.listeners.click();
  assert.deepEqual(f.restores, ['five']);
});

test('dismissing expanded notifications collapses all batches and a fresh close shows a new banner', () => {
  const f = fixture(120_000);
  f.bars.set([first, second]);
  f.toggle().listeners.click();
  assert.equal(f.earlier().length, 1);
  const { dismiss } = f.latest();
  assert.match(dismiss.attributes['aria-label'], /dismiss/i);
  assert.equal(dismiss.parent.children.at(-1), dismiss);
  dismiss.focus();
  dismiss.listeners.click();
  assert.ok(!f.latest());
  assert.deepEqual(f.earlier(), []);
  assert.equal(f.document.activeElement, f.toggle());
  assert.deepEqual(f.restores, []);
  f.bars.set([first, second]);
  assert.ok(!f.latest());
  assert.match(f.toggle().textContent, /Recently closed/i);
  f.toggle().listeners.click();
  assert.deepEqual(
    f.earlier().map((row) => row.heading.textContent),
    ['Closed Field guide', 'Closed 5 tabs'],
  );
  f.earlier()[1].button.listeners.click();
  assert.deepEqual(f.restores, ['five']);
  f.advance(1_000);
  f.bars.set([first, second, { ...third, at: 121_000, expiresAt: 181_000 }]);
  assert.equal(f.latest().detail.textContent, 'example.com/chapter-three');
});

test('dismissal carries across open and reopened surfaces while the original batch remains restorable', async () => {
  let saved = {};
  const listeners = new Set();
  const session = {
    get: async () => saved,
    set: async (values) => {
      saved = { ...saved, ...values };
      const changes = Object.fromEntries(
        Object.entries(values).map(([key, newValue]) => [key, { newValue }]),
      );
      for (const listener of listeners) listener(changes);
    },
    onChanged: {
      addListener: (fn) => listeners.add(fn),
      removeListener: (fn) => listeners.delete(fn),
    },
  };
  const organizer = fixture(100_000, session);
  const popup = fixture(100_000, session);
  organizer.bars.set([first]);
  popup.bars.set([first]);
  organizer.latest().dismiss.listeners.click();
  assert.ok(!popup.latest());
  popup.bars.dispose();
  assert.equal(listeners.size, 1);

  const reopened = fixture(110_000, session);
  reopened.bars.set([first]);
  await Promise.resolve();
  assert.ok(!reopened.latest());
  reopened.toggle().listeners.click();
  reopened.earlier()[0].button.listeners.click();
  assert.deepEqual(reopened.restores, ['five']);
  organizer.bars.dispose();
  reopened.bars.dispose();
  assert.equal(listeners.size, 0);
});
