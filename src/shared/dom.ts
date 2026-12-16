export function element<K extends keyof HTMLElementTagNameMap>(
  doc: Document,
  tag: K,
  className = "",
  text = "",
): HTMLElementTagNameMap[K] {
  const node = doc.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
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
