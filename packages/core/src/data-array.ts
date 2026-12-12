// Do not dispatch an iterator supplied by the input or read inherited slots.
export function* dataEntries(
  input: readonly unknown[],
): Generator<[number, unknown]> {
  const length = input.length;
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
