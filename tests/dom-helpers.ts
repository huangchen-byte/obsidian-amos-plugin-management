// Minimal Obsidian DOM helpers for tests running under jsdom.
interface ElementInfo {
  cls?: string | string[];
  text?: string;
  attr?: Record<string, string | number | boolean | null>;
}

function applyElementInfo(el: Element, options?: ElementInfo): void {
  if (!options) return;
  if (options.cls) {
    const cls = Array.isArray(options.cls) ? options.cls.join(" ") : options.cls;
    el.setAttribute("class", cls);
  }
  if (options.text !== undefined) el.textContent = options.text;
  if (options.attr) {
    for (const [key, value] of Object.entries(options.attr)) {
      if (value === null || value === false) continue;
      el.setAttribute(key, value === true ? "" : String(value));
    }
  }
}

if (typeof HTMLElement !== "undefined") {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.createEl = function (this: HTMLElement, tag: keyof HTMLElementTagNameMap, options?: ElementInfo) {
    const child = this.ownerDocument.createElement(tag);
    applyElementInfo(child, options);
    this.append(child);
    return child;
  };
  proto.createSpan = function (this: HTMLElement, options?: ElementInfo) {
    return (proto.createEl as (this: HTMLElement, tag: string, opts?: unknown) => HTMLElement).call(
      this,
      "span",
      options,
    );
  };
  proto.createDiv = function (this: HTMLElement, options?: ElementInfo) {
    return (proto.createEl as (this: HTMLElement, tag: string, opts?: unknown) => HTMLElement).call(
      this,
      "div",
      options,
    );
  };
  proto.empty = function (this: HTMLElement) {
    this.replaceChildren();
  };
  proto.addClass = function (this: HTMLElement, cls: string) {
    this.classList.add(cls);
  };
  proto.setCssStyles = function (this: HTMLElement, styles: Partial<CSSStyleDeclaration>) {
    for (const [key, value] of Object.entries(styles)) {
      if (value !== undefined) {
        (this.style as unknown as Record<string, unknown>)[key] = value;
      }
    }
  };
  proto.setCssProps = function (this: HTMLElement, props: Record<string, string>) {
    for (const [key, value] of Object.entries(props)) {
      this.style.setProperty(key, value);
    }
  };
}

if (typeof document !== "undefined") {
  const g = globalThis as unknown as {
    createEl?: (tag: keyof HTMLElementTagNameMap, options?: ElementInfo) => HTMLElement;
    createSvg?: (tag: keyof SVGElementTagNameMap, options?: ElementInfo) => SVGElement;
  };
  g.createEl = (tag, options) => {
    const el = document.createElement(tag);
    applyElementInfo(el, options);
    return el;
  };
  g.createSvg = (tag, options) => {
    const el = document.createElementNS("http://www.w3.org/2000/svg", tag);
    applyElementInfo(el, options);
    return el;
  };
}
