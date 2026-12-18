// The static stage: draws a `FrameView` (stack, arguments, locals), the transient object cards and the strip into the
// page. It only reads the views; step 2's choreographer (S4) animates between them and ends on this same drawing.
import type { FrameView, ObjectView, StackView, ValueView } from '../engine/index.ts';
import { textOf, type OpText } from '../describe/index.ts';

type Child = Node | string;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  cls?: string,
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  e.append(...children);
  return e;
}

const NUMERIC = /^(int|uint|native)/;

/** The colour class of a value: integers, floats, references, pointers. */
function kind(v: ValueView & { stackType?: string }): string {
  if (v.stackType === 'O' || v.tag !== undefined || v.text === 'null') return 'o';
  if (v.stackType === '&' || v.type === 'ref') return 'p';
  if (v.stackType === 'F' || /^float/.test(v.type)) return 'f';
  if (NUMERIC.test(v.type) || v.type === 'bool' || v.type === 'char') return 'i';
  return 'r';
}

/** The IL stack type that a value has once it is on the evaluation stack (the label of its row). */
export function stackTypeOf(v: ValueView): string {
  if (v.fields) return 'struct';
  if (v.tag !== undefined || v.text === 'null' || v.str !== undefined) return 'O';
  if (v.type === 'ref') return '&';
  if (/^float/.test(v.type)) return 'F';
  if (v.type === 'int64' || v.type === 'uint64') return 'int64';
  if (v.type === 'native int' || v.type === 'native uint') return 'native int';
  return 'int32';
}

/** A value: its type, its text, the text of a string behind a tag, and the fields of a struct below it. */
export function valueEl(v: ValueView & { stackType?: string }): HTMLElement {
  const box = el('span', `val ${kind(v)}`);
  box.append(el('span', 't', v.type), el('span', 'x', v.text));
  if (v.str !== undefined) box.append(el('span', 'str', JSON.stringify(v.str)));
  if (v.fields?.length) {
    const list = el('ul', 'fields');
    for (const f of v.fields) list.append(el('li', undefined, el('span', 'n', f.name), valueEl(f.value)));
    box.append(list);
  }
  return box;
}

const stackItem = (v: StackView, i: number, top: boolean): HTMLElement => {
  const li = el(
    'li',
    top ? 'top' : '',
    el('span', 'idx', String(i)),
    valueEl(v),
    el('span', 'st', v.stackType),
  );
  li.dataset.slot = String(i);
  return li;
};

/** The arguments or locals of a frame, as table rows `data-n`; `pending` hides the values until a flight lands. */
export function varTable(
  table: HTMLElement,
  vars: { name: string; value: ValueView }[],
  none: string,
  pending = false,
): void {
  table.replaceChildren();
  if (!vars.length) {
    table.append(el('caption', 'empty', none));
    return;
  }
  vars.forEach((v, n) => {
    const row = el('tr');
    row.dataset.name = v.name;
    row.dataset.n = String(n);
    const val = valueEl(v.value);
    if (pending) val.classList.add('pending');
    row.append(el('td', 'n', v.name), el('td', undefined, val));
    table.append(row);
  });
}

export function cardEl(o: ObjectView): HTMLElement {
  const card = el('div', 'card', el('div', 'head', el('span', 'tag', `#${o.tag}`), el('span', 'ty', o.type)));
  card.dataset.tag = String(o.tag);
  if (o.str !== undefined) card.append(el('div', 'val r', el('span', 'x', JSON.stringify(o.str))));
  const rows = o.fields.filter((f) => o.str === undefined || f.name !== 'Length');
  if (o.elems) rows.splice(0, rows.length, ...o.fields);
  if (rows.length) {
    const table = el('table');
    for (const f of rows) {
      const row = el('tr', undefined, el('td', 'n', f.name), el('td', undefined, valueEl(f.value)));
      row.dataset.field = f.name;
      table.append(row);
    }
    card.append(table);
  }
  if (o.elems) {
    const list = el('div', 'elems');
    o.elems.forEach((e, i) => {
      const cell = el('span', kind(e), el('small', undefined, String(i)), e.text);
      cell.dataset.i = String(i);
      list.append(cell);
    });
    if (o.length! > o.elems.length) list.append(el('span', 'muted', `… ${o.length! - o.elems.length} more`));
    card.append(list);
  }
  return card;
}

/** The parts of the page that the stage draws into. */
export interface StageParts {
  stack: HTMLElement;
  args: HTMLElement;
  locals: HTMLElement;
  cards: HTMLElement;
  breadcrumb: HTMLElement;
  /** The operation area: slots for the operands, the formula and the notes of checks. */
  formula: HTMLElement;
  title: HTMLElement;
  pseudo: HTMLElement;
  text: HTMLElement;
}

/** Draws the state after a step. `frame` is null once the program has ended. */
export function drawFrame(p: StageParts, frame: FrameView | null, objects: ObjectView[]): void {
  p.stack.replaceChildren();
  p.formula.replaceChildren();
  if (!frame) {
    drawCards(p, []);
    varTable(p.args, [], 'none');
    varTable(p.locals, [], 'none');
    p.breadcrumb.replaceChildren();
    p.stack.append(el('li', 'empty', 'empty'));
    return;
  }
  if (frame.stack.length)
    frame.stack.forEach((v, i) => p.stack.append(stackItem(v, i, i === frame.stack.length - 1)));
  else p.stack.append(el('li', 'empty', 'empty'));
  varTable(p.args, frame.args, 'none');
  varTable(p.locals, frame.locals, 'none');
  p.breadcrumb.replaceChildren();
  frame.calls.forEach((c, i) => {
    if (i) p.breadcrumb.append(' › ');
    p.breadcrumb.append(i === frame.calls.length - 1 ? el('b', undefined, c) : c);
  });
  drawCards(p, objects);
}

/** The transient cards; the tags in `unborn` stay hidden until an `alloc` effect shows them. */
export function drawCards(
  p: StageParts,
  objects: ObjectView[],
  unborn: ReadonlySet<number> = new Set(),
): void {
  p.cards.replaceChildren();
  for (const o of objects) {
    const card = cardEl(o);
    if (unborn.has(o.tag)) card.classList.add('unborn');
    p.cards.append(card);
  }
  if (!objects.length) p.cards.append(el('span', 'empty', 'no object touched'));
}

/** The strip says what the instruction that runs next does. */
export function drawStrip(
  p: StageParts,
  text: OpText | null,
  message?: { text: string; error: boolean },
): void {
  p.text.classList.toggle('error', !!message?.error);
  if (message) {
    p.title.textContent = message.error ? 'Stopped' : 'Done';
    p.pseudo.textContent = '';
    p.text.textContent = message.text;
    return;
  }
  p.title.textContent = text?.title ?? '';
  p.pseudo.textContent = text?.pseudo ?? '';
  p.text.textContent = text?.explanation ?? '';
}

export { textOf };
