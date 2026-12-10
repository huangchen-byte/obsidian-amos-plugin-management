import builtinsData from "./builtins-data.json";

// Offline Chinese reference data: 10,314 entries (2026-11-13 snapshot). See THIRD_PARTY_NOTICES.md.
// Offline references; personal notes and generated caches retain priority.
type BuiltinTuple = [string, string];
type BuiltinEntry = [string, BuiltinTuple];

let cachedBuiltins: Map<string, BuiltinTuple> | null = null;

function getBuiltinsMap(): Map<string, BuiltinTuple> {
  if (!cachedBuiltins) {
    const raw: unknown = builtinsData;
    const entries = (typeof raw === "string" ? JSON.parse(raw) : raw) as BuiltinEntry[];
    cachedBuiltins = new Map<string, BuiltinTuple>(entries);
  }
  return cachedBuiltins;
}

export const BUILTINS: ReadonlyMap<string, BuiltinTuple> = {
  get size() {
    return getBuiltinsMap().size;
  },
  get(key: string) {
    return getBuiltinsMap().get(key);
  },
  has(key: string) {
    return getBuiltinsMap().has(key);
  },
  forEach(callbackfn, thisArg) {
    getBuiltinsMap().forEach((value, key) => {
      callbackfn.call(thisArg, value, key, BUILTINS);
    });
  },
  entries() {
    return getBuiltinsMap().entries();
  },
  keys() {
    return getBuiltinsMap().keys();
  },
  values() {
    return getBuiltinsMap().values();
  },
  [Symbol.iterator]() {
    return getBuiltinsMap()[Symbol.iterator]();
  },
};
