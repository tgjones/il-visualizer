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

/**
 * A managed exception on its way from TypeScript code (the runtime or a native method) to the interpreter loop, which
 * starts the two passes for it. It is not an `Error`: it never leaves the interpreter, except from `invoke`, which
 * reports it to the host as an `ExecError`.
 */
export class Thrown {
  readonly exception: number;
  constructor(exception: number) {
    this.exception = exception;
  }
}
