const wrap = (text: string) => text.match(/.{1,100}(?:\s+|$)|\S+/g)?.map((line) => line.trimEnd()) ?? [""];

export const lineOf = (code: string, position: number) => code.slice(0, position).split("\n").length - 1;

export function javadoc(code: string, docs: Map<number, string>): Map<number, string[]> {
  const source = code.split("\n");
  const comments = new Map<number, string[]>();
  for (const [line, doc] of docs) {
    let at = line;
    while (at > 0 && source[at - 1].trimStart().startsWith("@")) at--;
    const indent = /^\s*/.exec(source[at])![0];
    const lines = doc.replaceAll("*/", "*&#47;").split("\n").flatMap(wrap);
    comments.set(
      at,
      lines.length === 1 ? [`${indent}/** ${lines[0]} */`] : [`${indent}/**`, ...lines.map((text) => `${indent} * ${text}`.trimEnd()), `${indent} */`],
    );
  }
  return comments;
}
