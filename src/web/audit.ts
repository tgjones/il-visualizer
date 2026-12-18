// What a reconcile changes: the stage measured just before the page redraws it from the "after" view, and just after.
// A play that ends with the screen it drew has nothing to report; every line here is a pop for the viewer.
import type { StageParts } from './stage.ts';

interface Mark {
  text: string;
  x: number;
  y: number;
  w: number;
  h: number;
}
export type Snapshot = Map<string, Mark>;

const mark = (e: Element): Mark => {
  const r = e.getBoundingClientRect();
  return {
    text: (e.textContent ?? '').replace(/\s+/g, ' ').trim(),
    x: r.left,
    y: r.top,
    w: r.width,
    h: r.height,
  };
};

/** The rows and values of the stack, the arguments, the locals and the cards, by a key that survives a redraw. */
export function snapshot(p: StageParts): Snapshot {
  const out: Snapshot = new Map();
  const add = (key: string, e: Element | null): void => void (e && out.set(key, mark(e)));
  const vals = (key: string, host: Element): void =>
    host.querySelectorAll(':scope > .val').forEach((v, i) => add(`${key}.val${i}`, v));
  p.stack.querySelectorAll<HTMLElement>(':scope > li').forEach((li) => {
    const key = `stack[${li.dataset.slot ?? li.dataset.ghost ?? '?'}]`;
    add(key, li);
    vals(key, li);
  });
  for (const [name, table] of [
    ['args', p.args],
    ['locals', p.locals],
  ] as const)
    table.querySelectorAll<HTMLElement>('tr[data-n]').forEach((tr) => {
      const key = `${name}[${tr.dataset.n}]`;
      add(key, tr);
      const cell = tr.querySelector('td:last-child');
      if (cell) vals(key, cell);
    });
  p.cards.querySelectorAll<HTMLElement>('.card[data-tag]').forEach((card) => {
    const key = `card#${card.dataset.tag}`;
    add(key, card);
    card.querySelectorAll<HTMLElement>('tr[data-field]').forEach((tr) => {
      const cell = tr.querySelector('td:last-child');
      if (cell) vals(`${key}.${tr.dataset.field}`, cell);
    });
  });
  return out;
}

const TOLERANCE = 1.5;
const clip = (s: string): string => (s.length > 48 ? `${s.slice(0, 47)}…` : s);

/** One line for each thing that appeared, went, changed its text, moved or changed its size. */
export function changes(before: Snapshot, after: Snapshot): string[] {
  const lines: string[] = [];
  for (const [key, a] of before) {
    const b = after.get(key);
    if (!b) lines.push(`${key}: gone (${clip(a.text)})`);
    else if (a.text !== b.text) lines.push(`${key}: text "${clip(a.text)}" -> "${clip(b.text)}"`);
    else {
      const dw = Math.abs(a.w - b.w);
      const dh = Math.abs(a.h - b.h);
      if (dw > TOLERANCE || dh > TOLERANCE)
        lines.push(
          `${key}: size ${Math.round(a.w)}x${Math.round(a.h)} -> ${Math.round(b.w)}x${Math.round(b.h)}`,
        );
      else if (Math.abs(a.x - b.x) > TOLERANCE || Math.abs(a.y - b.y) > TOLERANCE)
        lines.push(`${key}: moved ${Math.round(b.x - a.x)},${Math.round(b.y - a.y)}`);
    }
  }
  for (const key of after.keys()) if (!before.has(key)) lines.push(`${key}: appeared`);
  return lines;
}
