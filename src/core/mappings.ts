export interface Entry {
  stable: string;
  name: string;
  doc: string;
  params?: Map<number, string>;
}

export interface Mappings {
  classes: Map<string, Entry>;
  fields: Map<string, Entry>;
  methods: Map<string, Entry>;
}

export const fieldKey = (owner: string, name: string) => `${owner}.${name}`;
export const methodKey = (owner: string, name: string, desc: string) => `${owner}.${name}${desc}`;

const unescape = (text: string) =>
  text.replace(/\\(.)/g, (_, c: string) => (c === "n" ? "\n" : c === "t" ? "\t" : c === "r" || c === "0" ? "" : c)).trim();

export function parseTiny(text: string): Mappings {
  const mappings: Mappings = { classes: new Map(), fields: new Map(), methods: new Map() };
  let owner = "";
  let member: Entry | undefined;
  let current: Entry | undefined;
  for (const line of text.split("\n").slice(1)) {
    const parts = line.split("\t");
    if (parts[0] === "c") {
      const stable = parts[2] || parts[1];
      owner = parts[1];
      current = { stable, name: parts[3] || stable, doc: "" };
      mappings.classes.set(owner, current);
    } else if (parts[1] === "c" && current) {
      current.doc = unescape(parts.slice(2).join("\t"));
    } else if (parts[1] === "f" || parts[1] === "m") {
      const stable = parts[4] || parts[3];
      member = current = { stable, name: parts[5] || stable, doc: "" };
      if (parts[1] === "f") mappings.fields.set(fieldKey(owner, parts[3]), member);
      else mappings.methods.set(methodKey(owner, parts[3], parts[2]), member);
    } else if (parts[2] === "p" && member) {
      const name = parts[6] || parts[5] || parts[4];
      if (name) (member.params ??= new Map()).set(+parts[3], name);
    } else if (parts[2] === "c" && member) {
      member.doc = unescape(parts.slice(3).join("\t"));
    }
  }
  return mappings;
}

function parseCsv(text: string): string[][] {
  return text
    .split(/\r?\n/)
    .slice(1)
    .filter(Boolean)
    .map((line) =>
      [...line.matchAll(/(?:^|,)(?:"((?:[^"]|"")*)"|([^,]*))/g)].map(([, quoted, plain]) => quoted?.replaceAll('""', '"') ?? plain),
    );
}

interface McpFiles {
  srg: string;
  exc: string;
  fields: string;
  methods: string;
  params: string;
}

export function parseMcp(files: McpFiles): Mappings {
  const mappings: Mappings = { classes: new Map(), fields: new Map(), methods: new Map() };
  const names = new Map<string, { name: string; doc: string }>();
  for (const [srg, name, , doc = ""] of [...parseCsv(files.fields), ...parseCsv(files.methods)]) {
    names.set(srg, { name, doc: unescape(doc) });
  }
  const params = new Map<string, Map<number, string>>();
  for (const [srg, name] of parseCsv(files.params)) {
    const [, id, slot] = /^p_(i?\d+)_(\d+)_$/.exec(srg) ?? [];
    if (!id) continue;
    if (!params.has(id)) params.set(id, new Map());
    params.get(id)!.set(+slot, name);
  }

  const split = (path: string) => {
    const slash = path.lastIndexOf("/");
    return [path.slice(0, slash), path.slice(slash + 1)] as const;
  };
  const obfuscated = new Map<string, string>();
  for (const line of files.srg.split(/\r?\n/)) {
    const [type, a, b, c] = line.split(" ");
    if (type === "CL:") {
      mappings.classes.set(a, { stable: b, name: b, doc: "" });
      obfuscated.set(b, a);
    } else if (type === "FD:") {
      const [owner, name] = split(a);
      const srg = split(b)[1];
      mappings.fields.set(fieldKey(owner, name), { stable: srg, name: srg, doc: "", ...names.get(srg) });
    } else if (type === "MD:") {
      const [owner, name] = split(a);
      const srg = split(c)[1];
      const id = /^func_(\d+)_/.exec(srg)?.[1];
      mappings.methods.set(methodKey(owner, name, b), {
        stable: srg,
        name: srg,
        doc: "",
        ...names.get(srg),
        params: id ? params.get(id) : undefined,
      });
    }
  }

  for (const [, owner, desc, id] of files.exc.matchAll(/^(\S+)\.<init>(\(\S*\)V)=\S*?\|p_(i\d+)_/gm)) {
    const official = obfuscated.get(owner);
    if (!official) continue;
    const mapped = desc.replace(/L([^;]+);/g, (_, name: string) => `L${obfuscated.get(name) ?? name};`);
    mappings.methods.set(methodKey(official, "<init>", mapped), { stable: "<init>", name: "<init>", doc: "", params: params.get(id) });
  }
  return mappings;
}
