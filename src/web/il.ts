// The IL pane: a generated IL text per method, with a line for each instruction, and the current one marked.
import * as monaco from 'monaco-editor/editor/editor.api.js';
import type { ListingView } from '../engine/index.ts';

export const LANGUAGE = 'il';

monaco.languages.register({ id: LANGUAGE });
monaco.languages.setMonarchTokensProvider(LANGUAGE, {
  tokenizer: {
    root: [
      [/^IL_[0-9a-f]+/, 'comment'],
      [/"(?:[^"\\]|\\.)*"/, 'string'],
      [/\b(?:IL_[0-9a-f]+)\b/, 'number.hex'],
      [/\b-?\d+(?:\.\d+)?\b/, 'number'],
      [/^\s*[a-z][a-z0-9_.]*/, 'keyword'],
      [/\[[^\]]*\]/, 'type'],
    ],
  },
});

/** The column where the operand starts in a line of `listingText`: `IL_xxxx`, two spaces, the opcode padded to 12, a space. */
const OPERAND_COLUMN = 4 + 4 + 2 + 12 + 1 + 1;

/** Text of a listing; line `i + 1` is instruction `i`. */
export const listingText = (l: ListingView[]): string =>
  l
    .map((x) => `IL_${x.il.toString(16).padStart(4, '0')}  ${x.op.padEnd(12)} ${x.operand}`.trimEnd())
    .join('\n');

/** A read-only editor of IL that follows the instruction that runs next. */
export class ILPane {
  private readonly editor: monaco.editor.IStandaloneCodeEditor;
  private readonly marks: monaco.editor.IEditorDecorationsCollection;
  private readonly models = new Map<number, monaco.editor.ITextModel>();
  private readonly flashes: monaco.editor.IEditorDecorationsCollection;
  private readonly host: HTMLElement;
  private shownId = -1;
  private readonly lists = new Map<number, ListingView[]>();
  private pc = -1;

  constructor(host: HTMLElement) {
    this.editor = monaco.editor.create(host, {
      readOnly: true,
      automaticLayout: true,
      theme: 'vs-dark',
      language: LANGUAGE,
      minimap: { enabled: false },
      glyphMargin: true,
      lineNumbers: 'off',
      scrollBeyondLastLine: false,
      renderLineHighlight: 'none',
      fontSize: 13,
      domReadOnly: true,
      contextmenu: false,
    });
    this.marks = this.editor.createDecorationsCollection();
    this.flashes = this.editor.createDecorationsCollection();
    this.host = host;
  }

  /** Shows method `id` (its listing is given the first time) with instruction `pc` marked; -1 marks none. */
  show(id: number, listing: ListingView[] | undefined, pc: number): void {
    let model = this.models.get(id);
    if (!model && listing) {
      model = monaco.editor.createModel(listingText(listing), LANGUAGE);
      this.models.set(id, model);
      this.lists.set(id, listing);
    }
    this.shownId = id;
    this.pc = pc;
    this.flashes.clear();
    if (model && this.editor.getModel() !== model) this.editor.setModel(model);
    if (pc < 0) return void this.marks.clear();
    const line = pc + 1;
    this.marks.set([
      {
        range: new monaco.Range(line, 1, line, 1),
        options: { isWholeLine: true, className: 'il-current', glyphMarginClassName: 'il-glyph' },
      },
    ]);
    this.editor.revealLineInCenterIfOutsideViewport(line);
  }

  /** Marks the line of the instruction at IL offset `il` of the method on show as a jump target; false when it has none. */
  flash(il: number | null): boolean {
    this.flashes.clear();
    if (il === null) return true;
    const line = (this.lists.get(this.shownId)?.findIndex((x) => x.il === il) ?? -1) + 1;
    if (line <= 0) return false;
    this.flashes.set([
      { range: new monaco.Range(line, 1, line, 1), options: { isWholeLine: true, className: 'il-target' } },
    ]);
    this.editor.revealLineInCenterIfOutsideViewport(line);
    return true;
  }

  /** Where the operand of the instruction on show is on the screen, for the flight of an immediate; null if unseen. */
  operandRect(): DOMRect | null {
    if (this.pc < 0) return null;
    const pos = this.editor.getScrolledVisiblePosition({ lineNumber: this.pc + 1, column: OPERAND_COLUMN });
    if (!pos) return null;
    const box = this.host.getBoundingClientRect();
    return new DOMRect(box.left + pos.left, box.top + pos.top, 40, pos.height);
  }

  /** Forgets every method: a new program has its own ids. */
  clear(): void {
    this.marks.clear();
    this.flashes.clear();
    this.lists.clear();
    this.shownId = -1;
    this.pc = -1;
    this.editor.setModel(null);
    for (const m of this.models.values()) m.dispose();
    this.models.clear();
  }

  /** The marked line, for tests. */
  get markedLine(): number | undefined {
    return this.marks.getRanges()[0]?.startLineNumber;
  }
}
