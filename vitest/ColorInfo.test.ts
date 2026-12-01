import {
  ColorInfo,
  clamp,
  kelvinToMireds,
  loxoneHueSaturationToMatterXy,
  loxoneHueToMatter,
  loxoneSaturationToMatter,
  matterHueToLoxone,
  matterSaturationToLoxone,
  matterXyToLoxoneHueSaturation,
  miredsToKelvin,
} from '../src/data/ColorInfo.js';
import { buildControl, createTextEvent, loadSample } from './helpers/loxoneFixtures.js';

// A state that has not received an event from Loxone yet.
const missingText = undefined;
const missingEvent = undefined;

describe('ColorInfo.fromText', () => {
  test('parses HSV color state values', () => {
    expect(ColorInfo.fromText('hsv(210, 75, 40)')).toMatchObject({
      kind: 'hsv',
      hue: 210,
      saturation: 75,
      brightness: 40,
    });
  });

  test('parses color temperature state values', () => {
    expect(ColorInfo.fromText('temp(65, 2700)')).toMatchObject({
      kind: 'temp',
      brightness: 65,
      kelvin: 2700,
    });
  });

  test('rejects unsupported color state strings', () => {
    expect(ColorInfo.fromText('color(210, 75, 40)')).toBeUndefined();
    expect(ColorInfo.fromText('hsv(1,2)')).toBeUndefined();
    expect(ColorInfo.fromText('')).toBeUndefined();
    expect(ColorInfo.fromText(missingText)).toBeUndefined();
  });

  test('parses the color states captured from the Miniserver', () => {
    const tunableWhite = loadSample('LightControllerV2/ColorPickerV2:TunableWhite').initialEvents.find((event) => event.state === 'color')?.text;
    const rgb = loadSample('LightControllerV2/ColorPickerV2:Rgb').initialEvents.find((event) => event.state === 'color')?.text;
    expect(ColorInfo.fromText(tunableWhite)).toMatchObject({ kind: 'temp', brightness: 0, kelvin: 4600 });
    expect(ColorInfo.fromText(rgb)).toMatchObject({ kind: 'hsv', hue: 0, saturation: 0, brightness: 0 });
  });

  test('reads the text of a color event', () => {
    const state = buildControl('LightControllerV2/ColorPickerV2:Rgb').statesByName.get('color');
    if (!state) throw new Error('missing color state');
    expect(ColorInfo.fromEvent(createTextEvent(state, 'HSV( 360 , 100 , 100 )'))).toMatchObject({ kind: 'hsv', hue: 360, saturation: 100, brightness: 100 });
    expect(ColorInfo.fromEvent(missingEvent)).toBeUndefined();
  });
});

describe('color conversions', () => {
  test('hue converts between Loxone degrees and Matter 0-254', () => {
    expect(loxoneHueToMatter(0)).toBe(0);
    expect(loxoneHueToMatter(120)).toBe(85);
    expect(loxoneHueToMatter(360)).toBe(254);
    expect(loxoneHueToMatter(400)).toBe(254);
    expect(matterHueToLoxone(127)).toBe(180);
    expect(matterHueToLoxone(254)).toBe(360);
  });

  test('saturation converts between Loxone percent and Matter 0-254', () => {
    expect(loxoneSaturationToMatter(0)).toBe(0);
    expect(loxoneSaturationToMatter(50)).toBe(127);
    expect(loxoneSaturationToMatter(100)).toBe(254);
    expect(matterSaturationToLoxone(127)).toBe(50);
    expect(matterSaturationToLoxone(254)).toBe(100);
    expect(matterSaturationToLoxone(-1)).toBe(0);
  });

  test('kelvin and mireds convert both ways and reject invalid input', () => {
    expect(kelvinToMireds(2700)).toBe(370);
    expect(kelvinToMireds(6500)).toBe(154);
    expect(miredsToKelvin(250)).toBe(4000);
    expect(miredsToKelvin(370)).toBe(2703);
    expect(kelvinToMireds(0)).toBe(0);
    expect(kelvinToMireds(Number.NaN)).toBe(0);
    expect(miredsToKelvin(-1)).toBe(0);
  });

  test('CIE xy converts to Loxone hue and saturation and back', () => {
    for (const [hue, saturation] of [
      [0, 100],
      [120, 100],
      [240, 100],
    ] as const) {
      const { currentX, currentY } = loxoneHueSaturationToMatterXy(hue, saturation);
      expect(matterXyToLoxoneHueSaturation(currentX, currentY)).toEqual({ hue, saturation });
    }
    expect(loxoneHueSaturationToMatterXy(0, 0)).toEqual({ currentX: 21_148, currentY: 21_561 });
    expect(matterXyToLoxoneHueSaturation(30_000, 0)).toEqual({ hue: 0, saturation: 0 });
  });

  test('clamp bounds a value', () => {
    expect(clamp(5, 1, 10)).toBe(5);
    expect(clamp(-5, 1, 10)).toBe(1);
    expect(clamp(50, 1, 10)).toBe(10);
  });
});
