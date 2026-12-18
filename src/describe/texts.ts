import { Op } from '../exec/opcodes.ts';

/** What the strip says of an instruction: a title, an explanation and pseudo-code. */
export interface OpText {
  title: string;
  explanation: string;
  pseudo: string;
}

const TEXTS = new Map<number, OpText>();
const add = (op: number, title: string, explanation: string, pseudo: string): void => {
  TEXTS.set(op, { title, explanation, pseudo });
};

/** The text of a canonical opcode (the value of `Op`, which is what the decoder keeps). */
export const textOf = (op: number): OpText =>
  TEXTS.get(op) ?? {
    title: 'Instruction',
    explanation: 'An instruction the viewer has no text for.',
    pseudo: '',
  };

/** The canonical opcodes that have a text. */
export const textedOps = (): number[] => [...TEXTS.keys()];

// ---- Plain instructions ----------------------------------------------------------------------------------------

add(
  Op.Nop,
  'Do nothing',
  'Does nothing. Compilers leave it where a debugger can put a breakpoint.',
  '/* nothing */',
);
add(
  Op.Break,
  'Break',
  'Tells a debugger to stop here. With no debugger attached it does nothing.',
  'debugger.break()',
);
add(Op.Ldnull, 'Load null', 'Pushes the null reference.', 'push(null)');
add(
  Op.Ldc4,
  'Load a 32-bit constant',
  'Pushes an int32 constant that is part of the instruction.',
  'push(constant)',
);
add(
  Op.Ldc8,
  'Load a 64-bit constant',
  'Pushes an int64 constant that is part of the instruction.',
  'push(constant)',
);
add(
  Op.Ldc_r4,
  'Load a float32 constant',
  'Pushes a 32-bit floating-point constant. On the stack it is just F.',
  'push(constant)',
);
add(
  Op.Ldc_r8,
  'Load a float64 constant',
  'Pushes a 64-bit floating-point constant. On the stack it is just F.',
  'push(constant)',
);
add(
  Op.Ldstr,
  'Load a string',
  'Pushes a reference to the string literal. All uses of the same literal share one string object.',
  'push(intern("text"))',
);
add(Op.Dup, 'Duplicate', 'Copies the value on top of the stack and pushes the copy.', 'push(peek())');
add(Op.Pop, 'Pop', 'Removes the value on top of the stack and throws it away.', 'pop()');
add(
  Op.Jmp,
  'Jump to a method',
  'Transfers control to another method with the same arguments. The viewer does not run it.',
  'goto method(args)',
);
add(
  Op.Call,
  'Call',
  'Pops the arguments and calls the method. Its result, if it has one, is pushed when it returns.',
  'result = method(args)',
);
add(
  Op.Callvirt,
  'Call a virtual method',
  "Pops the arguments, finds the method that the object's own type provides, and calls it. A null receiver throws.",
  'result = this.type.lookup(method)(args)',
);
add(
  Op.Calli,
  'Call through a pointer',
  'Pops a function pointer and the arguments, and calls the method that the pointer stands for.',
  'result = (*ptr)(args)',
);
add(
  Op.Ret,
  'Return',
  "Leaves the method. The value on top of the stack, if the method returns one, goes to the caller's stack.",
  'return value',
);
add(
  Op.Switch,
  'Switch',
  'Pops an index. A value below the number of targets jumps to that target; any other falls through.',
  'if (index < n) goto targets[index]',
);
add(
  Op.Throw,
  'Throw',
  'Pops an exception object and throws it: the runtime looks for a handler, and runs the finally blocks on the way.',
  'throw exception',
);
add(
  Op.Rethrow,
  'Rethrow',
  'Throws again the exception that the catch block around it is handling, keeping its origin.',
  'throw current',
);
add(
  Op.Endfinally,
  'End of finally',
  'Ends a finally or fault block. Control goes on to the next block, to the target of the leave, or on with the unwinding.',
  'end finally',
);
add(
  Op.Endfilter,
  'End of filter',
  'Ends a filter. The int32 on the stack says whether this handler takes the exception.',
  'accept = pop()',
);
add(
  Op.Leave,
  'Leave',
  'Leaves a try or catch block, emptying the stack. The finally blocks that the jump leaves run first.',
  'run finally blocks; goto target',
);
add(Op.Ldtoken, 'Load a token', 'Pushes the runtime handle of a type, method or field.', 'push(handle)');
add(
  Op.Ldftn,
  'Load a function pointer',
  'Pushes a pointer to a method, for delegates and calli.',
  'push(&method)',
);
add(
  Op.Ldvirtftn,
  'Load a virtual function pointer',
  'Pops an object and pushes a pointer to the method that its type provides.',
  'push(&obj.type.lookup(method))',
);
add(Op.Sizeof, 'Size of a type', 'Pushes the size in bytes of a value type.', 'push(sizeof(T))');
add(
  Op.Localloc,
  'Allocate on the stack',
  'Pops a size and reserves that many zeroed bytes in the frame. Pushes the address of the block.',
  'push(stackalloc(size))',
);
add(
  Op.Cpblk,
  'Copy a block',
  'Pops a size, a source and a destination address, and copies the bytes.',
  'memcpy(dst, src, size)',
);
add(
  Op.Initblk,
  'Fill a block',
  'Pops a size, a byte value and an address, and fills the bytes with the value.',
  'memset(addr, value, size)',
);
add(
  Op.Arglist,
  'Argument list',
  'Pushes a handle to the variable arguments of the method. The viewer does not run it.',
  'push(arglist)',
);
add(
  Op.Mkrefany,
  'Make a typed reference',
  'Packs an address and a type into a typed reference. The viewer does not run it.',
  'push(typedref(addr, T))',
);
add(
  Op.Refanyval,
  'Value of a typed reference',
  'Takes the address out of a typed reference. The viewer does not run it.',
  'push(ref.addr)',
);
add(
  Op.Refanytype,
  'Type of a typed reference',
  'Takes the type out of a typed reference. The viewer does not run it.',
  'push(ref.type)',
);

