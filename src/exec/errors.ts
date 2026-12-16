/**
 * The run stopped on something the interpreter cannot (yet) do, or a managed exception that nothing handles.
 * `unsupported` names the missing feature; `exception` carries the type name of the exception.
 */
export class ExecError extends Error {
  readonly kind: 'unsupported' | 'exception' | 'internal';
  readonly exceptionType: string | null;
  constructor(kind: ExecError['kind'], message: string, exceptionType: string | null = null) {
    super(message);
    this.name = 'ExecError';
    this.kind = kind;
    this.exceptionType = exceptionType;
  }
}
