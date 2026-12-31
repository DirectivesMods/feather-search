import { simpleName } from "../core/classfile.ts";
import type { Library, Namespace, Symbol } from "../core/library.ts";
import type { Token } from "../decompiler.worker.ts";

export const namespaceLabels: Record<Namespace, string> = { feather: "Feather", mcp: "MCP" };

export const otherNamespace = (namespace: Namespace): Namespace => (namespace === "feather" ? "mcp" : "feather");

export const topLevel = (className: string) => className.split("$")[0];

export const shortClass = (className: string) => className.slice(className.lastIndexOf("/") + 1).replaceAll("$", ".");

export function memberName(library: Library, namespace: Namespace, symbol: Symbol): string {
  if (symbol.kind === "class") return shortClass(symbol[namespace].name);
  if (symbol.obf === "<init>") {
    const name = simpleName(library.className(namespace, symbol.owner));
    return /^\d/.test(name) ? "anonymous class" : name;
  }
  if (symbol.obf === "<clinit>") return "static {}";
  return symbol[namespace].name;
}

export function parameterList(library: Library, namespace: Namespace, symbol: Symbol): string {
  if (symbol.kind !== "method" || symbol.obf === "<clinit>") return "";
  const types: string[] = [];
  const primitives: Record<string, string> = { Z: "boolean", B: "byte", C: "char", S: "short", I: "int", J: "long", F: "float", D: "double" };
  for (const [, array, type] of library.desc(namespace, symbol).split(")")[0].matchAll(/(\[*)(L[^;]+;|[ZBCSIJFD])/g)) {
    types.push((primitives[type] ?? shortClass(type.slice(1, -1))) + "[]".repeat(array.length));
  }
  return `(${types.join(", ")})`;
}

export function linkTo(library: Library, symbol: Symbol): string {
  const owner = library.className("feather", symbol.owner);
  if (symbol.kind === "class") return `#/${owner}`;
  const name = symbol.feather.name;
  const shared = symbol.kind === "method" && library.members(symbol.owner).filter((other) => other.feather.name === name).length > 1;
  return `#/${owner}.${name}${shared ? library.desc("feather", symbol) : ""}`;
}

export function parseLink(library: Library, hash: string): Symbol | undefined {
  const link = hash.replace(/%([\da-f]{2})/gi, (_, code) => String.fromCharCode(parseInt(code, 16)));
  const [, path, name, desc] = /^#\/([^.]+)(?:\.([^(]+)(\(.*)?)?$/.exec(link) ?? [];
  if (!path) return undefined;
  for (const namespace of ["feather", "mcp"] as const) {
    const owner = library.findClass(namespace, path);
    if (!owner || !name) {
      if (owner) return owner;
      continue;
    }
    const named = library.members(owner.id).filter((member) => member[namespace].name === name);
    const match = desc ? named.find((member) => library.desc(namespace, member) === desc) : named[0];
    if (match) return match;
  }
  return library.findClass("feather", path);
}

export function mixinTarget(library: Library, symbol: Symbol, through = symbol.owner): string[] {
  const owner = `L${library.className("feather", through)};`;
  if (symbol.kind === "class") return [owner];
  return [owner, symbol.feather.name + (symbol.kind === "field" ? ":" : "") + library.desc("feather", symbol)];
}

export function accessWidener(library: Library, symbol: Symbol): string[] {
  const owner = library.className("feather", symbol.owner);
  if (symbol.kind === "class") return ["accessible class ", owner];
  return [`accessible ${symbol.kind} `, `${owner} `, `${symbol.feather.name} `, library.desc("feather", symbol)];
}

export function resolveToken(library: Library, namespace: Namespace, token: Token): Symbol | undefined {
  if (token.kind === "class") return library.findClass(namespace, token.owner);
  return library.findMember(namespace, token.owner, token.name, token.desc);
}

export function documentation(library: Library, namespace: Namespace, symbol: Symbol): string {
  if (symbol.feather.doc || namespace === "mcp") return symbol.feather.doc || symbol.mcp.doc;
  return symbol.mcp.doc.replace(/\b(?:[A-Z][a-z0-9]*){2,}\b/g, (word) => {
    const named = library.findBySimpleName(word);
    return named ? shortClass(named.feather.name) : word;
  });
}

