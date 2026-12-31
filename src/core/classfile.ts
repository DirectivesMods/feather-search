export const access = {
  private: 0x2,
  static: 0x8,
  bridge: 0x40,
  interface: 0x200,
  synthetic: 0x1000,
};

interface MemberInfo {
  access: number;
  name: string;
  desc: string;
}

export interface MemberRef {
  owner: string;
  name: string;
  desc: string;
}

interface MethodInfo extends MemberInfo {
  fieldRefs: MemberRef[];
  methodRefs: MemberRef[];
  classRefs: string[];
  strings: string[];
}

export interface ClassInfo {
  access: number;
  name: string;
  superName: string | null;
  interfaces: string[];
  fields: MemberInfo[];
  methods: MethodInfo[];
}

export interface Remapper {
  class(name: string): string;
  field(owner: string, name: string, desc: string): string;
  method(owner: string, name: string, desc: string): string;
  param(owner: string, name: string, desc: string, slot: number): string | null;
}

const enum Tag {
  Utf8 = 1,
  Integer = 3,
  Long = 5,
  Double = 6,
  Class = 7,
  String = 8,
  Field = 9,
  Method = 10,
  InterfaceMethod = 11,
  NameAndType = 12,
}

const decoder = new TextDecoder();
const encoder = new TextEncoder();

class ClassReader {
  readonly view: DataView;
  readonly tags: number[] = [0];
  readonly offsets: number[] = [0];
  readonly bodyStart: number;
  private readonly utf: (string | undefined)[] = [];

  constructor(readonly bytes: Uint8Array) {
    this.view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
    const count = this.u2(8);
    let pos = 10;
    while (this.tags.length < count) {
      const tag = bytes[pos];
      this.tags.push(tag);
      this.offsets.push(pos + 1);
      if (tag === Tag.Utf8) pos += 3 + this.u2(pos + 1);
      else if (tag === Tag.Class || tag === Tag.String) pos += 3;
      else if (tag === Tag.Long || tag === Tag.Double) {
        pos += 9;
        this.tags.push(0);
        this.offsets.push(0);
      } else pos += 5;
    }
    this.bodyStart = pos;
  }

  u2(pos: number) {
    return this.view.getUint16(pos);
  }

  u4(pos: number) {
    return this.view.getUint32(pos);
  }

  utf8(index: number): string {
    const cached = this.utf[index];
    if (cached !== undefined) return cached;
    const pos = this.offsets[index];
    return (this.utf[index] = decoder.decode(this.bytes.subarray(pos + 2, pos + 2 + this.u2(pos))));
  }

  className(index: number) {
    return this.utf8(this.u2(this.offsets[index]));
  }

  member(index: number): MemberRef {
    const pos = this.offsets[index];
    const type = this.offsets[this.u2(pos + 2)];
    return { owner: this.className(this.u2(pos)), name: this.utf8(this.u2(type)), desc: this.utf8(this.u2(type + 2)) };
  }

  attributes(pos: number, visit: (name: string, start: number, length: number) => void) {
    const count = this.u2(pos);
    pos += 2;
    for (let i = 0; i < count; i++) {
      const length = this.u4(pos + 2);
      visit(this.utf8(this.u2(pos)), pos + 6, length);
      pos += 6 + length;
    }
    return pos;
  }
}

const instructionLengths = (() => {
  const lengths = new Uint8Array(256).fill(1);
  const set = (length: number, ...ranges: [number, number][]) => ranges.forEach(([a, b]) => lengths.fill(length, a, b + 1));
  set(2, [16, 16], [18, 18], [21, 25], [54, 58], [169, 169], [188, 188]);
  set(3, [17, 17], [19, 20], [132, 132], [153, 168], [178, 184], [187, 187], [189, 189], [192, 193], [198, 199]);
  set(4, [197, 197]);
  set(5, [185, 186], [200, 201]);
  set(0, [170, 171], [196, 196]);
  return lengths;
})();

