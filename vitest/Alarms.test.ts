import { SmokeCoAlarm } from 'matterbridge/matter/clusters';

import { CoAlarm } from '../src/devices/CoAlarm.js';
import { SmokeAlarm } from '../src/devices/SmokeAlarm.js';
import { addLoxoneDevice, createFakeHost, type DeviceFixture, removeLoxoneDevices, startMatterEnvironment, stopMatterEnvironment } from './helpers/deviceHarness.js';
import { buildControl, sendLoxoneEvent } from './helpers/loxoneFixtures.js';

// Loxone SmokeAlarm bitmasks (Structure File): availableAlarms and alarmCause use 0x01 smoke, 0x02 water, 0x04 temperature, 0x08 arc fault.
// level: 0 none, 1 pre-alarm, 2 main alarm.
describe('alarms', () => {
  beforeAll(async () => {
    await startMatterEnvironment('Alarms', 6108);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  describe('SmokeAlarm', () => {
    async function createAlarm(states: Record<string, number> = {}): Promise<DeviceFixture<SmokeAlarm>> {
      const host = createFakeHost();
      const control = buildControl('SmokeAlarm', { states, details: { availableAlarms: 3 } }); // smoke and water
      const device = await addLoxoneDevice(new SmokeAlarm(control, host));
      return { host, control, device, endpoint: device.Endpoint };
    }

    test('rejects the captured water-only alarm (availableAlarms 0x02)', () => {
      const control = buildControl('SmokeAlarm');
      expect(control.structureSection.details?.availableAlarms).toBe(0x02);
      expect(() => new SmokeAlarm(control, createFakeHost())).toThrow('does not support smoke alarms');
    });

    test('starts normal from the captured idle state', async () => {
      const { endpoint } = await createAlarm();
      expect(endpoint.getAttribute(SmokeCoAlarm, 'smokeState')).toBe(SmokeCoAlarm.AlarmState.Normal);
    });

    test('starts critical when a smoke main alarm is active', async () => {
      const { endpoint } = await createAlarm({ level: 2, alarmCause: 0x01 });
      expect(endpoint.getAttribute(SmokeCoAlarm, 'smokeState')).toBe(SmokeCoAlarm.AlarmState.Critical);
    });

    test.each([
      [1, 0x01, SmokeCoAlarm.AlarmState.Critical],
      [2, 0x01, SmokeCoAlarm.AlarmState.Critical],
      [0, 0x01, SmokeCoAlarm.AlarmState.Normal],
      [2, 0x02, SmokeCoAlarm.AlarmState.Normal],
      [2, 0x04, SmokeCoAlarm.AlarmState.Normal],
      [3, 0x01, SmokeCoAlarm.AlarmState.Normal],
    ])('level %d with cause %d -> smoke state %d', async (level, alarmCause, expected) => {
      const { endpoint, control, device } = await createAlarm();
      await sendLoxoneEvent(device, control, 'alarmCause', alarmCause);
      await sendLoxoneEvent(device, control, 'level', level);
      expect(endpoint.getAttribute(SmokeCoAlarm, 'smokeState')).toBe(expected);
    });

    test('clears the alarm when the level returns to 0 and never sends commands', async () => {
      const { endpoint, control, device, host } = await createAlarm({ level: 2, alarmCause: 0x01 });
      await sendLoxoneEvent(device, control, 'level', 0);
      expect(endpoint.getAttribute(SmokeCoAlarm, 'smokeState')).toBe(SmokeCoAlarm.AlarmState.Normal);
      await device.restoreState();
      expect(host.sent).toEqual([]);
    });

    test('declares its type names', () => {
      expect(SmokeAlarm.typeNames()).toEqual(['smoke', 'smokesensor']);
    });
  });

  describe('CoAlarm', () => {
    test('maps a digital active state to the CO alarm state', async () => {
      const host = createFakeHost();
      const control = buildControl('InfoOnlyDigital');
      const device = await addLoxoneDevice(new CoAlarm(control, host));
      expect(device.Endpoint.getAttribute(SmokeCoAlarm, 'coState')).toBe(SmokeCoAlarm.AlarmState.Critical);

      await sendLoxoneEvent(device, control, 'active', 0);
      expect(device.Endpoint.getAttribute(SmokeCoAlarm, 'coState')).toBe(SmokeCoAlarm.AlarmState.Normal);

      await device.restoreState();
      expect(device.Endpoint.getAttribute(SmokeCoAlarm, 'coState')).toBe(SmokeCoAlarm.AlarmState.Normal);
      expect(host.sent).toEqual([]);
    });

    test('declares its type names', () => {
      expect(CoAlarm.typeNames()).toEqual(['co', 'cosensor']);
    });
  });
});