// ---- Arguments and locals ---------------------------------------------------------------------------------------

add(
  Op.Ldarg,
  'Load an argument',
  'Copies an argument of the method onto the stack. The argument keeps its value.',
  'push(arg[n])',
);
add(
  Op.Ldarga,
  'Load an argument address',
  'Pushes a managed pointer to an argument, so that code can read or write it later.',
  'push(&arg[n])',
);
add(Op.Starg, 'Store into an argument', 'Pops the top of the stack into an argument.', 'arg[n] = pop()');
add(
  Op.Ldloc,
  'Load a local',
  'Copies a local variable onto the stack. The local keeps its value.',
  'push(local[n])',
);
add(Op.Ldloca, 'Load a local address', 'Pushes a managed pointer to a local variable.', 'push(&local[n])');
add(Op.Stloc, 'Store into a local', 'Pops the top of the stack into a local variable.', 'local[n] = pop()');

// ---- Arithmetic --------------------------------------------------------------------------------------------------

const binary = (op: number, title: string, what: string, pseudo: string): void =>
  add(
    op,
    title,
    `Pops two values, ${what}, and pushes the result. Both operands must have the same stack type.`,
    pseudo,
  );
binary(Op.Add, 'Add', 'adds them (wrapping on overflow)', 'push(a + b)');
binary(Op.Sub, 'Subtract', 'subtracts the second from the first (wrapping on overflow)', 'push(a - b)');
binary(Op.Mul, 'Multiply', 'multiplies them (wrapping on overflow)', 'push(a * b)');
binary(
  Op.Div,
  'Divide',
  'divides the first by the second as signed numbers, rounding toward zero; dividing an integer by zero throws',
  'push(a / b)',
);
binary(
  Op.DivUn,
  'Divide, unsigned',
  'divides the first by the second as unsigned numbers; zero throws',
  'push(a /u b)',
);
binary(
  Op.Rem,
  'Remainder',
  'takes the remainder of a signed division; the result has the sign of the first; zero throws',
  'push(a % b)',
);
binary(
  Op.RemUn,
  'Remainder, unsigned',
  'takes the remainder of an unsigned division; zero throws',
  'push(a %u b)',
);
binary(Op.And, 'And', 'combines them bit by bit with AND', 'push(a & b)');
binary(Op.Or, 'Or', 'combines them bit by bit with OR', 'push(a | b)');
binary(Op.Xor, 'Exclusive or', 'combines them bit by bit with XOR', 'push(a ^ b)');
add(
  Op.Shl,
  'Shift left',
  'Pops a shift amount and a value, and shifts the value left, filling with zeros.',
  'push(value << amount)',
);
add(
  Op.Shr,
  'Shift right',
  'Pops a shift amount and a value, and shifts the value right, copying the sign bit.',
  'push(value >> amount)',
);
add(
  Op.ShrUn,
  'Shift right, unsigned',
  'Pops a shift amount and a value, and shifts the value right, filling with zeros.',
  'push(value >>> amount)',
);
add(Op.Neg, 'Negate', 'Pops a value and pushes its negative.', 'push(-a)');
add(Op.Not, 'Bitwise not', 'Pops a value and pushes it with every bit flipped.', 'push(~a)');
add(
  Op.AddOvf,
  'Add, checked',
  'Adds two signed numbers; if the result does not fit, throws OverflowException.',
  'push(checked(a + b))',
);
add(
  Op.AddOvfUn,
  'Add, checked unsigned',
  'Adds two unsigned numbers; if the result does not fit, throws OverflowException.',
  'push(checked(a +u b))',
);
add(
  Op.SubOvf,
  'Subtract, checked',
  'Subtracts two signed numbers; if the result does not fit, throws OverflowException.',
  'push(checked(a - b))',
);
add(
  Op.SubOvfUn,
  'Subtract, checked unsigned',
  'Subtracts two unsigned numbers; if the result does not fit, throws OverflowException.',
  'push(checked(a -u b))',
);
add(
  Op.MulOvf,
  'Multiply, checked',
  'Multiplies two signed numbers; if the result does not fit, throws OverflowException.',
  'push(checked(a * b))',
);
add(
  Op.MulOvfUn,
  'Multiply, checked unsigned',
  'Multiplies two unsigned numbers; if the result does not fit, throws OverflowException.',
  'push(checked(a *u b))',
);
add(
  Op.Ckfinite,
  'Check finite',
  'Looks at the floating-point value on top: NaN or an infinity throws ArithmeticException; otherwise it stays.',
  'if (!isFinite(a)) throw',
);
add(
  Op.Ceq,
  'Compare equal',
  'Pops two values and pushes 1 if they are equal, otherwise 0.',
  'push(a == b ? 1 : 0)',
);
add(
  Op.Cgt,
  'Compare greater',
  'Pops two values and pushes 1 if the first is greater (signed), otherwise 0.',
  'push(a > b ? 1 : 0)',
);
add(
  Op.CgtUn,
  'Compare greater, unsigned',
  'Pops two values and pushes 1 if the first is greater as unsigned numbers (or either float is NaN), otherwise 0.',
  'push(a >u b ? 1 : 0)',
);
add(
  Op.Clt,
  'Compare less',
  'Pops two values and pushes 1 if the first is smaller (signed), otherwise 0.',
  'push(a < b ? 1 : 0)',
);
add(
  Op.CltUn,
  'Compare less, unsigned',
  'Pops two values and pushes 1 if the first is smaller as unsigned numbers (or either float is NaN), otherwise 0.',
  'push(a <u b ? 1 : 0)',
);

