import type { Library, Namespace } from "../core/library.ts";
import { h } from "./dom.ts";
import { documentation, memberName, namespaceLabels, otherNamespace } from "./names.ts";

export function addTooltip(area: HTMLElement, library: Library, namespace: () => Namespace) {
  const tip = h("div", { className: "tooltip", hidden: true });
  document.body.append(tip);
  const hide = () => (tip.hidden = true);
  area.addEventListener("pointerover", (event) => {
    const target = (event.target as HTMLElement).closest<HTMLElement>("[data-id], [data-value]");
    if (!target || event.pointerType === "touch") return hide();
    const { id, value } = target.dataset;
    if (value) tip.replaceChildren(h("p", null, h("small", null, "Value"), h("b", null, value)));
    else {
      const symbol = library.symbols[+id!];
      const other = otherNamespace(namespace());
      const doc = documentation(library, namespace(), symbol);
      tip.replaceChildren(
        h("p", null, h("small", null, namespaceLabels[other]), h("b", null, memberName(library, other, symbol))),
        doc && !target.classList.contains("declaration") ? h("p", { className: "about-doc" }, doc) : "",
      );
    }
    tip.hidden = false;
    const box = target.getBoundingClientRect();
    const above = box.top - tip.offsetHeight - 6;
    tip.style.left = `${Math.max(8, Math.min(box.left, innerWidth - tip.offsetWidth - 8))}px`;
    tip.style.top = `${above > 8 ? above : box.bottom + 6}px`;
  });
  area.addEventListener("pointerleave", hide);
  area.addEventListener("scroll", hide);
  area.addEventListener("click", hide);
}
