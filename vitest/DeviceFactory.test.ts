import { ColorControl } from 'matterbridge/matter/clusters';

import { deviceFactories } from '../src/devices/DeviceFactory.js';
import { DimmerLight } from '../src/devices/DimmerLight.js';
import { createLightOutputDevice } from '../src/devices/LightOutput.js';
import { OnOffLight } from '../src/devices/OnOffLight.js';
import { OnOffSwitch } from '../src/devices/OnOffSwitch.js';
import { RadioButton } from '../src/devices/RadioButton.js';
import { RgbwLight } from '../src/devices/RgbwLight.js';
import { TunableWhiteLight } from '../src/devices/TunableWhiteLight.js';
import { WindowShade } from '../src/devices/WindowShade.js';
import { createFakeHost, startMatterEnvironment, stopMatterEnvironment } from './helpers/deviceHarness.js';
import { buildControl } from './helpers/loxoneFixtures.js';

describe('device factories', () => {
  beforeAll(async () => {
    await startMatterEnvironment('DeviceFactory', 6112);
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  test('registers every config type name in lower case', () => {
    expect([...deviceFactories.keys()].toSorted()).toEqual(
      [
        'ac',
        'airconditioner',
        'button',
        'co',
        'contact',
        'contactsensor',
        'cosensor',
        'dimmer',
        'humidity',
        'leak',
        'light',
        'lightoutput',
        'lightsensor',
        'mood',
        'motion',
        'occupancy',
        'outlet',
        'plug',
        'presence',
        'pressure',
        'pushbutton',
        'radio',
        'radiobutton',
        'rgbw',
        'shade',
        'shading',
        'smoke',
        'smokesensor',
        'socket',
        'switch',
        'temperature',
        'tunablewhite',
        'waterleak',
        'windowshade',
      ].toSorted(),
    );
  });

  test.each([
    ['switch', 'Switch', {}, OnOffSwitch],
    ['shade', 'Jalousie', {}, WindowShade],
    ['radio', 'Radio', { outputId: '1' }, RadioButton],
    ['dimmer', 'LightControllerV2/Dimmer', {}, DimmerLight],
  ] as const)('creates a %s from the matching control', (typeName, sampleKey, additionalConfig, deviceClass) => {
    const factory = deviceFactories.get(typeName);
    expect(factory).toBeDefined();
    expect(factory?.(buildControl(sampleKey), createFakeHost(), { ...additionalConfig })).toBeInstanceOf(deviceClass);
  });

  describe('lightoutput', () => {
    test.each([
      ['LightControllerV2/Dimmer', {}, DimmerLight],
      ['LightControllerV2/Switch', {}, OnOffLight],
      ['LightControllerV2/ColorPickerV2:TunableWhite', {}, TunableWhiteLight],
      ['LightControllerV2/ColorPickerV2:Rgb', {}, RgbwLight],
      ['LightControllerV2/ColorPickerV2:Rgb', { pickerType: 'Lumitech' }, RgbwLight],
    ] as const)('detects %s %o', (sampleKey, details, deviceClass) => {
      const device = createLightOutputDevice(buildControl(sampleKey, { details }), createFakeHost(), {});
      expect(device).toBeInstanceOf(deviceClass);
    });

    test('creates colour lights with a color control cluster', () => {
      const device = createLightOutputDevice(buildControl('LightControllerV2/ColorPickerV2:Rgb'), createFakeHost(), {});
      expect(device.Endpoint.hasClusterServer(ColorControl)).toBe(true);
    });

    test('rejects unknown colour picker types', () => {
      const control = buildControl('LightControllerV2/ColorPickerV2:Rgb', { details: { pickerType: 'Hsv' } });
      expect(() => createLightOutputDevice(control, createFakeHost(), {})).toThrow("Unsupported ColorPickerV2 pickerType 'Hsv'");
    });

    test('rejects controls that are not light outputs', () => {
      expect(() => createLightOutputDevice(buildControl('InfoOnlyAnalog'), createFakeHost(), {})).toThrow("Unsupported subcontrol type 'InfoOnlyAnalog'");
    });
  });
});
