import { decompile } from "@run-slicer/vf";
import type { Kind } from "./core/library.ts";
import type { Constant } from "./core/unpick.ts";

export interface Token {
  kind: Kind;
  start: number;
  length: number;
  declaration: boolean;
  owner: string;
  name: string;
  desc: string;
}

export interface Source {
  code: string;
  tokens: Token[];
  constants: Constant[];
}

export type Request = { type: "decompile"; id: number; names: string[] } | { type: "class"; name: string; bytes: Uint8Array | null };
export type Reply = { type: "read"; name: string } | { type: "done"; id: number; source: Source } | { type: "failed"; id: number; message: string };

const send = (reply: Reply) => postMessage(reply);
const reads = new Map<string, ((bytes: Uint8Array | null) => void)[]>();

function read(name: string): Promise<Uint8Array | null> {
  return new Promise((resolve) => {
    const waiting = reads.get(name);
    if (waiting) waiting.push(resolve);
    else {
      reads.set(name, [resolve]);
      send({ type: "read", name });
    }
  });
}

async function run(id: number, names: string[]) {
  const tokens: Token[] = [];
  const add = (kind: Kind, start: number, length: number, declaration: boolean, owner: string, member = "", desc = "") =>
    tokens.push({ kind, start, length, declaration, owner, name: member, desc });
  try {
    const result = await decompile(names, {
      source: read,
      options: { "indent-string": "    ", "keep-literals": "Suspending" in WebAssembly ? "0" : "1" },
      logger: { writeMessage: (level, message) => level === "error" && console.error(message) },
      tokenCollector: {
        start: () => {},
        visitClass: (start, length, declaration, owner) => add("class", start, length, declaration, owner),
        visitField: (start, length, declaration, owner, member, desc) => add("field", start, length, declaration, owner, member, desc),
        visitMethod: (start, length, declaration, owner, member, desc) => add("method", start, length, declaration, owner, member, desc),
        visitParameter: () => {},
        visitLocal: () => {},
        end: () => {},
      },
    });
    const code = result[names[0]];
    if (!code) throw new Error("Vineflower returned nothing");
    tokens.sort((a, b) => a.start - b.start);
    send({ type: "done", id, source: { code, tokens, constants: [] } });
  } catch (error) {
    send({ type: "failed", id, message: String(error) });
  }
}

let queue = Promise.resolve();

onmessage = ({ data }: MessageEvent<Request>) => {
  if (data.type === "decompile") queue = queue.then(() => run(data.id, data.names));
  else {
    for (const resolve of reads.get(data.name) ?? []) resolve(data.bytes);
    reads.delete(data.name);
  }
};
