import {
  access,
  mapTypes,
  readClass,
  remapClass,
  simpleName,
  type ClassInfo,
  type MemberRef,
  type Remapper,
} from "./classfile.ts";
import { fieldKey, methodKey, type Entry, type Mappings } from "./mappings.ts";

export type Namespace = "feather" | "mcp";
export type Kind = "class" | "field" | "method";

export interface Symbol {
  id: number;
  kind: Kind;
  owner: number;
  access: number;
  obf: string;
  desc: string;
  feather: Entry;
  mcp: Entry;
}

interface ClassNode {
  info: ClassInfo;
  bytes: Uint8Array;
  symbol: Symbol;
  parents: string[];
  fields: Map<string, Symbol>;
  methods: Map<string, Symbol>;
}

const isVirtual = (flags: number, name: string) => !(flags & (access.private | access.static)) && name[0] !== "<";

function addTo<K>(sets: Map<K, Set<number>>, key: K, id: number) {
  const ids = sets.get(key);
  if (ids) ids.add(id);
  else sets.set(key, new Set([id]));
}

export class Library {
  readonly symbols: Symbol[] = [];
  readonly strings = new Map<string, Set<number>>();
  private readonly nodes = new Map<string, ClassNode>();
  private readonly byName: Record<Namespace, Map<string, Symbol>> = { feather: new Map(), mcp: new Map() };
  private readonly mcpSimpleNames = new Map<string, Symbol>();
  private readonly users = new Map<number, Set<number>>();
  private readonly families = new Map<number, Symbol[]>();
  private readonly overriding = new Set<number>();

  constructor(
    files: Iterable<Uint8Array>,
    private readonly mappings: Record<Namespace, Mappings>,
  ) {
    for (const bytes of files) {
      const info = readClass(bytes);
      const symbol = this.add("class", info.access, info.name, "", mappings.feather.classes.get(info.name), mappings.mcp.classes.get(info.name));
      const parents = info.superName ? [info.superName, ...info.interfaces] : info.interfaces;
      this.nodes.set(info.name, { info, bytes, symbol, parents, fields: new Map(), methods: new Map() });
    }
    for (const node of this.nodes.values()) this.addMembers(node);
    for (const { symbol } of this.nodes.values()) this.mcpSimpleNames.set(simpleName(symbol.mcp.name), symbol);
    this.linkOverrides();
    for (const namespace of ["feather", "mcp"] as const) {
      for (const symbol of this.symbols) this.byName[namespace].set(this.nameKey(namespace, symbol), symbol);
    }
    for (const node of this.nodes.values()) this.addUses(node);
  }

  private add(kind: Kind, access: number, obf: string, desc: string, feather?: Entry, mcp?: Entry, owner?: number): Symbol {
    const fallback = { stable: obf, name: obf, doc: "" };
    const id = this.symbols.length;
    const symbol = { id, kind, owner: owner ?? id, access, obf, desc, feather: feather ?? fallback, mcp: mcp ?? fallback };
    this.symbols.push(symbol);
    return symbol;
  }

  private addMembers({ info, symbol: owner, fields, methods }: ClassNode) {
    const { feather, mcp } = this.mappings;
    for (const { access, name, desc } of info.fields) {
      const key = fieldKey(info.name, name);
      fields.set(name + desc, this.add("field", access, name, desc, feather.fields.get(key), mcp.fields.get(key), owner.id));
    }
    for (const { access, name, desc } of info.methods) {
      const key = methodKey(info.name, name, desc);
      methods.set(name + desc, this.add("method", access, name, desc, feather.methods.get(key), mcp.methods.get(key), owner.id));
    }
  }

  private linkOverrides() {
    const parent = new Map<number, number>();
    const find = (id: number): number => {
      const next = parent.get(id);
      if (next === undefined) return id;
      const root = find(next);
      parent.set(id, root);
      return root;
    };
    const visible = new Map<string, Map<string, Symbol>>();
    const collect = (name: string): Map<string, Symbol> => {
      const cached = visible.get(name);
      if (cached) return cached;
      const all = new Map<string, Symbol>();
      const node = this.nodes.get(name);
      if (node) {
        for (const [key, method] of node.methods) if (isVirtual(method.access, method.obf)) all.set(key, method);
        for (const ancestor of node.parents) {
          for (const [key, method] of collect(ancestor)) {
            const own = all.get(key);
            if (!own) {
              all.set(key, method);
              continue;
            }
            if (own.owner === node.symbol.id) this.overriding.add(own.id);
            if (find(own.id) !== find(method.id)) parent.set(find(own.id), find(method.id));
          }
        }
      }
      visible.set(name, all);
      return all;
    };
    for (const name of this.nodes.keys()) collect(name);

    const methods = this.symbols.filter((symbol) => symbol.kind === "method" && isVirtual(symbol.access, symbol.obf));
    for (const group of Map.groupBy(methods, (method) => find(method.id)).values()) {
      if (group.length === 1) continue;
      for (const namespace of ["feather", "mcp"] as const) {
        const named = group.find((symbol) => symbol[namespace].stable !== symbol.obf);
        if (!named) continue;
        const source = named[namespace];
        for (const symbol of group) if (symbol[namespace].stable === symbol.obf) symbol[namespace] = source;
      }
      for (const symbol of group) this.families.set(symbol.id, group);
    }
  }

