import type { Library, Namespace } from "./core/library.ts";
import type { Reply, Request, Source } from "./decompiler.worker.ts";

export class Decompiler {
  private readonly worker = new Worker(new URL("./decompiler.worker.ts", import.meta.url), { type: "module" });
  private readonly pending = new Map<number, { resolve: (source: Source) => void; reject: (error: Error) => void }>();
  private namespaces: Namespace[] = [];
  private nextId = 0;

  constructor(private readonly library: Library) {
    this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
      if (data.type === "read") {
        this.worker.postMessage({ type: "class", name: data.name, bytes: library.classBytes(this.namespaces[0], data.name) } satisfies Request);
        return;
      }
      this.namespaces.shift();
      const { resolve, reject } = this.pending.get(data.id)!;
      this.pending.delete(data.id);
      if (data.type === "done") resolve(data.source);
      else reject(new Error(data.message));
    };
  }

  decompile(namespace: Namespace, name: string): Promise<Source> {
    const id = this.nextId++;
    this.namespaces.push(namespace);
    this.worker.postMessage({ type: "decompile", id, names: this.library.withNested(namespace, name) } satisfies Request);
    return new Promise((resolve, reject) => this.pending.set(id, { resolve, reject }));
  }

  close() {
    this.worker.terminate();
  }
}
