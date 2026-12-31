import type { Library, Namespace, Symbol } from "../core/library.ts";
import { h } from "./dom.ts";
import { linkTo, shortClass } from "./names.ts";

interface Package {
  packages: Map<string, Package>;
  classes: Symbol[];
}

const newPackage = (): Package => ({ packages: new Map(), classes: [] });

export class Tree {
  readonly element = h("nav", { className: "tree", ariaLabel: "Classes" });
  private readonly fill = new WeakMap<HTMLDetailsElement, () => void>();
  private current: HTMLElement | null = null;

  constructor(
    private readonly library: Library,
    private readonly open: (symbol: Symbol) => void,
  ) {
    this.element.addEventListener("click", (event) => {
      const link = (event.target as HTMLElement).closest("a");
      if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
      event.preventDefault();
      this.open(this.library.symbols[+link.dataset.id!]);
    });
  }

  build(namespace: Namespace) {
    const root = newPackage();
    for (const symbol of this.library.topLevelClasses()) {
      let parent = root;
      for (const name of symbol[namespace].name.split("/").slice(0, -1)) {
        if (!parent.packages.has(name)) parent.packages.set(name, newPackage());
        parent = parent.packages.get(name)!;
      }
      parent.classes.push(symbol);
    }
    const minecraft = root.packages.get("net")!.packages.get("minecraft")!;
    this.element.replaceChildren(h("h2", null, "net.minecraft"), ...this.contents(minecraft, namespace, "net/minecraft/"));
    this.current = null;
  }

  private contents({ packages, classes }: Package, namespace: Namespace, prefix: string): HTMLElement[] {
    const folders = [...packages].sort(([a], [b]) => a.localeCompare(b)).map(([name, child]) => {
      let label = name;
      while (child.classes.length === 0 && child.packages.size === 1) {
        const [[next, only]] = child.packages;
        label += "." + next;
        child = only;
      }
      const path = `${prefix}${label.replaceAll(".", "/")}/`;
      const folder = h("details", null, h("summary", null, label));
      folder.dataset.path = path;
      this.fill.set(folder, () => folder.append(h("div", null, ...this.contents(child, namespace, path))));
      folder.addEventListener("toggle", () => this.expand(folder));
      return folder;
    });
    const files = classes
      .sort((a, b) => a[namespace].name.localeCompare(b[namespace].name))
      .map((symbol) => {
        const link = h("a", { href: linkTo(this.library, symbol) }, shortClass(symbol[namespace].name));
        link.dataset.id = String(symbol.id);
        return link;
      });
    return [...folders, ...files];
  }

  private expand(folder: HTMLDetailsElement) {
    this.fill.get(folder)?.();
    this.fill.delete(folder);
  }

  reveal(symbol: Symbol, namespace: Namespace) {
    const name = symbol[namespace].name;
    for (;;) {
      const folder = [...this.element.querySelectorAll("details")].find((item) => !item.open && name.startsWith(item.dataset.path!));
      if (!folder) break;
      this.expand(folder);
      folder.open = true;
    }
    this.current?.removeAttribute("aria-current");
    this.current = this.element.querySelector<HTMLElement>(`a[data-id="${symbol.id}"]`);
    this.current?.setAttribute("aria-current", "page");
    this.current?.scrollIntoView({ block: "nearest" });
  }
}
