import { readFileSync } from 'node:fs';

import LoxoneValueEvent from 'loxone-ts-api/dist/LoxoneEvents/LoxoneValueEvent.js';
import type TextMessage from 'loxone-ts-api/dist/WebSocketMessages/TextMessage.js';
import type { PlatformMatterbridge } from 'matterbridge';
import { LogLevel } from 'matterbridge/logger';
import { ElectricalEnergyMeasurement, ElectricalPowerMeasurement, OnOff, PowerSource, TemperatureMeasurement } from 'matterbridge/matter/clusters';
import {
  addMatterbridge,
  createServerNode,
  createTestEnvironment,
  destroyTestEnvironment,
  flushServerNode,
  getMatterbridge,
  log,
  loggerLogSpy,
  setupTest,
} from 'matterbridge/test-utils/vitest';

import initializePlugin from '../src/index.js';
import { LoxonePlatform } from '../src/LoxonePlatform.js';
import type { LoxonePlatformConfig } from '../src/LoxonePlatformConfig.js';
import { buildControl, buildMeterControl, createEvent, createStandaloneState, loadSample } from './helpers/loxoneFixtures.js';

const switchUuid = loadSample('Switch').uuidAction;
const dimmerUuid = loadSample('LightControllerV2/Dimmer').uuidAction;
const radioUuid = loadSample('Radio').uuidAction;
const analogUuid = loadSample('InfoOnlyAnalog').uuidAction;
const batteryUuid = '0f1e2d3c-4b5a-6978-8796a5b4c3d2e1f0';
const unknownUuid = '0f000000-0000-0000-0000000000000bad';

/**
 * Creates a valid platform configuration.
 *
 * @param {string[]} uuidsandtypes The configured devices.
 * @returns {LoxonePlatformConfig} The configuration.
 */
function createConfig(uuidsandtypes: string[] = []): LoxonePlatformConfig {
  return {
    name: 'matterbridge-loxone',
    type: 'DynamicPlatform',
    version: '1.2.3',
    debug: false,
    unregisterOnShutdown: false,
    host: 'miniserver.invalid',
    port: 80,
    username: 'user',
    password: 'secret',
    uuidsandtypes,
    logevents: false,
    dumpcontrols: false,
    dumpstates: false,
  };
}