// ---- Conversions -------------------------------------------------------------------------------------------------

const conv = (op: number, name: string, to: string, how: string, pseudo: string): void =>
  add(op, `Convert to ${name}`, `Pops a number and pushes it as ${to}. ${how}`, pseudo);
const CUT = 'Bits that do not fit are cut off; the narrow result is then extended to 32 bits';
conv(Op.ConvI1, 'int8', 'a signed 8-bit value', `${CUT}, keeping the sign.`, 'push((int8)a)');
conv(Op.ConvI2, 'int16', 'a signed 16-bit value', `${CUT}, keeping the sign.`, 'push((int16)a)');
conv(Op.ConvU1, 'uint8', 'an unsigned 8-bit value', `${CUT}, with zeros.`, 'push((uint8)a)');
conv(Op.ConvU2, 'uint16', 'an unsigned 16-bit value', `${CUT}, with zeros.`, 'push((uint16)a)');
conv(
  Op.ConvI4,
  'int32',
  'a 32-bit integer',
  'A 64-bit value loses its upper half; a float is truncated toward zero.',
  'push((int32)a)',
);
conv(
  Op.ConvU4,
  'uint32',
  'an unsigned 32-bit integer',
  'A 64-bit value loses its upper half; a float is truncated toward zero.',
  'push((uint32)a)',
);
conv(
  Op.ConvI8,
  'int64',
  'a 64-bit integer',
  'A 32-bit value is sign-extended; a float is truncated toward zero.',
  'push((int64)a)',
);
conv(
  Op.ConvU8,
  'uint64',
  'an unsigned 64-bit integer',
  'A 32-bit value is zero-extended; a float is truncated toward zero.',
  'push((uint64)a)',
);
conv(
  Op.ConvI,
  'native int',
  'a native integer',
  'A 32-bit value is sign-extended to the size of a pointer.',
  'push((nint)a)',
);
conv(
  Op.ConvU,
  'native uint',
  'an unsigned native integer',
  'A 32-bit value is zero-extended to the size of a pointer.',
  'push((nuint)a)',
);
conv(Op.ConvR4, 'float32', 'a 32-bit float', 'It is rounded to the nearest float32.', 'push((float32)a)');
conv(Op.ConvR8, 'float64', 'a 64-bit float', 'Every int32 and float32 fits exactly.', 'push((float64)a)');
conv(Op.ConvRUn, 'float', 'a float', 'The integer is read as unsigned first.', 'push((float)(unsigned)a)');
const ovf = (op: number, name: string, un: boolean): void =>
  add(
    op,
    `Convert to ${name}, checked${un ? ', from unsigned' : ''}`,
    `Pops a number${un ? ' read as unsigned' : ''} and pushes it as ${name}. If the value does not fit, throws OverflowException.`,
    `push(checked((${name})a))`,
  );
