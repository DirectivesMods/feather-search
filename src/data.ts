import { unzip, type Unzipped } from "fflate";
import { readConstants } from "./core/classfile.ts";
import { Library } from "./core/library.ts";
import { parseMcp, parseTiny } from "./core/mappings.ts";
import { Unpicker } from "./core/unpick.ts";

const jarUrl = "https://piston-data.mojang.com/v1/objects/3870888a6c3d349d3771a3e9d16c9bf5e076b908/client.jar";
const jarSize = 8461484;
const forgeMaven = "https://maven.minecraftforge.net/de/oceanlabs/mcp";
const featherMaven = "https://maven.ornithemc.net/releases/net/ornithemc/feather-gen2";
const featherBuilds = "https://meta.ornithemc.net/v3/versions/gen2/feather/1.8.9";

const files = await globalThis.caches?.open("files").catch(() => null);

async function download(url: string, onProgress?: (bytes: number) => void): Promise<Uint8Array> {
  const cached = await files?.match(url);
  if (cached) return new Uint8Array(await cached.arrayBuffer());
  const response = await fetch(url);
  if (!response.ok || !response.body) throw new Error(`${new URL(url).host} answered ${response.status}`);
  const chunks: Uint8Array<ArrayBuffer>[] = [];
  let received = 0;
  for (const reader = response.body.getReader(); ; ) {
    const { done, value } = await reader.read();
    if (done) break;
    chunks.push(value);
    onProgress?.((received += value.length));
  }
  const blob = new Blob(chunks);
  await files?.put(url, new Response(blob)).catch(() => {});
  return new Uint8Array(await blob.arrayBuffer());
}

function extract(archive: Uint8Array, wanted: (name: string) => boolean): Promise<Unzipped> {
  return new Promise((resolve, reject) => {
    unzip(archive, { filter: ({ name }) => wanted(name) }, (error, contents) => (error ? reject(error) : resolve(contents)));
  });
}

async function featherConstants(url: string): Promise<Record<string, Record<string, number>>> {
  try {
    const classes = await extract(await download(url), (name) => name.endsWith(".class"));
    return Object.fromEntries(Object.entries(classes).map(([name, bytes]) => [name.replace(".class", ""), readConstants(bytes)]));
  } catch (error) {
    console.warn("Feather's constants didn't load, so some numbers won't have names", error);
    return {};
  }
}

async function latestFeather(): Promise<string> {
  try {
    const builds: { version: string; build: number }[] = await (await fetch(featherBuilds)).json();
    const latest = builds.reduce((a, b) => (b.build > a.build ? b : a)).version;
    localStorage.setItem("feather", latest);
    return latest;
  } catch {
    return localStorage.getItem("feather") ?? "1.8.9+build.3";
  }
}

export async function load(onProgress: (fraction: number) => void) {
  const feather = await latestFeather();
  const text = (bytes: Uint8Array) => new TextDecoder().decode(bytes);
  const featherJar = `${featherMaven}/${feather}/feather-gen2-${feather}`;
  const [jar, names, constants, srg, csv] = await Promise.all([
    download(jarUrl, (bytes) => onProgress(bytes / jarSize)).then((bytes) => extract(bytes, (name) => name.endsWith(".class"))),
    download(`${featherJar}-mergedv2.jar`).then((bytes) => extract(bytes, (name) => name === "mappings/mappings.tiny" || name === "extras/definitions.unpick")),
    featherConstants(`${featherJar}-constants.jar`),
    download(`${forgeMaven}/mcp/1.8.9/mcp-1.8.9-srg.zip`).then((bytes) => extract(bytes, (name) => name.startsWith("joined."))),
    download(`${forgeMaven}/mcp_stable/22-1.8.9/mcp_stable-22-1.8.9.zip`).then((bytes) => extract(bytes, (name) => name.endsWith(".csv"))),
  ]);
  const library = new Library(Object.values(jar), {
    feather: parseTiny(text(names["mappings/mappings.tiny"])),
    mcp: parseMcp({
      srg: text(srg["joined.srg"]),
      exc: text(srg["joined.exc"]),
      fields: text(csv["fields.csv"]),
      methods: text(csv["methods.csv"]),
      params: text(csv["params.csv"]),
    }),
  });
  const definitions = names["extras/definitions.unpick"];
  const unpicker = new Unpicker(library, definitions ? text(definitions) : "", constants);
  return { library, unpicker, feather };
}