describe('LoxonePlatform', () => {
  let matterbridge: PlatformMatterbridge;

  beforeAll(async () => {
    await setupTest('LoxonePlatform', false);
    await createTestEnvironment();
    await createServerNode(6113);
    matterbridge = getMatterbridge();
  });

  beforeEach(() => {
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await flushServerNode();
    await destroyTestEnvironment();
    vi.restoreAllMocks();
  });

  describe('configuration', () => {
    test('requires Matterbridge 3.10.11 or later', () => {
      expect(() => initializePlugin({ ...matterbridge, matterbridgeVersion: '3.10.10' }, log, createConfig())).toThrow('This plugin requires Matterbridge version >= "3.10.11"');
    });

    test.each([
      ['host', { host: undefined }, 'Loxone host is not set.'],
      ['port', { port: 0 }, 'Loxone port is not set.'],
      ['port', { port: 65536 }, 'Loxone port is not set.'],
      ['username', { username: undefined }, 'Loxone username is not set.'],
      ['password', { password: undefined }, 'Loxone password is not set.'],
    ])('rejects a missing or invalid %s', (_field, override, message) => {
      // Simulates a hand-edited config file where the key is missing entirely.
      expect(() => new LoxonePlatform(matterbridge, log, { ...createConfig(), ...override } as LoxonePlatformConfig)).toThrow(message);
    });

    test.each([
      ['host', { host: '' }, 'Loxone host is not set.'],
      ['host', { host: '   ' }, 'Loxone host is not set.'],
      ['username', { username: '' }, 'Loxone username is not set.'],
      ['password', { password: '' }, 'Loxone password is not set.'],
      ['password', { password: ' \t' }, 'Loxone password is not set.'],
    ])('rejects an empty or blank %s', (_field, override, message) => {
      expect(() => new LoxonePlatform(matterbridge, log, { ...createConfig(), ...override })).toThrow(message);
    });

    test('marks host, port, username and password as required in the config schema', () => {
      const schema = JSON.parse(readFileSync(new URL('../matterbridge-loxone.schema.json', import.meta.url), 'utf8')) as {
        required: string[];
        properties: Record<string, { minLength?: number }>;
      };
      expect(schema.required).toEqual(expect.arrayContaining(['host', 'port', 'username', 'password']));
      for (const key of ['host', 'username', 'password']) expect(schema.properties[key].minLength).toBe(1);
    });

    test('creates the platform through the plugin entry point', () => {
      expect(initializePlugin(matterbridge, log, createConfig())).toBeInstanceOf(LoxonePlatform);
    });
  });

  // One platform goes through start, configure, event handling and shutdown against a stubbed Loxone client.
  describe('lifecycle', () => {
    const switchControl = buildControl('Switch');
    const dimmerControl = buildControl('LightControllerV2/Dimmer');
    const radioControl = buildControl('Radio');
    const analogControl = buildControl('InfoOnlyAnalog');
    const meterControl = buildMeterControl();
    const batteryState = createStandaloneState(batteryUuid, 'battery', analogControl, 90);

    const config = createConfig([
      `${switchUuid},switch,meter=${meterControl.uuidAction}`,
      `${dimmerUuid},lightoutput`,
      `${radioUuid},Radio,outputId=8,junk`,
      `${analogUuid},temperature,battery=${batteryUuid}`,
      'not-a-device',
      `${unknownUuid},switch`,
      `${switchUuid},toaster`,
    ]);
    let platform: LoxonePlatform;

    beforeAll(() => {
      platform = new LoxonePlatform(matterbridge, log, config);
      platform.version = '1.2.3';
      addMatterbridge(platform);

      const client = platform.loxoneClient;
      for (const control of [switchControl, dimmerControl, radioControl, analogControl, meterControl]) {
        client.controls.set(control.uuidAction, control);
        for (const state of control.states.values()) client.states.set(state.uuid.stringValue, state);
      }
      client.states.set(batteryUuid, batteryState);

      vi.spyOn(client, 'connect').mockResolvedValue();
      vi.spyOn(client, 'getStructureFile').mockResolvedValue({});
      vi.spyOn(client, 'parseStructureFile').mockResolvedValue();
      vi.spyOn(client, 'disconnect').mockResolvedValue();
      vi.spyOn(client, 'control').mockImplementation(async () => Promise.resolve({} as TextMessage));
      vi.spyOn(client, 'enableUpdates').mockImplementation(async () => {
        // Loxone sends the current value of every state right after enabling updates.
        for (const state of client.states.values()) if (state.latestEvent instanceof LoxoneValueEvent) await platform.handleLoxoneEvent(state.latestEvent);
      });
    });

    test('connects, waits for the initial events and creates the configured devices', async () => {
      await platform.onStart('test');

      const client = platform.loxoneClient;
      expect(client.connect).toHaveBeenCalledOnce();
      expect(client.parseStructureFile).toHaveBeenCalledOnce();
      expect(client.enableUpdates).toHaveBeenCalledOnce();
      expect(platform.initialUpdateEvents.length).toBeGreaterThan(0);

      expect(platform.getDevices().map((endpoint) => endpoint.deviceName)).toEqual([
        'Test Room/Switch sample',
        'Test Room/Dimmer sample',
        'Test Room/Radio sample/Output 8',
        'Test Room/InfoOnlyAnalog sample',
      ]);

      expect(loggerLogSpy).toHaveBeenCalledWith(LogLevel.WARN, `Invalid config entry for ${radioUuid}: 'junk', must be in 'key=value' format`);
      expect(loggerLogSpy).toHaveBeenCalledWith(LogLevel.ERROR, expect.stringContaining("Invalid uuidsandtypes entry: 'not-a-device'"));
      expect(loggerLogSpy).toHaveBeenCalledWith(LogLevel.ERROR, expect.stringContaining(`Loxone UUID ${unknownUuid} not found in structure file.`));
      expect(loggerLogSpy).toHaveBeenCalledWith(LogLevel.ERROR, expect.stringContaining("No registered LoxoneDevice for type 'toaster'"));
      expect(client.control).not.toHaveBeenCalled();
    }, 20_000);

    test('restores device state on configure and stops caching initial events', async () => {
      await platform.onConfigure();

      const temperature = platform.getDevices()[3];
      expect(temperature.getAttribute(TemperatureMeasurement, 'measuredValue')).toBe(2800);
      expect(temperature.getAttribute(PowerSource, 'batPercentRemaining')).toBe(180);
      expect(platform.initialUpdateEvents).toEqual([]);
      const sensor = platform.getDevices()[0];
      expect(sensor.getAttribute(ElectricalPowerMeasurement, 'activePower')).toBe(625_000);
      expect(sensor.getAttribute(ElectricalEnergyMeasurement, 'cumulativeEnergyImported')).toEqual({ energy: 12_300_000 });

      await platform.handleLoxoneEvent(createEvent(batteryState, 50));
      expect(platform.initialUpdateEvents).toEqual([]);
    });

    test('routes Loxone events to the devices watching the state', async () => {
      const [switchEndpoint, , , temperature] = platform.getDevices();
      const activeState = switchControl.statesByName.get('active');
      const valueState = analogControl.statesByName.get('value');
      if (!activeState || !valueState) throw new Error('Sample states missing');

      await platform.handleLoxoneEvent(createEvent(activeState, 1));
      expect(switchEndpoint.getAttribute(OnOff, 'onOff')).toBe(true);
      await platform.handleLoxoneEvent(createEvent(activeState, 0));
      expect(switchEndpoint.getAttribute(OnOff, 'onOff')).toBe(false);

      await platform.handleLoxoneEvent(createEvent(valueState, 21.5));
      expect(temperature.getAttribute(TemperatureMeasurement, 'measuredValue')).toBe(2150);

      await platform.handleLoxoneEvent(createEvent(batteryState, 15));
      expect(temperature.getAttribute(PowerSource, 'batChargeLevel')).toBe(PowerSource.BatChargeLevel.Warning);
      expect(temperature.getAttribute(TemperatureMeasurement, 'measuredValue')).toBe(2150);

      const actualState = meterControl.statesByName.get('actual');
      const totalState = meterControl.statesByName.get('total');
      if (!actualState || !totalState) throw new Error('Meter states missing');
      await platform.handleLoxoneEvent(createEvent(actualState, 0.42));
      await platform.handleLoxoneEvent(createEvent(totalState, 13.125));
      const sensor = switchEndpoint;
      expect(sensor.getAttribute(ElectricalPowerMeasurement, 'activePower')).toBe(420_000);
      expect(sensor.getAttribute(ElectricalEnergyMeasurement, 'cumulativeEnergyImported')).toEqual({ energy: 13_125_000 });
      expect(switchEndpoint.getAttribute(OnOff, 'onOff')).toBe(false);

      expect(platform.loxoneClient.control).not.toHaveBeenCalled();
    });

    test('rejects an unknown meter UUID instead of exposing an unmetered device', async () => {
      await expect(platform['createDevice'](`${switchUuid},switch,meter=${unknownUuid}`)).rejects.toThrow(`Loxone meter UUID '${unknownUuid}' not found`);
    });

    test('ignores events for unwatched states and logs device errors', async () => {
      const unwatched = createStandaloneState(unknownUuid, 'value', analogControl, 1);
      await expect(platform.handleLoxoneEvent(createEvent(unwatched, 2))).resolves.toBeUndefined();

      const valueState = analogControl.statesByName.get('value');
      if (!valueState) throw new Error('Sample state missing');
      const temperatureDevice = platform['allDevices'].find((device) => device.control === analogControl);
      if (!temperatureDevice) throw new Error('Temperature device missing');
      vi.spyOn(temperatureDevice, 'handleUpdateEvent').mockRejectedValueOnce(new Error('boom'));

      await platform.handleLoxoneEvent(createEvent(valueState, 20));
      expect(loggerLogSpy).toHaveBeenCalledWith(LogLevel.ERROR, 'Error handling Loxone event for device Test Room/InfoOnlyAnalog sample: Error: boom');
    });

    test('sends Matter commands to the control through the Loxone client', async () => {
      const [switchEndpoint] = platform.getDevices();
      await switchEndpoint.invokeBehaviorCommand(OnOff, 'on');
      expect(platform.loxoneClient.control).toHaveBeenCalledWith(switchUuid, 'on');
    });

    test('applies logger level changes to the platform and its devices', async () => {
      await platform.onChangeLoggerLevel(LogLevel.DEBUG);
      expect(platform.log.logLevel).toBe(LogLevel.DEBUG);
      expect(platform.getDevices().every((endpoint) => endpoint.log.logLevel === LogLevel.DEBUG)).toBe(true);
      await platform.onChangeLoggerLevel(LogLevel.INFO);
    });

    test('disconnects from Loxone on shutdown', async () => {
      await platform.onShutdown('test');
      expect(platform.loxoneClient.disconnect).toHaveBeenCalledOnce();
    });
  });
});