[
  [Op.ConvOvfI1, 'int8'],
  [Op.ConvOvfI2, 'int16'],
  [Op.ConvOvfI4, 'int32'],
  [Op.ConvOvfI8, 'int64'],
  [Op.ConvOvfU1, 'uint8'],
  [Op.ConvOvfU2, 'uint16'],
  [Op.ConvOvfU4, 'uint32'],
  [Op.ConvOvfU8, 'uint64'],
  [Op.ConvOvfI, 'native int'],
  [Op.ConvOvfU, 'native uint'],
].forEach(([op, name]) => ovf(op as number, name as string, false));
[
  [Op.ConvOvfI1Un, 'int8'],
  [Op.ConvOvfI2Un, 'int16'],
  [Op.ConvOvfI4Un, 'int32'],
  [Op.ConvOvfI8Un, 'int64'],
  [Op.ConvOvfU1Un, 'uint8'],
  [Op.ConvOvfU2Un, 'uint16'],
  [Op.ConvOvfU4Un, 'uint32'],
  [Op.ConvOvfU8Un, 'uint64'],
  [Op.ConvOvfIUn, 'native int'],
  [Op.ConvOvfUUn, 'native uint'],
].forEach(([op, name]) => ovf(op as number, name as string, true));

// ---- Branches ----------------------------------------------------------------------------------------------------

add(Op.Br, 'Branch', 'Jumps to the target instruction.', 'goto target');
add(Op.Brfalse, 'Branch if false', 'Pops a value; jumps if it is zero or null.', 'if (!a) goto target');
add(Op.Brtrue, 'Branch if true', 'Pops a value; jumps if it is not zero and not null.', 'if (a) goto target');
const cmp = (op: number, name: string, sym: string, note = ''): void =>
  add(
    op,
    `Branch if ${name}`,
    `Pops two values; jumps if the first is ${name}${note}.`,
    `if (a ${sym} b) goto target`,
  );
