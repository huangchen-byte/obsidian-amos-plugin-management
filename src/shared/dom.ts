interface ObsidianWindow extends Window {
  createEl?: typeof createEl;
  createSvg?: typeof createSvg;
}

export function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const win = doc.defaultView as ObsidianWindow | null;
  const info: DomElementInfo = {};
  if (className) info.cls = className;
  if (text) info.text = text;
  if (win && typeof win.createEl === "function") {
    return win.createEl(tag, info);
  }
  return createEl(tag, info);
}

export function svgElement<K extends keyof SVGElementTagNameMap>(
  doc: Document,
  tag: K,
  attr?: Record<string, string>,
  cls?: string,
): SVGElementTagNameMap[K] {
  const win = doc.defaultView as ObsidianWindow | null;
  const info: SvgElementInfo = {};
  if (cls) info.cls = cls;
  if (attr) info.attr = attr;
  if (win && typeof win.createSvg === "function") {
    return win.createSvg(tag, info);
  }
  return createSvg(tag, info);
}

export function createButton(
  doc: Document,
  text: string,
  onClick: (event: MouseEvent) => void,
  className = "",
): HTMLButtonElement {
  const button = element(doc, "button", className, text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

export function setSelectOptions(select: HTMLSelectElement, options: Array<[string, string]>): void {
  select.replaceChildren();
  for (const [value, text] of options) {
    const option = element(select.ownerDocument, "option", "", text);
    option.value = value;
    select.append(option);
  }
}

export function formatDate(ms: number | null | undefined): string {
  if (!Number.isFinite(ms) || (ms ?? 0) <= 0) return "—";
  const date = new Date(ms!);
  if (Number.isNaN(date.getTime())) return "—";
  const pad = (value: number) => String(value).padStart(2, "0");
  return `${date.getFullYear()}/${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
}
