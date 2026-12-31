import type { Library, Symbol } from "./library.ts";
import { simpleName } from "./classfile.ts";

export interface Result {
  symbol: Symbol;
  text?: string;
}

interface Candidate {
  symbol: Symbol;
  names: string[];
  owners: string[];
}

const kindOrder = { class: 0, method: 1, field: 2 };

function score(name: string, query: string, lower: string): number {
  if (name === query) return 0;
  const lowerName = name.toLowerCase();
  if (lowerName === lower) return 1;
  if (lowerName.startsWith(lower)) return 2;
  const at = lowerName.indexOf(lower);
  if (at > 0) return /[A-Z0-9]/.test(name[at]) ? 3 : 5;
  return matchesHumps(name, query) ? 4 : Infinity;
}

function matchesHumps(name: string, query: string): boolean {
  if (query.length < 2 || !/[A-Z]/.test(query.slice(1))) return false;
  const pattern = query.match(/[A-Z]?[^A-Z]*/g)!.filter(Boolean);
  const humps = name.match(/[A-Z]?[^A-Z]*/g)!.filter(Boolean);
  let next = 0;
  for (const hump of humps) if (next < pattern.length && hump.toLowerCase().startsWith(pattern[next].toLowerCase())) next++;
  return next === pattern.length;
}

export class Search {
  private readonly library: Library;
  private readonly candidates: Candidate[] = [];

  constructor(library: Library) {
    this.library = library;
    for (const symbol of library.symbols) {
      if (symbol.kind === "method" && (symbol.obf[0] === "<" || library.isGenerated(symbol))) continue;
      const owner = library.symbols[symbol.owner];
      const names =
        symbol.kind === "class"
          ? [simpleName(symbol.feather.name), simpleName(symbol.mcp.name), simpleName(symbol.feather.stable), symbol.obf]
          : [symbol.feather.name, symbol.mcp.name, symbol.feather.stable, symbol.mcp.stable];
      const owners = symbol.kind === "class" ? [] : [simpleName(owner.feather.name), simpleName(owner.mcp.name)];
      if (/^\d+$/.test(names[0]) && /^\d+$/.test(names[1])) continue;
      this.candidates.push({ symbol, names: [...new Set(names)], owners });
    }
  }

  find(input: string, limit = 60): Result[] {
    const query = input.trim();
    if (!query) return [];
    if (query[0] === '"') return this.findText(query.replace(/^"|"$/g, ""), limit);

    const path = query.replace(/\(.*$/, "").replace(/^L(?=.*;)/, "").split(/[./#;$:]+/).filter(Boolean);
    const name = path.at(-1);
    if (!name) return [];
    const owner = path.length > 1 ? path.at(-2)!.toLowerCase() : "";
    const ownerIsClass = owner !== "" && /[A-Z]/.test(path.at(-2)!);
    const lower = name.toLowerCase();

    const hits: { symbol: Symbol; rank: number; length: number }[] = [];
    for (const { symbol, names, owners } of this.candidates) {
      let rank = 0;
      if (ownerIsClass) {
        if (symbol.kind === "class") {
          const full = `${owner}$${lower}`;
          if (!symbol.feather.name.toLowerCase().endsWith(full) && !symbol.mcp.name.toLowerCase().endsWith(full)) continue;
        } else {
          rank = Math.min(...owners.map((own) => (own.toLowerCase() === owner ? 0 : own.toLowerCase().startsWith(owner) ? 10 : Infinity)));
        }
      } else if (this.library.isOverride(symbol.id)) continue;
      rank += Math.min(...names.map((own) => score(own, name, lower)));
      if (rank < Infinity) hits.push({ symbol, rank, length: names[0].length });
    }
    hits.sort((a, b) => a.rank - b.rank || kindOrder[a.symbol.kind] - kindOrder[b.symbol.kind] || a.length - b.length);
    const top = hits.slice(0, limit * 4).map((hit) => ({ ...hit, uses: this.library.usedBy(hit.symbol.id).length }));
    top.sort((a, b) => a.rank - b.rank || kindOrder[a.symbol.kind] - kindOrder[b.symbol.kind] || b.uses - a.uses || a.length - b.length);
    const results: Result[] = top.slice(0, limit).map(({ symbol }) => ({ symbol }));
    if (results.length < 8 && query.length > 3) results.push(...this.findText(query, 20));
    return results;
  }

  private findText(text: string, limit: number): Result[] {
    const lower = text.toLowerCase();
    if (lower.length < 2) return [];
    const matches = [...this.library.strings].filter(([value]) => value.toLowerCase().includes(lower));
    matches.sort(([a], [b]) => a.length - b.length);
    return matches.flatMap(([value, users]) => [...users].map((id) => ({ symbol: this.library.symbols[id], text: value }))).slice(0, limit);
  }
}