  private addUses({ info, fields, methods }: ClassNode) {
    const use = (used: Symbol | undefined, by: Symbol) => {
      if (!used || used.id === by.id || (used.kind === "class" && used.id === by.owner)) return;
      addTo(this.users, used.id, by.id);
    };
    const useTypes = (by: Symbol) =>
      mapTypes(by.desc, (name) => {
        use(this.nodes.get(name)?.symbol, by);
        return name;
      });
    for (const field of fields.values()) useTypes(field);
    for (const method of info.methods) {
      const by = methods.get(method.name + method.desc)!;
      useTypes(by);
      for (const kind of ["field", "method"] as const) {
        for (const ref of kind === "field" ? method.fieldRefs : method.methodRefs) {
          use(this.resolve(kind, ref), by);
          use(this.nodes.get(ref.owner)?.symbol, by);
        }
      }
      for (const name of method.classRefs) use(this.nodes.get(name)?.symbol, by);
      for (const text of method.strings) addTo(this.strings, text, by.id);
    }
  }

  private search(className: string, name: string, find: (node: ClassNode) => Symbol | undefined): Symbol | undefined {
    const node = this.nodes.get(className);
    if (!node) return undefined;
    const own = find(node);
    if (own || name[0] === "<") return own;
    for (const parent of node.parents) {
      const found = this.search(parent, name, find);
      if (found) return found;
    }
    return undefined;
  }

  private resolve(kind: "field" | "method", { owner, name, desc }: MemberRef): Symbol | undefined {
    return this.search(owner, name, ({ info, fields, methods }) => {
      const own = (kind === "field" ? fields : methods).get(name + desc);
      return own && (info.name === owner || !(own.access & access.private)) ? own : undefined;
    });
  }

  className(namespace: Namespace, id: number) {
    return this.symbols[this.symbols[id].owner][namespace].name;
  }

  desc(namespace: Namespace, symbol: Symbol) {
    return mapTypes(symbol.desc, (name) => this.nodes.get(name)?.symbol[namespace].name ?? name);
  }

  private nameKey(namespace: Namespace, symbol: Symbol) {
    if (symbol.kind === "class") return symbol[namespace].name;
    return `${this.className(namespace, symbol.owner)}.${symbol[namespace].name}:${this.desc(namespace, symbol)}`;
  }

  topLevelClasses(): Symbol[] {
    return [...this.nodes.values()].map(({ symbol }) => symbol).filter((symbol) => !symbol.feather.name.includes("$"));
  }

  findClass(namespace: Namespace, name: string) {
    return this.byName[namespace].get(name);
  }

  findBySimpleName(name: string) {
    return this.mcpSimpleNames.get(name);
  }

  findMember(namespace: Namespace, owner: string, name: string, desc: string): Symbol | undefined {
    const start = this.byName[namespace].get(owner);
    return start && this.search(start.obf, name, ({ symbol }) => this.byName[namespace].get(`${symbol[namespace].name}.${name}:${desc}`));
  }

  isOverride(id: number) {
    return this.overriding.has(id);
  }

  isGenerated(symbol: Symbol) {
    return (symbol.access & (access.synthetic | access.bridge)) !== 0;
  }

  members(classId: number): Symbol[] {
    const node = this.nodes.get(this.symbols[classId].obf)!;
    return [...node.fields.values(), ...node.methods.values()];
  }

  parents(classId: number): Symbol[] {
    return this.nodes.get(this.symbols[classId].obf)!.parents.flatMap((name) => this.nodes.get(name)?.symbol ?? []);
  }

  subclasses(classId: number): Symbol[] {
    const { obf } = this.symbols[classId];
    return [...this.nodes.values()].filter(({ parents }) => parents.includes(obf)).map(({ symbol }) => symbol);
  }

  family(id: number): Symbol[] {
    return (this.families.get(id) ?? []).filter((symbol) => symbol.id !== id);
  }

  usedBy(id: number): Symbol[] {
    return [...(this.users.get(id) ?? [])].map((user) => this.symbols[user]);
  }

  calledThrough(id: number, user: number): number | undefined {
    const { obf, desc, owner } = this.symbols[user];
    const method = this.nodes.get(this.symbols[owner].obf)!.info.methods.find((method) => method.name === obf && method.desc === desc);
    const kind = this.symbols[id].kind;
    if (!method || kind === "class") return undefined;
    const ref = (kind === "field" ? method.fieldRefs : method.methodRefs).find((ref) => this.resolve(kind, ref)?.id === id);
    return ref && this.nodes.get(ref.owner)?.symbol.id;
  }

  remapper(namespace: Namespace): Remapper {
    return {
      class: (name) => this.nodes.get(name)?.symbol[namespace].name ?? name,
      field: (owner, name, desc) => this.resolve("field", { owner, name, desc })?.[namespace].name ?? name,
      method: (owner, name, desc) => this.resolve("method", { owner, name, desc })?.[namespace].name ?? name,
      param: (owner, name, desc, slot) => this.resolve("method", { owner, name, desc })?.[namespace].params?.get(slot) ?? null,
    };
  }

  classBytes(namespace: Namespace, name: string): Uint8Array | null {
    const symbol = this.byName[namespace].get(name);
    if (!symbol || symbol.kind !== "class") return null;
    return remapClass(this.nodes.get(symbol.obf)!.bytes, this.remapper(namespace));
  }

  withNested(namespace: Namespace, name: string): string[] {
    const names = [...this.nodes.values()].map(({ symbol }) => symbol[namespace].name);
    return [name, ...names.filter((other) => other.startsWith(name + "$"))];
  }
}