function readCode(r: ClassReader, start: number, method: MethodInfo) {
  const { bytes } = r;
  const code = start + 8;
  const end = code + r.u4(start + 4);
  const seen = new Set<number>();
  const visit = (index: number) => {
    if (seen.has(index)) return;
    seen.add(index);
    switch (r.tags[index]) {
      case Tag.Field:
        method.fieldRefs.push(r.member(index));
        break;
      case Tag.Method:
      case Tag.InterfaceMethod:
        method.methodRefs.push(r.member(index));
        break;
      case Tag.Class:
        method.classRefs.push(r.className(index));
        break;
      case Tag.String:
        method.strings.push(r.utf8(r.u2(r.offsets[index])));
        break;
    }
  };
  for (let pos = code; pos < end; ) {
    const op = bytes[pos];
    if (op === 18) visit(bytes[pos + 1]);
    else if (op === 19 || op === 20 || (op >= 178 && op <= 185) || op === 187 || op === 189 || op === 192 || op === 193 || op === 197) {
      visit(r.u2(pos + 1));
    }
    if (instructionLengths[op]) pos += instructionLengths[op];
    else if (op === 196) pos += bytes[pos + 1] === 132 ? 6 : 4;
    else {
      const base = pos + 4 - ((pos - code) % 4);
      pos = op === 170 ? base + 12 + 4 * (r.u4(base + 8) - r.u4(base + 4) + 1) : base + 8 + 8 * r.u4(base + 4);
    }
  }
}

export function readClass(bytes: Uint8Array): ClassInfo {
  const r = new ClassReader(bytes);
  let pos = r.bodyStart;
  const superIndex = r.u2(pos + 4);
  const info: ClassInfo = {
    access: r.u2(pos),
    name: r.className(r.u2(pos + 2)),
    superName: superIndex ? r.className(superIndex) : null,
    interfaces: [],
    fields: [],
    methods: [],
  };
  const interfaces = r.u2(pos + 6);
  pos += 8;
  for (let i = 0; i < interfaces; i++, pos += 2) info.interfaces.push(r.className(r.u2(pos)));

  const member = () => ({ access: r.u2(pos), name: r.utf8(r.u2(pos + 2)), desc: r.utf8(r.u2(pos + 4)) });
  let count = r.u2(pos);
  pos += 2;
  for (let i = 0; i < count; i++) {
    info.fields.push(member());
    pos = r.attributes(pos + 6, () => {});
  }
  count = r.u2(pos);
  pos += 2;
  for (let i = 0; i < count; i++) {
    const method: MethodInfo = { ...member(), fieldRefs: [], methodRefs: [], classRefs: [], strings: [] };
    info.methods.push(method);
    pos = r.attributes(pos + 6, (name, start) => {
      if (name === "Code") readCode(r, start, method);
    });
  }
  return info;
}

export function readConstants(bytes: Uint8Array): Record<string, number> {
  const r = new ClassReader(bytes);
  const constants: Record<string, number> = {};
  let pos = r.bodyStart + 8 + 2 * r.u2(r.bodyStart + 6);
  const count = r.u2(pos);
  pos += 2;
  for (let i = 0; i < count; i++) {
    const field = r.utf8(r.u2(pos + 2));
    pos = r.attributes(pos + 6, (name, start) => {
      const index = r.u2(start);
      if (name === "ConstantValue" && r.tags[index] === Tag.Integer) constants[field] = r.view.getInt32(r.offsets[index]);
    });
  }
  return constants;
}

