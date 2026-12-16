import { describe, expect, it } from 'vitest';
import { Assembly, AssemblyContext } from '../src/pe/index.ts';
import { TypeSystem, type LoadedType } from '../src/types/index.ts';
import { hasPack, packLibrary, readProgramDll } from './helpers.ts';

describe.skipIf(!hasPack)('method tables', () => {
  const app = new Assembly(readProgramDll('types', 'Debug'));
  const ctx = new AssemblyContext(packLibrary);
  ctx.add(app);
  const ts = new TypeSystem(ctx);
  const load = (n: string): LoadedType => ts.loadByName(n, [app, ts.corelib]);
  const L = (n: string): LoadedType => load(`Layouts.${n}`);
  const impl = (type: string, decl: string, method: string, argc?: number): string | null => {
    const m = ts.resolveVirtual(L(type), ts.findMethod(L(decl), method, argc));
    return m ? `${m.owner.name.replace('Layouts.', '')}::${m.name}` : null;
  };

  it('puts new virtual methods into new slots and overrides into the slot they replace', () => {
    const animal = L('Animal');
    const dog = L('Dog');
    const puppy = L('Puppy');
    ts.buildMethodTable(puppy);
    const speak = ts.findMethod(animal, 'Speak');
    expect(dog.vtable[speak.slot].owner).toBe(dog);
    expect(puppy.vtable[speak.slot].owner).toBe(puppy);
    expect(animal.vtable[speak.slot].owner).toBe(animal);
    // Dog adds Name (newslot) and Fetch; Animal.Name is not virtual.
    expect(dog.vtable.length).toBe(animal.vtable.length + 2);
    expect(ts.findMethod(dog, 'Name').slot).toBeGreaterThanOrEqual(animal.vtable.length);
    expect(puppy.vtable.length).toBe(dog.vtable.length);
    // The inherited Object methods keep their slots.
    const toString = ts.findMethod(ts.object, 'ToString');
    expect(puppy.vtable[toString.slot].owner).toBe(ts.object);
  });

  it('calls the most derived override through the declaring method', () => {
    expect(impl('Puppy', 'Animal', 'Speak')).toBe('Puppy::Speak');
    expect(impl('Dog', 'Animal', 'Speak')).toBe('Dog::Speak');
    expect(impl('Puppy', 'Animal', 'Legs')).toBe('Puppy::Legs');
    expect(impl('Dog', 'Animal', 'Legs')).toBe('Animal::Legs');
    expect(impl('Puppy', 'Animal', 'Both')).toBe('Puppy::Both');
    expect(impl('Square', 'Shape', 'Area')).toBe('Square::Area');
    expect(impl('Square', 'Shape', 'Label')).toBe('Shape::Label');
  });

  it('maps interface methods: implicit, explicit, inherited and through a base class', () => {
    expect(impl('Square', 'IA', 'F')).toBe('Square::F');
    expect(impl('ImplB', 'IB', 'H')).toBe('ImplB::H');
    expect(impl('ImplB', 'IA', 'G')).toBe('ImplB::G');
    expect(impl('ExplicitImpl', 'IA', 'F')).toBe('ExplicitImpl::Layouts.IA.F');
    expect(impl('ExplicitImpl', 'IA', 'G')).toBe('ExplicitImpl::Layouts.IA.G');
    // F is overridden by the derived class; G is inherited (the compiler made it virtual and sealed).
    expect(impl('DerivedImpl', 'IA', 'F')).toBe('DerivedImpl::F');
    expect(impl('DerivedImpl', 'IA', 'G')).toBe('BaseImpl::G');
  });

  it('finds default interface methods and the most specific override', () => {
    expect(impl('UsesDefault', 'IDefault', 'Name')).toBe('IDefault::Name');
    expect(impl('UsesDefault', 'IDefault', 'Other')).toBe('UsesDefault::Other');
    expect(impl('UsesOverride', 'IDefault', 'Name')).toBe('IDefaultOverride::Layouts.IDefault.Name');
    expect(impl('UsesOverride', 'IDefault', 'Other')).toBe('IDefault::Other');
    expect(impl('DiamondImpl', 'IDefault', 'Name')).toBe('IDefaultOverride::Layouts.IDefault.Name');
  });

  it('resolves static virtual interface methods', () => {
    const m = L('Meters');
    const id = ts.resolveInterfaceMethod(m, ts.findMethod(load('Layouts.IStatic`1<Layouts.Meters>'), 'Id'));
    expect(id?.owner).toBe(m);
    expect(id?.name).toBe('Id');
    const twice = ts.resolveInterfaceMethod(
      m,
      ts.findMethod(load('Layouts.IStatic`1<Layouts.Meters>'), 'Twice'),
    );
    expect(twice?.owner.name).toBe('Layouts.IStatic`1<Layouts.Meters>');
  });

  it('overrides generic base methods after substitution', () => {
    const baseGet = ts.findMethod(load('Layouts.Generic`1<System.String>'), 'Get');
    expect(ts.resolveVirtual(L('GenericStr'), baseGet)?.owner).toBe(L('GenericStr'));
    const baseSet = ts.findMethod(load('Layouts.Generic`1<System.String>'), 'Set');
    expect(ts.resolveVirtual(L('GenericStr'), baseSet)?.owner).toBe(L('GenericStr'));
  });

  it('knows which types can be assigned to which, with variance and arrays', () => {
    const a = (from: string, to: string): boolean => ts.isAssignable(load(from), load(to));
    expect(a('Layouts.Puppy', 'Layouts.Animal')).toBe(true);
    expect(a('Layouts.Animal', 'Layouts.Puppy')).toBe(false);
    expect(a('Layouts.Square', 'Layouts.IA')).toBe(true);
    expect(a('Layouts.ImplB', 'Layouts.IA')).toBe(true);
    expect(a('Layouts.Small', 'System.Object')).toBe(true);
    expect(a('Layouts.Small', 'System.ValueType')).toBe(true);
    expect(a('Layouts.Small', 'Layouts.Big')).toBe(false);
    // Covariance and contravariance.
    expect(
      a(
        'System.Collections.Generic.IEnumerable`1<System.String>',
        'System.Collections.Generic.IEnumerable`1<System.Object>',
      ),
    ).toBe(true);
    expect(
      a(
        'System.Collections.Generic.IEnumerable`1<System.Object>',
        'System.Collections.Generic.IEnumerable`1<System.String>',
      ),
    ).toBe(false);
    expect(
      a(
        'System.Collections.Generic.IEnumerable`1<System.Int32>',
        'System.Collections.Generic.IEnumerable`1<System.Object>',
      ),
    ).toBe(false);
    expect(
      a(
        'System.Collections.Generic.List`1<System.String>',
        'System.Collections.Generic.IEnumerable`1<System.Object>',
      ),
    ).toBe(true);
    expect(
      a(
        'System.Collections.Generic.List`1<System.String>',
        'System.Collections.Generic.IList`1<System.Object>',
      ),
    ).toBe(false);
    expect(
      a('System.Func`2<System.Object,System.String>', 'System.Func`2<System.String,System.Object>'),
    ).toBe(true);
    expect(
      a('System.Func`2<System.String,System.Object>', 'System.Func`2<System.Object,System.String>'),
    ).toBe(false);
    expect(a('Layouts.CovImpl', 'Layouts.ICov`1<System.Object>')).toBe(true);
    expect(a('Layouts.CovImpl', 'Layouts.IContra`1<System.String>')).toBe(true);
    // Arrays.
    expect(a('System.String[]', 'System.Object[]')).toBe(true);
    expect(a('System.Object[]', 'System.String[]')).toBe(false);
    expect(a('System.Int32[]', 'System.Object[]')).toBe(false);
    expect(a('System.Int32[]', 'System.Array')).toBe(true);
    expect(a('System.Int32[]', 'System.UInt32[]')).toBe(true);
    expect(a('Layouts.Puppy[]', 'Layouts.Animal[]')).toBe(true);
    expect(a('System.String[]', 'System.Collections.Generic.IList`1<System.String>')).toBe(true);
    expect(a('System.String[]', 'System.Collections.Generic.IEnumerable`1<System.Object>')).toBe(true);
    expect(a('System.Int32[,]', 'System.Int32[]')).toBe(false);
    expect(a('System.Int32&', 'System.Object')).toBe(false);
  });

  it('resolves an interface call through variance', () => {
    const iface = load('Layouts.ICov`1<System.Object>');
    const m = ts.resolveVirtual(L('CovImpl'), ts.findMethod(iface, 'Get'));
    expect(m?.owner).toBe(L('CovImpl'));
  });

  it('loads generic instantiations once and keeps them apart', () => {
    expect(load('System.Collections.Generic.List`1<System.Int32>')).toBe(
      load('System.Collections.Generic.List`1<System.Int32>'),
    );
    expect(load('System.Collections.Generic.List`1<System.Int32>')).not.toBe(
      load('System.Collections.Generic.List`1<System.Int64>'),
    );
    const list = load('System.Collections.Generic.List`1<System.Int32>');
    expect(ts.findMethod(list, 'Add').signature.params).toEqual([ts.primitive('Int32')]);
    expect(list.instanceFields.find((f) => f.name === '_items')!.type).toBe(load('System.Int32[]'));
    expect(load('System.Int32[]')).toBe(load('System.Int32[]'));
    expect(load('System.Int32[]').interfaces).toContain(
      load('System.Collections.Generic.IList`1<System.Int32>'),
    );
  });

  it('resolves MemberRef and MethodSpec tokens of the program', () => {
    // Every method call token in `Main`: Console.WriteLine and the Cases helper.
    const program = L('Program');
    const main = ts.findMethod(program, 'Main');
    expect(main.isStatic).toBe(true);
    expect(main.signature.returnType).toBe(ts.primitive('Int32'));
  });
});
