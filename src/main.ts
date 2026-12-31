import "@fontsource-variable/jetbrains-mono";
import "./style.css";
import type { Library, Namespace, Symbol } from "./core/library.ts";
import { Search } from "./core/search.ts";
import type { Unpicker } from "./core/unpick.ts";
import { load } from "./data.ts";
import { Decompiler } from "./decompiler.ts";
import type { Source } from "./decompiler.worker.ts";
import { exportProject } from "./export.ts";
import { CodeView } from "./ui/code.ts";
import { h } from "./ui/dom.ts";
import { linkTo, memberName, namespaceLabels, parseLink, shortClass, topLevel } from "./ui/names.ts";
import { Panel } from "./ui/panel.ts";
import { SearchBox } from "./ui/search.ts";
import { addTooltip } from "./ui/tooltip.ts";
import { Tree } from "./ui/tree.ts";

let namespace: Namespace = localStorage.getItem("names") === "mcp" ? "mcp" : "feather";

const app = document.querySelector<HTMLDivElement>("#app")!;
const box = new SearchBox();
const code = new CodeView();
const status = h("p", { className: "status" });
const bar = h("div", { className: "bar" });
const menu = h("button", { className: "menu", ariaLabel: "Show classes" }, "Classes");
const toggles = (["feather", "mcp"] as const).map((value) => {
  const button = h("button", { ariaPressed: String(value === namespace) }, namespaceLabels[value]);
  button.addEventListener("click", () => setNamespace(value));
  return { value, button };
});
const intro = h(
  "div",
  { className: "intro" },
  h("h1", null, "Minecraft 1.8.9, in Feather names"),
  h("p", null, "Look up anything by the name you already know, and read the code it belongs to."),
);
const examples = h("div", { className: "examples" }, ...["thePlayer", "C03PacketPlayer", "Entity.posX", "func_71407_l", '"key.sprint"'].map(example));
const downloads = ["Download", "Download it all for IntelliJ"].map((label) => {
  const button = h("button", { className: "download", title: "The whole game as a project you can open in IntelliJ", disabled: true }, label);
  return { label, button };
});

app.append(
  h(
    "header",
    { className: "top" },
    menu,
    h("a", { href: "#/", className: "home" }, h("img", { src: "./icon.svg", alt: "" }), "feather-search"),
    box.element,
    h("div", { className: "names", title: "Which names to show the code in" }, ...toggles.map(({ button }) => button)),
    downloads[0].button,
    h("a", { href: "https://github.com/DirectivesMods/feather-search", className: "github" }, "GitHub"),
  ),
  bar,
  intro,
  examples,
  downloads[1].button,
  status,
);

function example(text: string) {
  const button = h("button", null, text);
  button.addEventListener("click", () => box.query(text));
  return button;
}

function progress(fraction: number) {
  bar.style.transform = `scaleX(${fraction})`;
  status.textContent = `Downloading Minecraft from Mojang, ${Math.round(fraction * 100)}%. This only happens once.`;
}

let refresh = () => {};

function setNamespace(value: Namespace) {
  if (value === namespace) return;
  namespace = value;
  localStorage.setItem("names", value);
  for (const toggle of toggles) toggle.button.ariaPressed = String(toggle.value === value);
  refresh();
}

function start(library: Library, unpicker: Unpicker, feather: string) {
  const decompiler = new Decompiler(library, unpicker);
  const sources = new Map<string, Promise<Source>>();
  const tree = new Tree(library, open);
  const panel = new Panel(library, open);
  app.append(tree.element, code.element, panel.element);
  tree.build(namespace);
  addTooltip(code.element, library, () => namespace);

  let shown = "";

  async function show(symbol: Symbol | undefined, focus?: Symbol, through?: number) {
    document.body.classList.toggle("reading", symbol !== undefined);
    document.body.classList.remove("browsing");
    if (!symbol) {
      shown = "";
      document.title = "feather-search";
      return;
    }
    const name = topLevel(library.className(namespace, symbol.owner));
    const top = library.findClass(namespace, name)!;
    const title = shortClass(name);
    document.title = `${symbol.kind === "class" ? title : `${title}.${memberName(library, namespace, symbol)}`} · feather-search`;
    tree.reveal(top, namespace);
    panel.show(focus ?? symbol, namespace, focus ? library.calledThrough(focus.id, symbol.id) : through);

    const key = `${namespace} ${name}`;
    if (shown !== key) {
      shown = key;
      const waiting = setTimeout(() => shown === key && code.message(`Decompiling ${title}…`), 120);
      try {
        if (!sources.has(key)) sources.set(key, decompiler.decompile(namespace, name));
        const source = await sources.get(key)!;
        if (shown === key) code.show(library, namespace, source);
      } catch (error) {
        if (shown === key) code.message(`Couldn't decompile ${title}. ${(error as Error).message}`);
      } finally {
        clearTimeout(waiting);
      }
      if (shown !== key) return;
    }
    if (focus) code.focus(focus, symbol);
    else code.focus(symbol);
  }

  function open(symbol: Symbol, focus?: Symbol, through?: number) {
    history.pushState({ focus: focus?.id, through }, "", location.pathname + linkTo(library, symbol));
    void show(symbol, focus, through);
  }

  function showLocation() {
    const { focus, through }: { focus?: number; through?: number } = history.state ?? {};
    void show(parseLink(library, location.hash), focus === undefined ? undefined : library.symbols[focus], through);
  }

  code.element.addEventListener("click", (event) => {
    const link = (event.target as HTMLElement).closest<HTMLElement>("a[data-id]");
    if (!link || event.metaKey || event.ctrlKey || event.shiftKey) return;
    event.preventDefault();
    if (getSelection()?.isCollapsed !== false) open(library.symbols[+link.dataset.id!], undefined, +link.dataset.through!);
  });

  async function download() {
    const names = namespace;
    const label = (text?: string) => downloads.forEach(({ label, button }) => (button.textContent = text ?? label));
    downloads.forEach(({ button }) => (button.disabled = true));
    try {
      const project = await exportProject(library, unpicker, feather, names, (done) => label(`Decompiling ${Math.floor(done * 100)}%`));
      const url = URL.createObjectURL(project);
      h("a", { href: url, download: `minecraft-1.8.9-${names}.zip` }).click();
      setTimeout(() => URL.revokeObjectURL(url), 60000);
      label();
    } catch (error) {
      console.error(error);
      label("Download failed");
    }
    downloads.forEach(({ button }) => (button.disabled = false));
  }

  for (const { button } of downloads) {
    button.disabled = false;
    button.addEventListener("click", download);
  }

  refresh = () => {
    tree.build(namespace);
    showLocation();
  };

  addEventListener("popstate", showLocation);
  box.connect({ library, search: new Search(library), namespace: () => namespace, open });
  menu.addEventListener("click", () => document.body.classList.toggle("browsing"));
  const build = feather.replace("1.8.9+", "").replace(".", " ");
  status.textContent = `Feather ${build}, MCP stable 22. The game is downloaded from Mojang and decompiled in your browser.`;
  showLocation();
}

status.textContent = "Loading…";
if (location.hash.length > 2) document.body.classList.add("reading", "opening");
const query = new URLSearchParams(location.search).get("q");
if (query) box.query(query);

try {
  const { library, unpicker, feather } = await load(progress);
  document.body.classList.remove("opening");
  start(library, unpicker, feather);
  document.body.classList.add("loaded");
} catch (error) {
  status.textContent = `Couldn't load Minecraft 1.8.9. ${(error as Error).message}`;
  document.body.classList.add("failed");
}