export function mapTypes(signature: string, map: (name: string) => string): string {
  const classes = [""];
  return signature.replace(/[^<>;:./[]+(?=:)|T[^;]+;|L([^;<.]+)|\.([^;<.]+)|[<>]/g, (text, name?: string, inner?: string) => {
    if (text === "<") classes.push("");
    else if (text === ">") classes.pop();
    else if (name) {
      classes[classes.length - 1] = name;
      return "L" + map(name);
    } else if (inner) return "." + simpleName(map((classes[classes.length - 1] += "$" + inner)));
    return text;
  });
}

export function simpleName(name: string): string {
  return name.slice(Math.max(name.lastIndexOf("/"), name.lastIndexOf("$")) + 1);
}

function parameters(desc: string, isStatic: boolean): { type: string; slot: number }[] {
  let next = isStatic ? 0 : 1;
  return (desc.slice(1, desc.indexOf(")")).match(/\[*(?:L[^;]+;|.)/g) ?? []).map((type) => {
    const slot = next;
    next += type === "J" || type === "D" ? 2 : 1;
    return { type, slot };
  });
}

const primitiveNames: Record<string, string> = { Z: "bl", B: "b", C: "c", S: "s", I: "i", J: "l", F: "f", D: "d" };

export const keywords = new Set(
  "abstract assert boolean break byte case catch char class const continue default do double else enum extends final finally float for goto if implements import instanceof int interface long native new package private protected public return short static strictfp super switch synchronized this throw throws transient try void volatile while true false null".split(" "),
);

function localName(type: string): string {
  const element = type.replace(/^\[+/, "");
  const lowered = () => simpleName(element.slice(1, -1)).replace(/^([A-Z]+)(?=[A-Z][a-z]|$)|^[A-Z]/, (start) => start.toLowerCase());
  let name = primitiveNames[element] ?? lowered();
  if (/^\d/.test(name)) name = "object";
  if (element !== type) name += "s";
  return keywords.has(name) ? name + "_" : name;
}

const u2 = (value: number) => [value >> 8, value & 0xff];

export function remapClass(input: Uint8Array, remapper: Remapper): Uint8Array {
  const r = new ClassReader(input);
  const out = input.slice();
  const patch = new DataView(out.buffer);
  const added: number[] = [];
  const utf = new Map<string, number>();
  const nameAndTypes = new Map<string, number>();
  let poolSize = r.tags.length;

  const addUtf8 = (value: string) => {
    let index = utf.get(value);
    if (index === undefined) {
      const bytes = encoder.encode(value);
      added.push(Tag.Utf8, ...u2(bytes.length), ...bytes);
      utf.set(value, (index = poolSize++));
    }
    return index;
  };
  const addNameAndType = (name: string, desc: string) => {
    const key = name + " " + desc;
    let index = nameAndTypes.get(key);
    if (index === undefined) {
      const indexes = [...u2(addUtf8(name)), ...u2(addUtf8(desc))];
      added.push(Tag.NameAndType, ...indexes);
      nameAndTypes.set(key, (index = poolSize++));
    }
    return index;
  };
  const mapClass = (name: string) => (name[0] === "[" ? mapTypes(name, remapper.class) : remapper.class(name));
  const mapUtf8 = (pos: number, map: (value: string) => string) => {
    const value = r.utf8(r.u2(pos));
    const mapped = map(value);
    if (mapped !== value) patch.setUint16(pos, addUtf8(mapped));
  };
  const mapSignature = (value: string) => mapTypes(value, remapper.class);

  for (let i = 1; i < r.tags.length; i++) {
    const pos = r.offsets[i];
    const tag = r.tags[i];
    if (tag === Tag.Class) mapUtf8(pos, mapClass);
    else if (tag === Tag.Field || tag === Tag.Method || tag === Tag.InterfaceMethod) {
      const { owner, name, desc } = r.member(i);
      const mapped = tag === Tag.Field ? remapper.field(owner, name, desc) : remapper.method(owner, name, desc);
      patch.setUint16(pos + 2, addNameAndType(mapped, mapSignature(desc)));
    }
  }

  let pos = r.bodyStart;
  const owner = r.className(r.u2(pos + 2));
  const body: (Uint8Array | number[])[] = [];
  let copied = pos;
  pos += 8 + 2 * r.u2(pos + 6);

  const mapAttribute = (name: string, start: number) => {
    if (name === "Signature") mapUtf8(start, mapSignature);
    else if (name === "InnerClasses") {
      for (let i = 0, p = start + 2; i < r.u2(start); i++, p += 8) {
        if (!r.u2(p + 4)) continue;
        const inner = remapper.class(r.className(r.u2(p)));
        mapUtf8(p + 4, () => simpleName(inner));
      }
    } else if (name === "EnclosingMethod" && r.u2(start + 2)) {
      const type = r.offsets[r.u2(start + 2)];
      const method = r.utf8(r.u2(type));
      const desc = r.utf8(r.u2(type + 2));
      const enclosing = r.className(r.u2(start));
      patch.setUint16(start + 2, addNameAndType(remapper.method(enclosing, method, desc), mapSignature(desc)));
    }
  };

  for (let i = r.u2(pos), p = (pos += 2); i > 0; i--, pos = p) {
    const name = r.utf8(r.u2(p + 2));
    const desc = r.utf8(r.u2(p + 4));
    mapUtf8(p + 2, () => remapper.field(owner, name, desc));
    mapUtf8(p + 4, mapSignature);
    p = r.attributes(p + 6, mapAttribute);
  }

  for (let i = r.u2(pos), p = (pos += 2); i > 0; i--, pos = p) {
    const flags = r.u2(p);
    const name = r.utf8(r.u2(p + 2));
    const desc = r.utf8(r.u2(p + 4));
    const params = parameters(desc, (flags & access.static) !== 0);
    const taken = new Map<string, { start: number; end: number }[]>();
    const claim = (base: string, start: number, end: number) => {
      for (let n = 1; ; n++) {
        const candidate = n === 1 ? base : base + n;
        const ranges = taken.get(candidate) ?? [];
        if (ranges.some((range) => start < range.end && range.start < end)) continue;
        taken.set(candidate, [...ranges, { start, end }]);
        return candidate;
      }
    };
    const paramNames = new Map(
      params.map(({ type, slot }) => {
        const given = remapper.param(owner, name, desc, slot);
        return [slot, claim(given ?? localName(mapSignature(type)), 0, Infinity)];
      }),
    );
    mapUtf8(p + 2, () => remapper.method(owner, name, desc));
    mapUtf8(p + 4, mapSignature);

    let hasCode = false;
    const attributesStart = p + 6;
    p = r.attributes(attributesStart, (attribute, start) => {
      if (attribute !== "Code") return mapAttribute(attribute, start);
      hasCode = true;
      const codeEnd = start + 8 + r.u4(start + 4);
      const locals = new Map<string, string>();
      r.attributes(codeEnd + 2 + 8 * r.u2(codeEnd), (table, at) => {
        if (table !== "LocalVariableTable" && table !== "LocalVariableTypeTable") return;
        for (let n = 0, e = at + 2; n < r.u2(at); n++, e += 10) {
          const [from, length, slot] = [r.u2(e), r.u2(e + 2), r.u2(e + 8)];
          const type = r.utf8(r.u2(e + 6));
          mapUtf8(e + 6, mapSignature);
          if (r.utf8(r.u2(e + 4)) === "this") continue;
          const key = `${from} ${slot}`;
          let local = locals.get(key);
          if (local === undefined) {
            local = (from === 0 ? paramNames.get(slot) : undefined) ?? claim(localName(mapSignature(type)), from - 3, from + length);
            locals.set(key, local);
          }
          patch.setUint16(e + 4, addUtf8(local));
        }
      });
    });

    if (!hasCode && params.length > 0) {
      patch.setUint16(attributesStart, r.u2(attributesStart) + 1);
      const header = [...u2(addUtf8("MethodParameters")), 0, 0, ...u2(1 + 4 * params.length), params.length];
      const names = params.flatMap(({ slot }) => [...u2(addUtf8(paramNames.get(slot)!)), 0, 0]);
      body.push(out.subarray(copied, p), header, names);
      copied = p;
    }
  }
  r.attributes(pos, mapAttribute);

  const parts = [out.subarray(0, 8), u2(poolSize), out.subarray(10, r.bodyStart), added, ...body, out.subarray(copied)];
  const result = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let length = 0;
  for (const part of parts) {
    result.set(part, length);
    length += part.length;
  }
  return result;
}
