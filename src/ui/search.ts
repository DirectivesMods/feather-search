import type { Library, Namespace, Symbol } from "../core/library.ts";
import type { Result, Search } from "../core/search.ts";
import { h } from "./dom.ts";
import { linkTo, memberName, namespaceLabels, otherNamespace, parameterList, shortClass } from "./names.ts";

interface SearchContext {
  library: Library;
  search: Search;
  namespace(): Namespace;
  open(symbol: Symbol): void;
}

export class SearchBox {
  readonly input = h("input", {
    type: "search",
    placeholder: "Search by Feather, MCP or SRG name",
    autocomplete: "off",
    spellcheck: false,
    ariaLabel: "Search",
  });
  readonly list = h("div", { className: "results", hidden: true });
  readonly element = h("div", { className: "search" }, this.input, h("kbd", null, "/"), this.list);
  private context: SearchContext | null = null;
  private selected = 0;

  constructor() {
    this.input.addEventListener("input", () => this.update());
    this.input.addEventListener("focus", () => this.update());
    this.input.addEventListener("keydown", (event) => this.onKey(event));
    document.addEventListener("pointerdown", (event) => {
      if (!this.element.contains(event.target as Node)) this.close();
    });
    document.addEventListener("keydown", (event) => {
      const typing = event.target instanceof HTMLInputElement;
      if ((event.key === "/" && !typing) || (event.key === "k" && (event.metaKey || event.ctrlKey))) {
        event.preventDefault();
        this.input.focus();
        this.input.select();
      }
    });
  }

  connect(context: SearchContext) {
    this.context = context;
    if (this.input.value) this.update();
  }

  query(text: string) {
    this.input.value = text;
    this.input.focus();
    this.update();
  }

  update() {
    if (!this.context) return;
    const { library, search } = this.context;
    const namespace = this.context.namespace();
    const results = search.find(this.input.value);
    this.selected = 0;
    this.list.hidden = !this.input.value.trim();
    if (this.list.hidden) return;
    if (results.length === 0) {
      this.list.replaceChildren(h("p", { className: "none" }, "Nothing by that name. Put it in quotes to search the text in the code."));
      return;
    }
    const other = otherNamespace(namespace);
    this.list.replaceChildren(
      h("div", { className: "columns" }, h("span", null, namespaceLabels[namespace]), h("span", null, namespaceLabels[other])),
      ...results.map((result) => this.row(library, namespace, other, result)),
    );
    this.mark();
    this.list.scrollTop = 0;
  }

  private row(library: Library, namespace: Namespace, other: Namespace, { symbol, text }: Result) {
    const side = (names: Namespace) => {
      const owner = symbol.kind === "class" ? symbol[names].name.split("/").slice(2, -1).join(".") : shortClass(library.className(names, symbol.owner));
      return h(
        "span",
        { className: "side" },
        h("b", null, memberName(library, names, symbol)),
        symbol.kind === "method" && names === namespace && h("i", null, parameterList(library, names, symbol)),
        h("small", null, owner),
      );
    };
    const link = h(
      "a",
      { href: linkTo(library, symbol), className: "result" },
      h("span", { className: `kind ${symbol.kind}`, title: symbol.kind }, symbol.kind[0].toUpperCase()),
      side(namespace),
      side(other),
      text !== undefined && h("q", null, text),
    );
    link.addEventListener("click", (event) => {
      if (event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      this.choose(symbol);
    });
    link.addEventListener("pointermove", () => {
      const index = this.rows().indexOf(link);
      if (index !== this.selected) {
        this.selected = index;
        this.mark();
      }
    });
    return link;
  }

  private rows() {
    return [...this.list.querySelectorAll<HTMLAnchorElement>(".result")];
  }

  private mark() {
    this.rows().forEach((row, index) => row.classList.toggle("selected", index === this.selected));
  }

  private choose(symbol: Symbol) {
    this.close();
    this.input.blur();
    this.context?.open(symbol);
  }

  close() {
    this.list.hidden = true;
  }

  private onKey(event: KeyboardEvent) {
    const rows = this.rows();
    if (event.key === "Escape") {
      this.close();
      this.input.blur();
    } else if (event.key === "Enter") {
      rows[this.selected]?.click();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      this.selected = Math.max(0, Math.min(rows.length - 1, this.selected + (event.key === "ArrowDown" ? 1 : -1)));
      this.mark();
      rows[this.selected]?.scrollIntoView({ block: "nearest" });
    }
  }
}
