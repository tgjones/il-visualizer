export type ClrErrorCode =
  | 'BadImage'
  | 'NativeLauncher'
  | 'NoEntryPoint'
  | 'NetFramework'
  | 'MixedMode'
  | 'MissingDependency'
  | 'TypeLoad';

/** An input that cannot be loaded or run. The message says what is wrong and what to do. */
export class ClrError extends Error {
  readonly code: ClrErrorCode;
  constructor(code: ClrErrorCode, message: string) {
    super(message);
    this.name = 'ClrError';
    this.code = code;
  }
}
