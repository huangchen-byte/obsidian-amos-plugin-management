// Minimal Obsidian DOM helpers for tests running under jsdom.
if (typeof HTMLElement !== "undefined") {
  const proto = HTMLElement.prototype as unknown as Record<string, unknown>;
  proto.createEl = function (
    this: HTMLElement,
    tag: keyof HTMLElementTagNameMap,
    options?: { cls?: string; text?: string },
  ) {
    const child = this.ownerDocument.createElement(tag);
    if (options?.cls) child.className = options.cls;
    if (options?.text) child.textContent = options.text;
    this.append(child);
    return child;
  };
  proto.createSpan = function (this: HTMLElement, options?: { cls?: string; text?: string }) {
    return (proto.createEl as (this: HTMLElement, tag: string, opts?: unknown) => HTMLElement).call(this, "span", options);
  };
  proto.createDiv = function (this: HTMLElement, options?: { cls?: string; text?: string }) {
    return (proto.createEl as (this: HTMLElement, tag: string, opts?: unknown) => HTMLElement).call(this, "div", options);
  };
  proto.empty = function (this: HTMLElement) {
    this.replaceChildren();
  };
  proto.addClass = function (this: HTMLElement, cls: string) {
    this.classList.add(cls);
  };
}

if (typeof document !== "undefined") {
  (globalThis as unknown as { createEl?: (tag: keyof HTMLElementTagNameMap) => HTMLElement }).createEl = (tag) =>
    document.createElement(tag);
}
