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
  }

  /** Shows method `id` (its listing is given the first time) with instruction `pc` marked; -1 marks none. */
  show(id: number, listing: ListingView[] | undefined, pc: number): void {
    let model = this.models.get(id);
    if (!model && listing) {
      model = monaco.editor.createModel(listingText(listing), LANGUAGE);
      this.models.set(id, model);
    }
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

  /** Forgets every method: a new program has its own ids. */
  clear(): void {
    this.marks.clear();
    this.editor.setModel(null);
    for (const m of this.models.values()) m.dispose();
    this.models.clear();
  }

  /** The marked line, for tests. */
  get markedLine(): number | undefined {
    return this.marks.getRanges()[0]?.startLineNumber;
  }
}
