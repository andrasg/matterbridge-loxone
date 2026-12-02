import { ColorControl, LevelControl, OnOff } from 'matterbridge/matter/clusters';
import { getMoveToColorRequest, getMoveToColorTemperatureRequest, getMoveToHueAndSaturationRequest, getMoveToLevelRequest } from 'matterbridge/test-utils/matter';

import { RgbwLight } from '../src/devices/RgbwLight.js';
import { TunableWhiteLight } from '../src/devices/TunableWhiteLight.js';
import {
  addLoxoneDevice,
  createFakeHost,
  type DeviceFixture,
  removeLoxoneDevices,
  sentCommands,
  settle,
  startMatterEnvironment,
  stopMatterEnvironment,
} from './helpers/deviceHarness.js';
import { buildControl, sendLoxoneEvent } from './helpers/loxoneFixtures.js';

describe('color lights', () => {
  beforeAll(async () => {
    await startMatterEnvironment('ColorLights', 6103);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  describe('TunableWhiteLight', () => {
    async function createLight(states: Record<string, number | string> = {}, details?: Record<string, unknown>): Promise<DeviceFixture<TunableWhiteLight>> {
      const host = createFakeHost();
      const control = buildControl('LightControllerV2/ColorPickerV2:TunableWhite', { states, details });
      const device = await addLoxoneDevice(new TunableWhiteLight(control, host));
      return { host, control, device, endpoint: device.Endpoint };
    }

    test('starts off with the captured colour temperature and the configured kelvin range', async () => {
      const { endpoint, host } = await createLight();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
      expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(254);
      // TWMin 2200 K and TWMax 6500 K from the captured structure.
      expect(endpoint.getAttribute(ColorControl, 'colorTempPhysicalMinMireds')).toBe(154);
      expect(endpoint.getAttribute(ColorControl, 'colorTempPhysicalMaxMireds')).toBe(455);
      expect(endpoint.getAttribute(ColorControl, 'colorTemperatureMireds')).toBe(217);
      expect(host.sent).toEqual([]);
    });

    test('falls back to 2700-6500 K and swaps a reversed range', async () => {
      const defaults = await createLight({}, { TWMin: undefined, TWMax: 0 });
      expect(defaults.endpoint.getAttribute(ColorControl, 'colorTempPhysicalMaxMireds')).toBe(370);
      expect(defaults.endpoint.getAttribute(ColorControl, 'colorTempPhysicalMinMireds')).toBe(154);
      await removeLoxoneDevices();

      const reversed = await createLight({}, { TWMin: 6000, TWMax: 3000 });
      expect(reversed.endpoint.getAttribute(ColorControl, 'colorTempPhysicalMinMireds')).toBe(167);
      expect(reversed.endpoint.getAttribute(ColorControl, 'colorTempPhysicalMaxMireds')).toBe(333);
    });

    test('maps Loxone temp() events to on/off, level and colour temperature without echo', async () => {
      const { endpoint, control, device, host } = await createLight();

      await sendLoxoneEvent(device, control, 'color', 'temp(60,3000)');
      await settle();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);
      expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(152);
      expect(endpoint.getAttribute(ColorControl, 'colorMode')).toBe(ColorControl.ColorMode.ColorTemperatureMireds);
      expect(endpoint.getAttribute(ColorControl, 'colorTemperatureMireds')).toBe(333);

      // Outside the configured range: clamped to TWMax.
      await sendLoxoneEvent(device, control, 'color', 'temp(60,9000)');
      await settle();
      expect(endpoint.getAttribute(ColorControl, 'colorTemperatureMireds')).toBe(154);

      await sendLoxoneEvent(device, control, 'color', 'temp(0,3000)');
      await settle();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
      expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(152);

      expect(host.sent).toEqual([]);
    });

    test('ignores colour strings it cannot parse', async () => {
      const { endpoint, control, device, host } = await createLight({ color: 'temp(50,3000)' });
      await sendLoxoneEvent(device, control, 'color', 'garbage');
      await settle();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);
      expect(host.sent).toEqual([]);
    });

    test('sends temp(brightness,kelvin) for Matter on, level and colour temperature commands', async () => {
      const { endpoint, host } = await createLight({ color: 'temp(50,3000)' });

      await endpoint.invokeBehaviorCommand(LevelControl, 'moveToLevel', getMoveToLevelRequest(254, 0, true));
      await settle();
      await endpoint.invokeBehaviorCommand(ColorControl, 'moveToColorTemperature', getMoveToColorTemperatureRequest(250, 0, true));
      await settle();
      await endpoint.invokeBehaviorCommand(OnOff, 'off');
      await settle();

      expect(sentCommands(host)).toEqual(['temp(100,3003)', 'temp(100,4000)', 'temp(0,4000)']);
    });

    test('only changes brightness while a Loxone colour sequence is running', async () => {
      const { endpoint, control, device, host } = await createLight({ color: 'temp(50,3000)' });
      await sendLoxoneEvent(device, control, 'sequenceColorIdx', 2);

      await endpoint.invokeBehaviorCommand(LevelControl, 'moveToLevel', getMoveToLevelRequest(254, 0, true));
      await settle();
      // A colour change still overrides the sequence with an explicit colour.
      await endpoint.invokeBehaviorCommand(ColorControl, 'moveToColorTemperature', getMoveToColorTemperatureRequest(250, 0, true));
      await settle();

      await sendLoxoneEvent(device, control, 'sequenceColorIdx', -1);
      await endpoint.invokeBehaviorCommand(LevelControl, 'moveToLevel', getMoveToLevelRequest(127, 0, true));
      await settle();

      expect(sentCommands(host)).toEqual(['setBrightness/100', 'temp(100,4000)', 'temp(50,4000)']);
    });

    test('lightoutput type name is resolved by the factory, not declared here', () => {
      expect(TunableWhiteLight.typeNames()).toEqual(['tunableWhite']);
    });
  });

  describe('RgbwLight', () => {
    async function createLight(states: Record<string, number | string> = {}): Promise<DeviceFixture<RgbwLight>> {
      const host = createFakeHost();
      const control = buildControl('LightControllerV2/ColorPickerV2:Rgb', { states });
      const device = await addLoxoneDevice(new RgbwLight(control, host));
      return { host, control, device, endpoint: device.Endpoint };
    }

    test('starts off from the captured hsv(0,0,0) sample', async () => {
      const { endpoint, host } = await createLight();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
      expect(endpoint.getAttribute(ColorControl, 'colorMode')).toBe(ColorControl.ColorMode.CurrentHueAndCurrentSaturation);
      expect(endpoint.getAttribute(ColorControl, 'currentHue')).toBe(0);
      expect(endpoint.getAttribute(ColorControl, 'currentSaturation')).toBe(0);
      // TWMin 2000 K and TWMax 6500 K from the captured structure.
      expect(endpoint.getAttribute(ColorControl, 'colorTempPhysicalMaxMireds')).toBe(500);
      expect(host.sent).toEqual([]);
    });

    test('reports colour temperature mode once the captured temp() state is restored', async () => {
      const { endpoint, device, host } = await createLight({ color: 'temp(40,2700)' });
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);
      expect(endpoint.getAttribute(ColorControl, 'colorTemperatureMireds')).toBe(370);

      // The platform calls restoreState() from onConfigure.
      await device.restoreState();
      await settle();
      expect(endpoint.getAttribute(ColorControl, 'colorMode')).toBe(ColorControl.ColorMode.ColorTemperatureMireds);
      expect(host.sent).toEqual([]);
    });

    test('maps Loxone hsv() and temp() events without echo', async () => {
      const { endpoint, control, device, host } = await createLight();

      await sendLoxoneEvent(device, control, 'color', 'hsv(120,100,80)');
      await settle();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);
      expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(203);
      expect(endpoint.getAttribute(ColorControl, 'currentHue')).toBe(85);
      expect(endpoint.getAttribute(ColorControl, 'currentSaturation')).toBe(254);
      // Green, kept in sync for controllers that read CIE xy.
      expect(endpoint.getAttribute(ColorControl, 'currentX')).toBe(11_298);
      expect(endpoint.getAttribute(ColorControl, 'currentY')).toBe(48_942);

      await sendLoxoneEvent(device, control, 'color', 'temp(40,2700)');
      await settle();
      expect(endpoint.getAttribute(ColorControl, 'colorMode')).toBe(ColorControl.ColorMode.ColorTemperatureMireds);
      expect(endpoint.getAttribute(ColorControl, 'colorTemperatureMireds')).toBe(370);
      expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(102);

      expect(host.sent).toEqual([]);
    });

    test('sends hsv() for hue/saturation and temp() for colour temperature commands', async () => {
      const { endpoint, host } = await createLight({ color: 'hsv(0,100,50)' });

      await endpoint.invokeBehaviorCommand(ColorControl, 'moveToHueAndSaturation', getMoveToHueAndSaturationRequest(127, 254, 0, true));
      await settle();
      await endpoint.invokeBehaviorCommand(ColorControl, 'moveToColorTemperature', getMoveToColorTemperatureRequest(250, 0, true));
      await settle();
      await endpoint.invokeBehaviorCommand(OnOff, 'off');
      await settle();

      expect(sentCommands(host)).toEqual(['hsv(180,100,50)', 'temp(50,4000)', 'temp(0,4000)']);
    });

    test('sends hsv() for CIE xy colour commands', async () => {
      const { host, endpoint } = await createLight({ color: 'hsv(0,100,50)' });

      // CIE xy (0.1355, 0.0399): the blue primary of matterbridge's colour conversion.
      await endpoint.invokeBehaviorCommand(ColorControl, 'moveToColor', getMoveToColorRequest(8880, 2615, 0, true));
      await settle();

      expect(endpoint.getAttribute(ColorControl, 'colorMode')).toBe(ColorControl.ColorMode.CurrentXAndCurrentY);
      expect(sentCommands(host)).toEqual(['hsv(240,100,50)']);
    });

    test('is registered for the "rgbw" type name', () => {
      expect(RgbwLight.typeNames()).toEqual(['rgbw']);
    });
  });
});
