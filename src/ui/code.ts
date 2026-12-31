import { keywords } from "../core/classfile.ts";
import { javadoc, lineOf } from "../core/javadoc.ts";
import type { Library, Namespace, Symbol } from "../core/library.ts";
import type { Source } from "../decompiler.worker.ts";
import { escapeHtml, h } from "./dom.ts";
import { documentation, linkTo, resolveToken } from "./names.ts";

const lexer = new RegExp(
  String.raw`(?<comment>\/\/.*|\/\*[^]*?\*\/)|(?<string>"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')|(?<annotation>@[\w.]+)|(?<number>\b\d[\w.]*)|\b(?<keyword>${[...keywords].join("|")})\b`,
  "g",
);

function highlight(code: string): string {
  let out = "";
  let last = 0;
  for (const match of code.matchAll(lexer)) {
    const [type, text] = Object.entries(match.groups!).find(([, value]) => value !== undefined)!;
    out += escapeHtml(code.slice(last, match.index)) + `<span class="${type}">${escapeHtml(text)}</span>`;
    last = match.index + text.length;
  }
  return out + escapeHtml(code.slice(last));
}

export class CodeView {
  readonly element = h("main", { className: "code", tabIndex: -1 });

  message(text: string) {
    this.element.replaceChildren(h("p", { className: "message" }, text));
  }

  show(library: Library, namespace: Namespace, { code, tokens, constants }: Source) {
    const docs = new Map<number, string>();
    let html = "";
    let last = 0;
    for (const token of [...tokens, ...constants].sort((a, b) => a.start - b.start)) {
      if (token.start < last) continue;
      html += highlight(code.slice(last, token.start));
      last = token.start + token.length;
      const text = escapeHtml(code.slice(token.start, last));
      if ("value" in token) {
        html += `<span class="constant" data-value="${token.value}">${text}</span>`;
        continue;
      }
      const symbol = resolveToken(library, namespace, token);
      if (!symbol) {
        html += `<span class="${token.kind}">${text}</span>`;
        continue;
      }
      const through = library.findClass(namespace, token.owner)!.id;
      const attributes = `class="${token.kind}${token.declaration ? " declaration" : ""}" data-id="${symbol.id}" data-through="${through}"`;
      html += `<a href="${escapeHtml(linkTo(library, symbol))}" ${attributes}>${text}</a>`;
      const doc = documentation(library, namespace, symbol);
      if (token.declaration && doc && symbol.obf !== "<init>") docs.set(lineOf(code, token.start), doc);
    }
    html += highlight(code.slice(last));

    const comments = javadoc(code, docs);
    const above = (line: number) => (comments.get(line) ?? []).map((text) => `<div class="doc">${escapeHtml(text)}</div>`).join("");
    const lines = html.trimEnd().split("\n");
    const pre = h("pre", null);
    pre.innerHTML = lines.map((line, index) => `${above(index)}<div data-line="${index + 1}">${line || "\n"}</div>`).join("");
    pre.style.setProperty("--digits", String(String(lines.length).length));
    this.element.replaceChildren(pre);
  }

  focus(symbol: Symbol, within?: Symbol) {
    this.element.querySelectorAll(".focused").forEach((element) => element.classList.remove("focused"));
    const mentions = [...this.element.querySelectorAll<HTMLElement>(`[data-id="${symbol.id}"]`)];
    mentions.forEach((element) => element.classList.add("focused"));
    let target = mentions.find((element) => element.classList.contains("declaration"));
    if (within) {
      const start = this.element.querySelector(`.declaration[data-id="${within.id}"]`);
      const follows = (element: Element) => !start || (start.compareDocumentPosition(element) & Node.DOCUMENT_POSITION_FOLLOWING) !== 0;
      target = mentions.find(follows) ?? (start as HTMLElement | null) ?? undefined;
    }
    if (!target || (symbol.kind === "class" && !within && target === this.element.querySelector(".declaration"))) {
      this.element.scrollTo({ top: 0, left: 0 });
      return;
    }
    const line = target.closest<HTMLElement>("[data-line]")!;
    this.element.scrollTo({ top: line.offsetTop - this.element.clientHeight / 3, left: 0 });
    line.classList.remove("flash");
    void line.offsetWidth;
    line.classList.add("flash");
  }
}
