export type MutableRecord = Record<string, unknown>;

export function isRecord(value: unknown): value is MutableRecord {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function invalidRecordPath(
  record: MutableRecord,
  allowedKeys: ReadonlySet<string>,
  path: string,
): string | undefined {
  const prototype = Object.getPrototypeOf(record);
  if (prototype !== Object.prototype && prototype !== null) {
    return path;
  }
  const keys = Reflect.ownKeys(record);
  const descriptors = Object.getOwnPropertyDescriptors(record);
  for (const [index, key] of keys.entries()) {
    if (typeof key !== "string") {
      return `${path}.{${index}}`;
    }
    const descriptor = descriptors[key];
    if (
      !descriptor?.enumerable ||
      !("value" in descriptor) ||
      !allowedKeys.has(key)
    ) {
      return `${path}.{${index}}`;
    }
  }
  return undefined;
}

export function cloneRecord(value: MutableRecord): MutableRecord {
  const clone: MutableRecord = {};
  const descriptors = Object.getOwnPropertyDescriptors(value);
  for (const key of Object.keys(descriptors)) {
    const descriptor = descriptors[key];
    if (descriptor && "value" in descriptor && descriptor.value !== undefined) {
      Object.defineProperty(clone, key, {
        configurable: true,
        enumerable: true,
        writable: true,
        value: descriptor.value,
      });
    }
  }
  return clone;
}
