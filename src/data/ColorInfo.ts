import type { LoxoneTextEvent } from 'loxone-ts-api/events';
import { rgbColorToXYColor, xyColorToRgbColor } from 'matterbridge/utils';

export type LoxoneColorKind = 'hsv' | 'temp';

// Matter stores CIE x and y as value * 65536, capped at 65279 (0.996).
const MATTER_XY_SCALE = 65_536;
const MATTER_XY_MAX = 65_279;

/**
 * Parses and converts the text value of a Loxone `ColorPickerV2` `color` state.
 *
 * The text is formatted either as:
 * - `hsv(<hue 0-360>,<saturation 0-100>,<brightness 0-100>)`
 * - `temp(<brightness 0-100>,<kelvin>)`
 */
class ColorInfo {
  kind: LoxoneColorKind | undefined;
  /** Loxone hue 0-360 (only for `hsv`). */
  hue = 0;
  /** Loxone saturation 0-100 (only for `hsv`). */
  saturation = 0;
  /** Loxone brightness 0-100. */
  brightness = 0;
  /** Color temperature in Kelvin (only for `temp`). */
  kelvin = 0;

  static fromText(text: string | undefined): ColorInfo | undefined {
    if (text === undefined) return undefined;

    const info = new ColorInfo();
    const trimmed = text.trim();

    const hsvMatch = /^hsv\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/i.exec(trimmed);
    if (hsvMatch) {
      info.kind = 'hsv';
      info.hue = Number(hsvMatch[1]);
      info.saturation = Number(hsvMatch[2]);
      info.brightness = Number(hsvMatch[3]);
      return info;
    }

    const tempMatch = /^temp\(\s*([\d.]+)\s*,\s*([\d.]+)\s*\)$/i.exec(trimmed);
    if (tempMatch) {
      info.kind = 'temp';
      info.brightness = Number(tempMatch[1]);
      info.kelvin = Number(tempMatch[2]);
      return info;
    }

    return undefined;
  }

  static fromEvent(event: LoxoneTextEvent | undefined): ColorInfo | undefined {
    return ColorInfo.fromText(event?.text);
  }
}

/**
 * Converts a Loxone hue (0-360) to a Matter hue (0-254).
 * @param {number} hue The Loxone hue (0-360).
 * @returns {number} The Matter hue (0-254).
 */
export function loxoneHueToMatter(hue: number): number {
  return clamp(Math.round((hue * 254) / 360), 0, 254);
}

/**
 * Converts a Matter hue (0-254) to a Loxone hue (0-360).
 * @param {number} hue The Matter hue (0-254).
 * @returns {number} The Loxone hue (0-360).
 */
export function matterHueToLoxone(hue: number): number {
  return clamp(Math.round((hue * 360) / 254), 0, 360);
}

/**
 * Converts a Loxone saturation (0-100) to a Matter saturation (0-254).
 * @param {number} saturation The Loxone saturation (0-100).
 * @returns {number} The Matter saturation (0-254).
 */
export function loxoneSaturationToMatter(saturation: number): number {
  return clamp(Math.round((saturation * 254) / 100), 0, 254);
}

/**
 * Converts a Matter saturation (0-254) to a Loxone saturation (0-100).
 * @param {number} saturation The Matter saturation (0-254).
 * @returns {number} The Loxone saturation (0-100).
 */
export function matterSaturationToLoxone(saturation: number): number {
  return clamp(Math.round((saturation * 100) / 254), 0, 100);
}

/**
 * Converts Kelvin to Matter color temperature in mireds.
 * @param {number} kelvin The color temperature in Kelvin.
 * @returns {number} The color temperature in mireds, or 0 if the input is not a positive finite number.
 */
export function kelvinToMireds(kelvin: number): number {
  if (!Number.isFinite(kelvin) || kelvin <= 0) return 0;
  return Math.round(1_000_000 / kelvin);
}

/**
 * Converts Matter color temperature in mireds to Kelvin.
 * @param {number} mireds The color temperature in mireds.
 * @returns {number} The color temperature in Kelvin, or 0 if the input is not a positive finite number.
 */
export function miredsToKelvin(mireds: number): number {
  if (!Number.isFinite(mireds) || mireds <= 0) return 0;
  return Math.round(1_000_000 / mireds);
}

/**
 * Converts Matter CIE xy coordinates to a Loxone hue and saturation.
 *
 * Edge cases:
 *  - returns hue 0 and saturation 0 for a non-positive y, which has no colour
 *
 * @param {number} currentX The Matter currentX attribute (0-65279, x * 65536).
 * @param {number} currentY The Matter currentY attribute (0-65279, y * 65536).
 *
 * @returns {{ hue: number, saturation: number }} The Loxone hue (0-359) and saturation (0-100).
 */
export function matterXyToLoxoneHueSaturation(currentX: number, currentY: number): { hue: number; saturation: number } {
  const y = currentY / MATTER_XY_SCALE;
  if (!Number.isFinite(y) || y <= 0) return { hue: 0, saturation: 0 };
  const { r, g, b } = xyColorToRgbColor(currentX / MATTER_XY_SCALE, y);
  const max = Math.max(r, g, b);
  const delta = max - Math.min(r, g, b);
  if (max === 0 || delta === 0) return { hue: 0, saturation: 0 };
  let sector: number;
  if (max === r) sector = (g - b) / delta;
  else if (max === g) sector = (b - r) / delta + 2;
  else sector = (r - g) / delta + 4;
  const hue = (Math.round(sector * 60) + 360) % 360;
  return { hue, saturation: Math.round((delta / max) * 100) };
}

/**
 * Converts a Loxone hue and saturation to Matter CIE xy coordinates, at full brightness.
 *
 * @param {number} hue The Loxone hue (0-360).
 * @param {number} saturation The Loxone saturation (0-100).
 *
 * @returns {{ currentX: number, currentY: number }} The Matter currentX and currentY attributes (0-65279).
 */
export function loxoneHueSaturationToMatterXy(hue: number, saturation: number): { currentX: number; currentY: number } {
  const s = clamp(saturation, 0, 100) / 100;
  const channel = (n: number): number => {
    const k = (n + (((hue % 360) + 360) % 360) / 60) % 6;
    return Math.round(255 * (1 - s * Math.max(0, Math.min(k, 4 - k, 1))));
  };
  const { x, y } = rgbColorToXYColor({ r: channel(5), g: channel(3), b: channel(1) });
  return {
    currentX: clamp(Math.round(x * MATTER_XY_SCALE), 0, MATTER_XY_MAX),
    currentY: clamp(Math.round(y * MATTER_XY_SCALE), 0, MATTER_XY_MAX),
  };
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), max);
}

export { ColorInfo };
