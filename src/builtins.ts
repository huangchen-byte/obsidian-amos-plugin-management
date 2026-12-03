import builtinsData from "./builtins-data.json";

// Offline Chinese reference data: 10,314 entries (2026-11-13 snapshot). See THIRD_PARTY_NOTICES.md.
// Offline references; personal notes and generated caches retain priority.
export const BUILTINS = new Map<string, [string, string]>(
  builtinsData as Array<[string, [string, string]]>,
);
