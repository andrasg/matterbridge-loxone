import type { Control } from 'loxone-ts-api/structure';

/**
 * Reads an own property of a value that is not typed, such as a part of the structure file.
 *
 * Edge cases:
 *  - returns undefined when the value is not an object or array
 *  - inherited properties are ignored
 *
 * @param {unknown} value The value to read from.
 * @param {string} key The property name.
 *
 * @returns {unknown} The property value, or undefined when the property does not exist.
 */
export function getProperty(value: unknown, key: string): unknown {
  if (typeof value !== 'object' || value === null || !Object.hasOwn(value, key)) return undefined;
  return Reflect.get(value, key);
}

/**
 * Reads a field from the `details` section of a control in the structure file.
 *
 * loxone-ts-api types `details` as `unknown` because its fields depend on the control type, so callers must validate the result.
 *
 * @param {Control} control The Loxone control.
 * @param {string} key The name of the field in `details`.
 *
 * @returns {unknown} The field value, or undefined when the control has no such field.
 */
export function getDetail(control: Control, key: string): unknown {
  return getProperty(control.structureSection.details, key);
}
