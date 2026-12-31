import type { Source, Token } from "../decompiler.worker.ts";
import type { Library, Namespace } from "./library.ts";
import { openGl } from "./opengl.ts";

interface Group {
  flags: boolean;
  names: Map<number, { owner: string; name: string }>;
}

export interface Constant {
  start: number;
  length: number;
  value: string;
}

interface Edit extends Constant {
  text: string;
}

function callArguments(code: string, pos: number): [number, number][] {
  const ranges: [number, number][] = [];
  if (code[pos] !== "(") return ranges;
  let start = pos + 1;
  for (let depth = 0; pos < code.length; pos++) {
    const char = code[pos];
    if (char === '"' || char === "'") {
      while (code[++pos] !== char) if (code[pos] === "\\") pos++;
    } else if ("([{".includes(char)) depth++;
    else if (")]}".includes(char)) {
      if (--depth === 0) return [...ranges, [start, pos]];
    } else if (char === "," && depth === 1) {
      ranges.push([start, pos]);
      start = pos + 1;
    }
  }
  return ranges;
}

export class Unpicker {
  private readonly calls = new Map<number | string, [index: number, group: Group][]>();

  constructor(
    private readonly library: Library,
    definitions: string,
    featherConstants: Record<string, Record<string, number>>,
  ) {
    const values = { ...openGl, ...featherConstants };
    const groups = new Map<string, Group>();
    const group = (name: string) => {
      if (!groups.has(name)) groups.set(name, { flags: false, names: new Map() });
      return groups.get(name)!;
    };
    let params: [number, Group][] = [];
    for (const line of definitions.split("\n")) {
      const [type, a, b, c] = line.trim().split(/\s+/);
      if (type === "constant" || type === "flag") {
        const value = values[b]?.[c];
        if (value !== undefined) group(a).names.set(value, { owner: b, name: c });
        if (type === "flag") group(a).flags = true;
      } else if (type === "target_method") {
        params = [];
        const symbol = library.findMember("feather", a, b, c);
        const methods = symbol ? [symbol, ...library.family(symbol.id)].map(({ id }) => id) : [`${a}.${b}${c}`];
        for (const method of methods) this.calls.set(method, params);
      } else if (type === "param") params.push([+a, group(b)]);
    }
  }

  unpick(namespace: Namespace, source: Source): Source {
    const { code } = source;
    const edits: Edit[] = [];
    const owners = new Set<string>();
    for (const { kind, declaration, owner, name, desc, start, length } of source.tokens) {
      if (kind !== "method" || declaration) continue;
      const params = this.calls.get(this.library.findMember(namespace, owner, name, desc)?.id ?? `${owner}.${name}${desc}`);
      if (!params) continue;
      const args = callArguments(code, start + length);
      for (const [index, group] of params) {
        if (args[index]) edits.push(...this.name(code, args[index], group, owners));
      }
    }
    if (edits.length === 0) return source;
    return apply(source, [...edits, ...imports(code, owners)]);
  }

  private name(code: string, [from, to]: [number, number], group: Group, owners: Set<string>): Edit[] {
    const [, before, first, between, second] = /^(\s*|[^?:"']*\? )(-?\d+(?:\.0F)?)(?:( : )(-?\d+(?:\.0F)?))?\s*$/.exec(code.slice(from, to)) ?? [];
    if (first === undefined || (before.trim() !== "") !== (second !== undefined)) return [];
    const literals: [string, number][] = [[first, from + before.length]];
    if (second !== undefined) literals.push([second, from + before.length + first.length + between.length]);
    return literals.flatMap(([value, start]) => {
      const constants = find(group, parseInt(value));
      if (!constants) return [];
      const text = constants.map(({ owner, name }) => {
        owners.add(owner);
        return `${owner.slice(owner.lastIndexOf("/") + 1)}.${name}`;
      });
      return [{ start, length: value.length, value, text: text.join(" | ") }];
    });
  }
}

function find({ flags, names }: Group, value: number) {
  const exact = names.get(value);
  if (exact) return [exact];
  if (!flags || value <= 0) return undefined;
  const parts = [...names].filter(([bit]) => (value & bit) === bit).sort(([a], [b]) => a - b);
  return parts.reduce((all, [bit]) => all | bit, 0) === value ? parts.map(([, constant]) => constant) : undefined;
}

function imports(code: string, owners: Set<string>): Edit[] {
  const existing = [...code.matchAll(/^import ([\w.]+);\n/gm)];
  const start = /^package .*\n/m.exec(code)?.[0].length ?? 0;
  return [...owners]
    .map((owner) => owner.replaceAll("/", "."))
    .filter((name) => !existing.some(([, imported]) => imported === name))
    .sort()
    .map((name, index) => {
      const next = existing.find(([, imported]) => imported > name);
      const last = existing.at(-1);
      const at = next?.index ?? (last ? last.index + last[0].length : start);
      return { start: at, length: 0, value: "", text: `${last || index > 0 ? "" : "\n"}import ${name};\n` };
    });
}

function apply({ code, tokens }: Source, edits: Edit[]): Source {
  edits.sort((a, b) => a.start - b.start);
  const constants: Constant[] = [];
  const moved: Token[] = [];
  let out = "";
  let last = 0;
  let next = 0;
  const moveTokens = (end: number) => {
    for (; next < tokens.length && tokens[next].start < end; next++) {
      moved.push({ ...tokens[next], start: tokens[next].start + out.length - last });
    }
  };
  for (const { start, length, value, text } of edits) {
    moveTokens(start);
    out += code.slice(last, start);
    if (value) constants.push({ start: out.length, length: text.length, value });
    out += text;
    last = start + length;
  }
  moveTokens(Infinity);
  return { code: out + code.slice(last), tokens: moved, constants };
}
