import { createButton, element } from "../shared";
import type { CardHandle, CollapsibleCardHandle, SectionHandle } from "./types";

export function createCard(el: HTMLElement, title: string, description = ""): CardHandle {
  const doc = el.ownerDocument;
  const card = element(doc, "section", "pzn-card");
  const head = element(doc, "div", "pzn-card-head");
  const titleEl = element(doc, "h3", "pzn-card-title", title);
  const desc = element(doc, "p", "pzn-card-desc", description);
  desc.hidden = !description;
  head.append(titleEl, desc);
  const body = element(doc, "div", "pzn-card-body");
  card.append(head, body);
  el.append(card);
  return { card, head, title: titleEl, desc, body };
}

function bindDisclosureKeys(
  details: HTMLDetailsElement,
  summary: HTMLElement,
  opened: Map<string, boolean>,
  id: string,
): void {
  details.addEventListener("toggle", () => {
    opened.set(id, details.open);
  });
  summary.addEventListener("keydown", (event) => {
    if (event.key === "ArrowRight" || event.key === "ArrowLeft") {
      event.preventDefault();
      details.open = event.key === "ArrowRight";
      opened.set(id, details.open);
    }
  });
}

export function createCollapsibleCard(
  el: HTMLElement,
  opened: Map<string, boolean>,
  id: string,
  title: string,
  description = "",
  initial = true,
): CollapsibleCardHandle {
  const doc = el.ownerDocument;
  const details = element(doc, "details", "pzn-card pzn-card-collapsible");
  details.open = opened.get(id) ?? initial;
  const head = element(doc, "summary", "pzn-card-head");
  const headText = element(doc, "div", "pzn-card-head-text");
  const titleEl = element(doc, "h3", "pzn-card-title", title);
  const desc = element(doc, "p", "pzn-card-desc", description);
  desc.hidden = !description;
  headText.append(titleEl, desc);
  head.append(headText);
  const body = element(doc, "div", "pzn-card-body");
  details.append(head, body);
  bindDisclosureKeys(details, head, opened, id);
  el.append(details);
  return { details, card: details, head, title: titleEl, desc, body };
}

export function createStatusCard(el: HTMLElement): HTMLElement {
  const card = element(el.ownerDocument, "div", "pzn-status-card");
  el.append(card);
  return card;
}

export function createCollapsibleSection(
  el: HTMLElement,
  opened: Map<string, boolean>,
  id: string,
  title: string,
  description: string,
  initial = false,
): SectionHandle {
  const doc = el.ownerDocument;
  const details = element(doc, "details", "ba-settings-section pzn-disclosure");
  details.open = opened.get(id) ?? initial;
  const summary = element(doc, "summary");
  const label = element(doc, "span", "ba-section-label");
  label.append(
    element(doc, "span", "ba-section-title", title),
    element(doc, "span", "ba-section-description", description),
  );
  const caption = label.lastElementChild as HTMLElement;
  summary.append(label);
  details.append(summary);
  bindDisclosureKeys(details, summary, opened, id);
  const body = element(doc, "div", "ba-section-body");
  details.append(body);
  el.append(details);
  return { details, caption, body };
}

export function createConflictBanner(doc: Document, conflictId: string, detail: string): HTMLElement {
  const banner = element(doc, "div", "ba-conflict-banner");
  banner.setAttribute("role", "alert");
  banner.append(
    element(doc, "strong", "", `检测到旧版插件「${conflictId}」仍在启用`),
    element(doc, "p", "", detail),
  );
  return banner;
}

export interface FilterToolbarOptions<T extends string> {
  groupAriaLabel: string;
  filters: ReadonlyArray<readonly [T, string]>;
  searchPlaceholder: string;
  searchAriaLabel: string;
  initialQuery: string;
  onFilterChange: (mode: T) => void;
  onQueryChange: (query: string) => void;
}

export interface FilterToolbarHandle<T extends string> {
  toolbar: HTMLElement;
  filterButtons: Record<T, HTMLButtonElement>;
  searchInput: HTMLInputElement;
}

export function createFilterToolbar<T extends string>(
  doc: Document,
  options: FilterToolbarOptions<T>,
): FilterToolbarHandle<T> {
  const toolbar = element(doc, "div", "pzn-notes-toolbar");
  const filterGroup = element(doc, "div", "pzn-filter-pills");
  filterGroup.setAttribute("role", "group");
  filterGroup.setAttribute("aria-label", options.groupAriaLabel);

  const filterButtons = {} as Record<T, HTMLButtonElement>;
  for (const [mode, label] of options.filters) {
    const btn = createButton(doc, label, () => options.onFilterChange(mode), "pzn-filter-pill");
    btn.dataset.filter = mode;
    btn.setAttribute("aria-pressed", "false");
    filterGroup.append(btn);
    filterButtons[mode] = btn;
  }

  const searchInput = element(doc, "input", "pzn-notes-search");
  searchInput.type = "search";
  searchInput.placeholder = options.searchPlaceholder;
  searchInput.setAttribute("aria-label", options.searchAriaLabel);
  searchInput.value = options.initialQuery;
  searchInput.addEventListener("input", () => options.onQueryChange(searchInput.value));

  toolbar.append(filterGroup, searchInput);
  return { toolbar, filterButtons, searchInput };
}

export interface TaskProgressBarHandle {
  container: HTMLElement;
  text: HTMLElement;
  cancelButton: HTMLButtonElement;
}

export function createTaskProgressBar(
  doc: Document,
  cancelLabel: string,
  onCancel: () => void,
  hidden = false,
): TaskProgressBarHandle {
  const container = element(doc, "div", "pzn-task");
  const text = element(doc, "span");
  text.setAttribute("role", "status");
  const cancelButton = createButton(doc, cancelLabel, onCancel, "pzn-text-button");
  container.append(text, cancelButton);
  container.hidden = hidden;
  return { container, text, cancelButton };
}

export interface PluginTileOptions {
  className?: string;
  pluginId: string;
  status: string;
  name: string;
  badgeText: string;
  badgeClass: string;
  alias?: string;
  description: string;
  descriptionMissing?: boolean;
  hint?: string;
}

export function createPluginTile(
  doc: Document,
  options: PluginTileOptions,
): { tile: HTMLElement; actions: HTMLElement } {
  const tile = element(doc, "article", options.className ? `pzn-note-tile ${options.className}` : "pzn-note-tile");
  tile.dataset.status = options.status;
  tile.dataset.pluginId = options.pluginId;

  const head = element(doc, "div", "pzn-note-tile-head");
  const nameEl = element(doc, "div", "pzn-note-tile-name", options.name || options.pluginId);
  nameEl.title = `${options.name} (${options.pluginId})`;
  const badge = element(doc, "span", options.badgeClass, options.badgeText);
  head.append(nameEl, badge);

  const body = element(doc, "div", "pzn-note-tile-body");
  if (options.alias) {
    const aliasEl = element(doc, "div", "pzn-note-tile-alias", options.alias);
    aliasEl.title = options.alias;
    body.append(aliasEl);
  }
  const descEl = element(
    doc,
    "p",
    options.descriptionMissing ? "pzn-note-tile-desc is-missing" : "pzn-note-tile-desc",
    options.description,
  );
  descEl.title = options.description;
  body.append(descEl);
  if (options.hint) {
    body.append(element(doc, "span", "pzn-note-tile-hint", options.hint));
  }

  const actions = element(doc, "div", "pzn-note-tile-actions");
  tile.append(head, body, actions);
  return { tile, actions };
}
