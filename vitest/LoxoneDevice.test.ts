import { createHash } from 'node:crypto';

import type { State } from 'loxone-ts-api/structure';
import { invokeSubscribeHandler } from 'matterbridge';
import { BridgedDeviceBasicInformation, Identify, OnOff, PowerSource } from 'matterbridge/matter/clusters';

import { truncateUtf8 } from '../src/devices/LoxoneDevice.js';
import { OnOffSwitch } from '../src/devices/OnOffSwitch.js';
import {
  addLoxoneDevice,
  createFakeHost,
  type FakeHost,
  removeLoxoneDevices,
  sentCommands,
  settle,
  startMatterEnvironment,
  stopMatterEnvironment,
} from './helpers/deviceHarness.js';
import { buildControl, createStandaloneState, createValueEvent } from './helpers/loxoneFixtures.js';

const batteryUuid = '0f1e2d3c-4b5a-6978-8796a5b4c3d2e1f0';

/**
 * Registers a battery state with the host, as the platform does for `battery=<UUID>`.
 *
 * @param {FakeHost} host The fake host.
 * @param {number} value The initial battery percentage.
 * @returns {State} The battery state.
 */
function registerBattery(host: FakeHost, value: number): State {
  const state = createStandaloneState(batteryUuid, 'battery', buildControl('InfoOnlyAnalog'), value);
  host.states.set(batteryUuid, state);
  return state;
}

