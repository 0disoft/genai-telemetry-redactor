export const ARRAY_LIMIT_EXCEEDED = Symbol("max_array_length_exceeded");

// Do not dispatch an iterator supplied by the input or read inherited slots.
export function* dataEntries(
  input: readonly unknown[],
  maxArrayLength = 1_000,
): Generator<[number, unknown]> {
  const length = input.length;
  if (length > maxArrayLength) throw ARRAY_LIMIT_EXCEEDED;
  if (Reflect.ownKeys(input).length !== length + 1) {
    throw new TypeError("Expected a dense data array.");
  }
  for (let index = 0; index < length; index++) {
    const slot = Object.getOwnPropertyDescriptor(input, index);
    if (!slot?.enumerable || !("value" in slot)) {
      throw new TypeError("Expected an own array data property.");
    }
    yield [index, slot.value];
  }
}
