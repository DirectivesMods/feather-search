import { access } from "../core/classfile.ts";
import type { Library, Namespace, Symbol } from "../core/library.ts";
import { h } from "./dom.ts";
import { accessWidener, documentation, linkTo, memberName, mixinTarget, parameterList, shortClass, topLevel } from "./names.ts";

type Open = (symbol: Symbol, focus?: Symbol) => void;

const breakable = (text: string) => text.split(/(?<=[/.;$])/).flatMap((part) => [part, h("wbr", null)]);

export class Panel {
  readonly element = h("aside", { className: "panel" });

  constructor(
    private readonly library: Library,
    private readonly open: Open,
  ) {}

  show(symbol: Symbol, namespace: Namespace, through?: number) {
    const { library } = this;
    const owner = library.symbols[symbol.owner];
    const title = memberName(library, namespace, symbol);
    const doc = documentation(library, namespace, symbol);
    this.element.replaceChildren(
      h(
        "header",
        null,
        h("p", { className: "about" }, symbol.kind === "class" ? (symbol.access & access.interface ? "interface" : "class") : `${symbol.kind} in `, symbol !== owner && this.link(owner, namespace)),
        h("h1", null, ...breakable(title), h("i", null, parameterList(library, namespace, symbol))),
      ),
      ...(doc ? [h("p", { className: "about-doc" }, doc)] : []),
      ...this.names(symbol),
      ...this.copies(symbol, through),
      ...this.relations(symbol, namespace),
    );
    this.element.scrollTop = 0;
  }

  private names(symbol: Symbol) {
    if (symbol.obf[0] === "<") return [];
    const isClass = symbol.kind === "class";
    const plain = (name: string) => (isClass ? name.replaceAll("/", ".") : name);
    const rows: [string, string][] = [
      ["Feather", plain(symbol.feather.name)],
      ["MCP", plain(symbol.mcp.name)],
    ];
    if (!isClass && symbol.mcp.stable !== symbol.mcp.name) rows.push(["SRG", symbol.mcp.stable]);
    if (symbol.feather.stable !== symbol.feather.name) rows.push(["Intermediary", plain(symbol.feather.stable)]);
    rows.push(["Obfuscated", symbol.obf]);
    return [h("dl", null, ...rows.flatMap(([label, name]) => [h("dt", null, label), h("dd", null, this.copyable([name]))]))];
  }

  private copies(symbol: Symbol, through = symbol.owner) {
    if (symbol.obf === "<clinit>") return [];
    return [
      h(
        "section",
        null,
        h("h2", null, "For your mod"),
        h("h3", null, through === symbol.owner ? "Mixin target" : `Mixin target for this ${symbol.kind === "method" ? "call" : "use"}`),
        this.copyable(mixinTarget(this.library, symbol, through)),
        h("h3", null, "Access widener"),
        this.copyable(accessWidener(this.library, symbol)),
      ),
    ];
  }

  private copyable(lines: string[]) {
    const text = lines.join("");
    const button = h("button", { className: "copy", title: "Copy" });
    for (const line of lines) button.append(h("span", null, ...breakable(line)));
    button.addEventListener("click", async () => {
      await navigator.clipboard.writeText(text);
      button.classList.add("copied");
      setTimeout(() => button.classList.remove("copied"), 1200);
    });
    return button;
  }

  private relations(symbol: Symbol, namespace: Namespace) {
    const { library } = this;
    const sections: HTMLElement[] = [];
    if (symbol.kind === "class") {
      sections.push(...this.section("Extends", library.parents(symbol.id), (item) => this.link(item, namespace)));
      sections.push(...this.section("Extended by", library.subclasses(symbol.id), (item) => this.link(item, namespace)));
    } else {
      const family = library.family(symbol.id).filter((other) => !library.isGenerated(other));
      sections.push(...this.section("Also declared in", family, (item) => this.link(item, namespace, library.symbols[item.owner])));
    }

    const users = library.usedBy(symbol.id).filter((user) => !library.isGenerated(user));
    const groups = Map.groupBy(users, (user) => topLevel(library.className(namespace, user.owner)));
    const sorted = [...groups].sort(([a], [b]) => shortClass(a).localeCompare(shortClass(b)));
    sections.push(
      ...this.section("Used in", sorted, ([top, members]) =>
        h(
          "div",
          { className: "group" },
          h("span", null, shortClass(top)),
          ...members.map((member) => this.user(member, members, symbol, namespace)),
        ),
      ),
    );
    return sections;
  }

  private user(member: Symbol, members: Symbol[], used: Symbol, namespace: Namespace) {
    const { library } = this;
    const link = this.link(member, namespace, undefined, used);
    const name = memberName(library, namespace, member);
    const alike = members.filter((other) => other !== member && memberName(library, namespace, other) === name);
    const nested = library.className(namespace, member.owner).split("$").slice(1);
    if (alike.some((other) => other.owner !== member.owner)) link.prepend(h("i", null, ...nested.map((part) => `${part}.`)));
    if (alike.some((other) => other.owner === member.owner)) link.append(h("i", null, parameterList(library, namespace, member)));
    return link;
  }

  private section<T>(title: string, items: T[], render: (item: T) => HTMLElement): HTMLElement[] {
    if (items.length === 0) return [];
    const list = h("div", { className: "links" }, ...items.slice(0, 30).map(render));
    if (items.length > 30) {
      const more = h("button", { className: "more" }, `Show all ${items.length}`);
      more.addEventListener("click", () => more.replaceWith(...items.slice(30).map(render)));
      list.append(more);
    }
    return [h("section", null, h("h2", null, title, h("small", null, String(items.length))), list)];
  }

  private link(symbol: Symbol, namespace: Namespace, label = symbol, focus?: Symbol) {
    const link = h("a", { href: linkTo(this.library, symbol) }, memberName(this.library, namespace, label));
    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      this.open(symbol, focus);
    });
    return link;
  }
}