// Base-class behaviour, exercised through the simplest concrete device: a Loxone Switch exposed as an on/off switch.
describe('LoxoneDevice', () => {
  beforeAll(async () => {
    await startMatterEnvironment('LoxoneDevice', 6111);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  test('rejects controls without a required state', () => {
    const control = buildControl('Switch', { omitStates: ['active'] });
    expect(() => new OnOffSwitch(control, createFakeHost())).toThrow("Could not find state found for 'active'");
  });

  test('rejects controls whose required state has no value yet', () => {
    const control = buildControl('Switch', { withoutLatestEvent: ['active'] });
    expect(() => new OnOffSwitch(control, createFakeHost())).toThrow("No latest event received for 'active'");
  });

  test('fills bridged device information from the control and host', async () => {
    const control = buildControl('Switch');
    const device = await addLoxoneDevice(new OnOffSwitch(control, createFakeHost()));
    const endpoint = device.Endpoint;

    expect(device.roomname).toBe('Test Room');
    expect(device.longname).toBe(`Test Room/${control.name}`);
    expect(endpoint.getAttribute(BridgedDeviceBasicInformation, 'nodeLabel')).toBe(device.longname);
    expect(endpoint.getAttribute(BridgedDeviceBasicInformation, 'serialNumber')).toBe(createHash('sha256').update(device.uniqueStorageKey).digest('hex').substring(0, 16));
    expect(endpoint.getAttribute(BridgedDeviceBasicInformation, 'productName')).toBe('Matterbridge switch');
    expect(endpoint.getAttribute(BridgedDeviceBasicInformation, 'softwareVersion')).toBe(123);
    expect(endpoint.getAttribute(BridgedDeviceBasicInformation, 'softwareVersionString')).toBe('1.2.3');
    expect(endpoint.getAttribute(PowerSource, 'wiredCurrentType')).toBe(PowerSource.WiredCurrentType.Ac);
  });

  test('truncates long names to 32 UTF-8 bytes without splitting characters', async () => {
    const control = buildControl('Switch');
    control.name = 'Nappali klíma áramellátás';
    const host = createFakeHost();
    const warn = vi.spyOn(host.log, 'warn');
    const device = await addLoxoneDevice(new OnOffSwitch(control, host));

    // 30 characters but 32 bytes: each accented letter takes two bytes.
    expect(device.longname).toBe('Test Room/Nappali klíma áramel');
    expect(device.Endpoint.getAttribute(BridgedDeviceBasicInformation, 'nodeLabel')).toBe('Test Room/Nappali klíma áramel');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('exceeds 32 bytes'));
    expect(truncateUtf8('aé', 2)).toBe('a');
  });

  test('logs identify requests on the host logger', async () => {
    const host = createFakeHost();
    const info = vi.spyOn(host.log, 'info');
    const device = await addLoxoneDevice(new OnOffSwitch(buildControl('Switch'), host));
    await device.Endpoint.invokeBehaviorCommand(Identify, 'identify', { identifyTime: 5 });
    expect(info).toHaveBeenCalledWith('Command identify called identifyTime: 5');
    expect(host.sent).toEqual([]);
  });

  describe('battery', () => {
    test('rejects an unknown battery UUID', () => {
      const device = new OnOffSwitch(buildControl('Switch'), createFakeHost());
      expect(() => device.WithReplacableBattery(batteryUuid)).toThrow(`Could not find state found for batteryUUID '${batteryUuid}'`);
    });

    test('rejects a battery state without a value', () => {
      const host = createFakeHost();
      registerBattery(host, 50).latestEvent = undefined;
      const device = new OnOffSwitch(buildControl('Switch'), host);
      expect(() => device.WithReplacableBattery(batteryUuid)).toThrow(`No state received for batteryUUID '${batteryUuid}'`);
    });

    test('reports the initial level and follows battery events without forwarding them to the device', async () => {
      const host = createFakeHost();
      const batteryState = registerBattery(host, 80);
      const device = await addLoxoneDevice(new OnOffSwitch(buildControl('Switch'), host), batteryUuid);
      const endpoint = device.Endpoint;
      const handleDeviceEvent = vi.spyOn(device, 'handleLoxoneDeviceEvent');

      expect(endpoint.getAttribute(PowerSource, 'batPercentRemaining')).toBe(160);
      expect(endpoint.getAttribute(PowerSource, 'batChargeLevel')).toBe(PowerSource.BatChargeLevel.Ok);

      for (const [value, remaining, level] of [
        [15, 30, PowerSource.BatChargeLevel.Warning],
        [5, 10, PowerSource.BatChargeLevel.Critical],
      ] as const) {
        const event = createValueEvent(batteryState, value);
        batteryState.latestEvent = event;
        await device.handleUpdateEvent(event);
        expect(endpoint.getAttribute(PowerSource, 'batPercentRemaining')).toBe(remaining);
        expect(endpoint.getAttribute(PowerSource, 'batChargeLevel')).toBe(level);
      }

      expect(handleDeviceEvent).not.toHaveBeenCalled();
      expect(host.sent).toEqual([]);
    });

    test('clamps out-of-range battery values with a warning', async () => {
      const host = createFakeHost();
      const batteryState = registerBattery(host, 100);
      const device = await addLoxoneDevice(new OnOffSwitch(buildControl('Switch'), host), batteryUuid);
      const warn = vi.spyOn(device.Endpoint.log, 'warn');

      const event = createValueEvent(batteryState, 140);
      batteryState.latestEvent = event;
      await device.handleUpdateEvent(event);
      expect(device.Endpoint.getAttribute(PowerSource, 'batPercentRemaining')).toBe(200);
      expect(warn).toHaveBeenCalledWith(expect.stringContaining('clamping to 100'));
    });

    test('restores the battery level together with the device state', async () => {
      const host = createFakeHost();
      const batteryState = registerBattery(host, 60);
      const device = await addLoxoneDevice(new OnOffSwitch(buildControl('Switch'), host), batteryUuid);
      batteryState.latestEvent = createValueEvent(batteryState, 30);

      await device.restoreState();
      expect(device.Endpoint.getAttribute(PowerSource, 'batPercentRemaining')).toBe(60);
      expect(device.Endpoint.getAttribute(PowerSource, 'batChargeLevel')).toBe(PowerSource.BatChargeLevel.Ok);
    });
  });

  describe('addLoxoneAttributeSubscription', () => {
    test('sends every returned command in order and nothing for undefined', async () => {
      const host = createFakeHost();
      const control = buildControl('Switch');
      const device = await addLoxoneDevice(new OnOffSwitch(control, host));
      device.addLoxoneAttributeSubscription(OnOff.id, 'onOff', (newValue: boolean) => (newValue ? ['first', 'second'] : undefined));

      await invokeSubscribeHandler(device.Endpoint, OnOff, 'onOff', true, false);
      await invokeSubscribeHandler(device.Endpoint, OnOff, 'onOff', false, true);
      await settle();

      expect(sentCommands(host)).toEqual(['first', 'second']);
      expect(host.sent.every((entry) => entry.uuidAction === control.uuidAction)).toBe(true);
    });

    test('logs a failing Loxone command instead of throwing', async () => {
      const host = createFakeHost();
      host.sendControlCommand.mockRejectedValueOnce(new Error('Miniserver unavailable'));
      const device = await addLoxoneDevice(new OnOffSwitch(buildControl('Switch'), host));
      const error = vi.spyOn(device.Endpoint.log, 'error');
      device.addLoxoneAttributeSubscription(OnOff.id, 'onOff', () => 'failing');

      await invokeSubscribeHandler(device.Endpoint, OnOff, 'onOff', true, false);
      await settle();

      expect(error).toHaveBeenCalledWith('Error calling Loxone API command: Error: Miniserver unavailable');
    });
  });
});
