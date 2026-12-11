import type { App, PluginManifest } from "obsidian";

export interface PopoutWindowRecord {
  win?: { closed?: boolean; document?: Document };
}

export interface ObsidianSettingInternals {
  activeTab?: { id: string; containerEl?: HTMLElement };
  modalEl?: HTMLElement;
  win?: { closed?: boolean; document?: Document };
  popoutStorageKey?: string | null;
  popout?: PopoutWindowRecord | null;
  open?: (...args: unknown[]) => unknown;
  close?: (...args: unknown[]) => unknown;
  openTabById?: (id: string) => unknown;
  getPopoutWindow?: () => { closed?: boolean; document?: Document } | null;
  isInPopoutWindow?: () => boolean;
}

export interface ObsidianPluginsInternals {
  manifests?: Record<string, PluginManifest & { dir?: string }>;
  enabledPlugins?: Set<string>;
  plugins?: Record<string, unknown>;
  updates?: Record<string, unknown>;
}

export interface ObsidianAppInternals {
  setting?: ObsidianSettingInternals;
  plugins?: ObsidianPluginsInternals;
  customCss?: { theme?: string };
}

export function getAppSetting(app: App | unknown): ObsidianSettingInternals | null {
  return (app as ObsidianAppInternals | null | undefined)?.setting ?? null;
}

export function getSettingDocument(app: App | unknown): Document | null {
  const setting = getAppSetting(app);
  if (!setting) return null;
  const popoutWin = typeof setting.getPopoutWindow === "function" ? setting.getPopoutWindow() : null;
  const candidates: Array<Document | undefined | null> = [
    popoutWin && !popoutWin.closed ? popoutWin.document : null,
    setting.popout?.win && !setting.popout.win.closed ? setting.popout.win.document : null,
    setting.win && !setting.win.closed ? setting.win.document : null,
    setting.modalEl?.ownerDocument,
    setting.activeTab?.containerEl?.ownerDocument,
  ];
  for (const doc of candidates) {
    if (doc && !doc.defaultView?.closed) return doc;
  }
  return null;
}

export function getAppPlugins(app: App | unknown): ObsidianPluginsInternals | null {
  return (app as ObsidianAppInternals | null | undefined)?.plugins ?? null;
}

export function getCurrentThemeName(app: App | unknown): string {
  return (app as ObsidianAppInternals | null | undefined)?.customCss?.theme || "";
}

export function getFloatingSplit(app: App | unknown): unknown {
  return (app as { workspace?: { floatingSplit?: unknown } } | null | undefined)?.workspace?.floatingSplit;
}

type AnyFn = (this: unknown, ...args: unknown[]) => unknown;
type MethodHook = (next: AnyFn, receiver: unknown, args: unknown[]) => unknown;

interface HookChain {
  original: AnyFn;
  hadOwn: boolean;
  dispatcher: AnyFn;
  hooks: MethodHook[];
}

const hookedTargets = new WeakMap<object, Map<PropertyKey, HookChain>>();

/**
 * Installs a composable, order-independent method hook on an Obsidian internal object.
 * Multiple controllers can hook and release the same method in any order without clobbering each other.
 */
export function hookMethod<T extends object, K extends keyof T>(
  target: T,
  key: K,
  hook: MethodHook,
): () => void {
  const recordTarget = target as Record<PropertyKey, unknown>;
  let targetMap = hookedTargets.get(target);
  let chain = targetMap?.get(key);

  if (!chain) {
    const current = recordTarget[key];
    if (typeof current !== "function") return () => {};
    const original = current as AnyFn;
    const hadOwn = Object.prototype.hasOwnProperty.call(target, key);
    const hooks: MethodHook[] = [];

    const dispatcher: AnyFn = function (this: unknown, ...args: unknown[]) {
      const dispatch = (index: number, receiver: unknown, callArgs: unknown[]): unknown => {
        if (index < 0) return Reflect.apply(original, receiver, callArgs);
        const fn = hooks[index];
        return fn((...nextArgs: unknown[]) => dispatch(index - 1, receiver, nextArgs), receiver, callArgs);
      };
      return dispatch(hooks.length - 1, this, args);
    };

    chain = { original, hadOwn, dispatcher, hooks };
    if (!targetMap) {
      targetMap = new Map();
      hookedTargets.set(target, targetMap);
    }
    targetMap.set(key, chain);
    recordTarget[key] = dispatcher;
  }

  chain.hooks.push(hook);
  let disposed = false;

  return () => {
    if (disposed) return;
    disposed = true;
    const activeChain = hookedTargets.get(target)?.get(key);
    if (!activeChain) return;
    const idx = activeChain.hooks.lastIndexOf(hook);
    if (idx >= 0) activeChain.hooks.splice(idx, 1);
    if (activeChain.hooks.length === 0) {
      hookedTargets.get(target)?.delete(key);
      if (recordTarget[key] === activeChain.dispatcher) {
        if (activeChain.hadOwn) recordTarget[key] = activeChain.original;
        else delete recordTarget[key];
      }
    }
  };
}