cmp(Op.Beq, 'equal', '==');
cmp(Op.Bge, 'greater or equal', '>=');
cmp(Op.Bgt, 'greater', '>');
cmp(Op.Ble, 'less or equal', '<=');
cmp(Op.Blt, 'less', '<');
cmp(Op.BneUn, 'not equal', '!=', ' (or either float is NaN)');
cmp(Op.BgeUn, 'greater or equal, unsigned', '>=u', ' (or either float is NaN)');
cmp(Op.BgtUn, 'greater, unsigned', '>u', ' (or either float is NaN)');
cmp(Op.BleUn, 'less or equal, unsigned', '<=u', ' (or either float is NaN)');
cmp(Op.BltUn, 'less, unsigned', '<u', ' (or either float is NaN)');

// ---- Memory through addresses ------------------------------------------------------------------------------------

const ind = (op: number, name: string, kind: string, pseudo: string): void =>
  add(op, `Load ${name} through an address`, `Pops an address and pushes the ${kind} stored there.`, pseudo);
ind(Op.LdindI1, 'int8', 'signed 8-bit value, sign-extended to int32', 'push(*(int8*)addr)');
ind(Op.LdindU1, 'uint8', 'unsigned 8-bit value, zero-extended to int32', 'push(*(uint8*)addr)');
ind(Op.LdindI2, 'int16', 'signed 16-bit value, sign-extended to int32', 'push(*(int16*)addr)');
ind(Op.LdindU2, 'uint16', 'unsigned 16-bit value, zero-extended to int32', 'push(*(uint16*)addr)');
ind(Op.LdindI4, 'int32', '32-bit integer', 'push(*(int32*)addr)');
ind(Op.LdindU4, 'uint32', 'unsigned 32-bit integer', 'push(*(uint32*)addr)');
ind(Op.LdindI8, 'int64', '64-bit integer', 'push(*(int64*)addr)');
ind(Op.LdindI, 'native int', 'native integer', 'push(*(nint*)addr)');
ind(Op.LdindR4, 'float32', '32-bit float', 'push(*(float32*)addr)');
ind(Op.LdindR8, 'float64', '64-bit float', 'push(*(float64*)addr)');
ind(Op.LdindRef, 'reference', 'object reference', 'push(*(object*)addr)');
const stind = (op: number, name: string, pseudo: string): void =>
  add(
    op,
    `Store ${name} through an address`,
    `Pops a value and an address, and stores the value as ${name} at the address.`,
    pseudo,
  );
stind(Op.StindRef, 'a reference', '*(object*)addr = value');
stind(Op.StindI1, 'an 8-bit value', '*(int8*)addr = value');
stind(Op.StindI2, 'a 16-bit value', '*(int16*)addr = value');
stind(Op.StindI4, 'a 32-bit value', '*(int32*)addr = value');
stind(Op.StindI8, 'a 64-bit value', '*(int64*)addr = value');
stind(Op.StindR4, 'a float32', '*(float32*)addr = value');
stind(Op.StindR8, 'a float64', '*(float64*)addr = value');
stind(Op.StindI, 'a native integer', '*(nint*)addr = value');
add(
  Op.Ldobj,
  'Load a value',
  'Pops an address and pushes a copy of the value of the named type stored there.',
  'push(*(T*)addr)',
);
add(
  Op.Stobj,
  'Store a value',
  'Pops a value and an address, and copies the value to the address.',
  '*(T*)addr = value',
);
add(
  Op.Cpobj,
  'Copy a value',
  'Pops a source and a destination address, and copies one value of the named type between them.',
  '*(T*)dst = *(T*)src',
);
add(
  Op.Initobj,
  'Zero a value',
  'Pops an address and fills a value of the named type there with zeros.',
  '*(T*)addr = default',
);

// ---- Fields ------------------------------------------------------------------------------------------------------

