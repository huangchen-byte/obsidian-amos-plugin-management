/** Treat persisted configuration and remote JSON as untrusted data. */
export function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

/** Creates a null-prototype dictionary with strict typing. */
export function createNullRecord<V>(): Record<string, V> {
  return Object.create(null) as Record<string, V>;
}

/** Clones and merges entries into a fresh null-prototype dictionary. */
export function mergeNullRecord<V>(
  ...sources: Array<Partial<Record<string, V>> | null | undefined>
): Record<string, V> {
  const target = createNullRecord<V>();
  for (const source of sources) {
    if (!source) continue;
    for (const [key, value] of Object.entries(source)) {
      if (value !== undefined) target[key] = value;
    }
  }
  return target;
}
