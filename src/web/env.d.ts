/// <reference types="vite/client" />
declare module 'monaco-editor/editor/editor.worker.js?worker' {
  const W: new () => Worker;
  export default W;
}
// The slim Monaco entry points ship without their own type declarations: reuse the ones of the package root.
declare module 'monaco-editor/editor/editor.api.js' {
  export * from 'monaco-editor';
}