add(
  Op.Ldfld,
  'Load a field',
  'Pops an object (or a struct, or an address) and pushes the value of its field. A null object throws.',
  'push(obj.field)',
);
add(
  Op.Ldflda,
  'Load a field address',
  'Pops an object or an address and pushes a managed pointer to its field.',
  'push(&obj.field)',
);
add(
  Op.Stfld,
  'Store a field',
  'Pops a value and an object (or an address), and stores the value into the field. A null object throws.',
  'obj.field = value',
);
add(
  Op.Ldsfld,
  'Load a static field',
  'Pushes the value of a static field. The first use of a type runs its static constructor.',
  'push(Type.field)',
);
add(
  Op.Ldsflda,
  'Load a static field address',
  'Pushes a managed pointer to a static field.',
  'push(&Type.field)',
);
add(
  Op.Stsfld,
  'Store a static field',
  'Pops a value into a static field. The first use of a type runs its static constructor.',
  'Type.field = value',
);

// ---- Objects, arrays, boxing and casts ---------------------------------------------------------------------------

add(
  Op.Newobj,
  'New object',
  'Allocates an object (or makes a struct in place), then calls its constructor with the arguments. The new object is what the instruction leaves on the stack.',
  'obj = new T(args)',
);
add(
  Op.Newarr,
  'New array',
  'Pops a length and pushes a new array of that many zeroed elements. A negative length throws.',
  'push(new T[length])',
);
add(
  Op.Ldlen,
  'Array length',
  'Pops an array and pushes its length. A null array throws.',
  'push(array.Length)',
);
add(
  Op.Box,
  'Box',
  "Pops a value type's value, copies it into a new object on the heap, and pushes a reference to that object.",
  'push(new Box(value))',
);
add(
  Op.Unbox,
  'Unbox to an address',
  'Pops a boxed object, checks its type, and pushes a pointer to the value inside it.',
  'push(&box.value)',
);
add(
  Op.UnboxAny,
  'Unbox',
  'Pops a boxed object, checks its type, and pushes a copy of the value inside it. For a reference type it is a cast.',
  'push((T)obj)',
);
add(
  Op.Castclass,
  'Cast',
  'Checks that the object on top can be used as the named type, walking its parents and interfaces. If not, throws InvalidCastException; null always passes.',
  'if (!(obj is T)) throw',
);
add(
  Op.Isinst,
  'Type test',
  'Pops an object and pushes it again if it can be used as the named type; otherwise pushes null.',
  'push(obj is T ? obj : null)',
);
const ld = (op: number, name: string): void =>
  add(
    op,
    `Load a ${name} element`,
    `Pops an index and an array, checks the index against the length, and pushes the ${name} element. A null array or a bad index throws.`,
    'push(array[index])',
  );
ld(Op.LdelemI1, 'int8');
ld(Op.LdelemU1, 'uint8');
ld(Op.LdelemI2, 'int16');
ld(Op.LdelemU2, 'uint16');
ld(Op.LdelemI4, 'int32');
ld(Op.LdelemU4, 'uint32');
ld(Op.LdelemI8, 'int64');
ld(Op.LdelemI, 'native int');
ld(Op.LdelemR4, 'float32');
ld(Op.LdelemR8, 'float64');
ld(Op.LdelemRef, 'reference');
ld(Op.Ldelem, 'typed');
const st = (op: number, name: string): void =>
  add(
    op,
    `Store a ${name} element`,
    `Pops a value, an index and an array, checks the index against the length, and stores the value as a ${name} element.`,
    'array[index] = value',
  );
st(Op.StelemI, 'native int');
st(Op.StelemI1, 'int8');
st(Op.StelemI2, 'int16');
st(Op.StelemI4, 'int32');
st(Op.StelemI8, 'int64');
st(Op.StelemR4, 'float32');
st(Op.StelemR8, 'float64');
st(Op.StelemRef, 'reference');
st(Op.Stelem, 'typed');
add(
  Op.Ldelema,
  'Load an element address',
  'Pops an index and an array, checks the index, and pushes a managed pointer to the element.',
  'push(&array[index])',
);
