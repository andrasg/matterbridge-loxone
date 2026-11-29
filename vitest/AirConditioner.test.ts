import { invokeSubscribeHandler } from 'matterbridge';
import { FanControl, OnOff, TemperatureMeasurement, Thermostat } from 'matterbridge/matter/clusters';

import { AirConditioner } from '../src/devices/AirConditioner.js';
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
import { buildControl, replayLiveEvents, sendLoxoneEvent } from './helpers/loxoneFixtures.js';

const fanSpeeds = (...ids: number[]): { id: number; used: boolean }[] => ids.map((id) => ({ id, used: true }));

describe('AirConditioner', () => {
  beforeAll(async () => {
    await startMatterEnvironment('AirConditioner', 6105);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  async function createAc(states: Record<string, number> = {}, details?: Record<string, unknown>): Promise<DeviceFixture<AirConditioner>> {
    const host = createFakeHost();
    const control = buildControl('AcControl', { states, details });
    const device = await addLoxoneDevice(new AirConditioner(control, host));
    return { host, control, device, endpoint: device.Endpoint };
  }

  describe('construction', () => {
    test('uses the captured fan speeds 0-7 (Off, Auto, six manual speeds)', async () => {
      const { endpoint, host } = await createAc();
      expect(endpoint.getAttribute(FanControl, 'fanModeSequence')).toBe(FanControl.FanModeSequence.OffLowMedHighAuto);
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
      expect(host.sent).toEqual([]);
    });

    test.each([
      [fanSpeeds(0, 2), FanControl.FanModeSequence.OffHigh],
      [fanSpeeds(0, 1, 2), FanControl.FanModeSequence.OffHighAuto],
      [fanSpeeds(0, 2, 3), FanControl.FanModeSequence.OffLowHigh],
      [fanSpeeds(1, 2, 3), FanControl.FanModeSequence.OffLowHighAuto],
      [fanSpeeds(2, 3, 4), FanControl.FanModeSequence.OffLowMedHigh],
    ])('derives the fan mode sequence from %j', async (fanspeed, sequence) => {
      const { endpoint } = await createAc({}, { fanspeed });
      expect(endpoint.getAttribute(FanControl, 'fanModeSequence')).toBe(sequence);
    });

    test('ignores unused, duplicate and malformed fan speed entries', async () => {
      const fanspeed = [
        { id: 0, used: true },
        { id: 2, used: true },
        { id: 2, used: true },
        { id: 3, used: false },
        { id: 4 },
        { id: -1, used: true },
        { id: 2.5, used: true },
        null,
        'x',
      ];
      const { endpoint } = await createAc({}, { fanspeed });
      expect(endpoint.getAttribute(FanControl, 'fanModeSequence')).toBe(FanControl.FanModeSequence.OffHigh);
    });

    test.each([
      ['missing', undefined, 'Missing fan-speed capabilities'],
      ['without manual speeds', fanSpeeds(0, 1), 'Expected 1-100 supported manual fan speeds'],
      ['with more than 100 manual speeds', fanSpeeds(...Array.from({ length: 103 }, (_, index) => index)), 'Expected 1-100 supported manual fan speeds'],
    ])('rejects fan speeds %s', (_name, fanspeed, message) => {
      const control = buildControl('AcControl', { details: { fanspeed } });
      expect(() => new AirConditioner(control, createFakeHost())).toThrow(message);
    });

    test('requires every AC state to have a value', () => {
      const control = buildControl('AcControl', { withoutLatestEvent: ['silentMode'] });
      expect(() => new AirConditioner(control, createFakeHost())).toThrow("No latest event received for 'silentMode'");
    });
  });

  describe('Loxone -> Matter', () => {
    test('reports captured live room temperatures as whole hundredths without echo', async () => {
      const { endpoint, control, device, host } = await createAc();
      const replayed = await replayLiveEvents(device, control, 'AcControl', (event) => {
        const expected = Math.round((event.value ?? 0) * 100);
        expect(endpoint.getAttribute(Thermostat, 'localTemperature')).toBe(expected);
        expect(endpoint.getAttribute(TemperatureMeasurement, 'measuredValue')).toBe(expected);
      });
      expect(replayed.map((event) => event.state)).toContain('temperature');
      await settle();
      expect(host.sent).toEqual([]);
    });

    test('restores the captured state: off, cooling mode, 21.7 °C room, 23 °C target', async () => {
      const { endpoint, device, host } = await createAc();
      await device.restoreState();
      await settle();

      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
      expect(endpoint.getAttribute(Thermostat, 'systemMode')).toBe(Thermostat.SystemMode.Cool);
      expect(endpoint.getAttribute(Thermostat, 'localTemperature')).toBe(2170);
      expect(endpoint.getAttribute(TemperatureMeasurement, 'measuredValue')).toBe(2170);
      expect(endpoint.getAttribute(Thermostat, 'occupiedCoolingSetpoint')).toBe(2300);
      expect(endpoint.getAttribute(Thermostat, 'occupiedHeatingSetpoint')).toBe(2300);
      expect(endpoint.getAttribute(FanControl, 'fanMode')).toBe(FanControl.FanMode.Off);
      expect(endpoint.getAttribute(FanControl, 'percentSetting')).toBe(0);
      expect(host.sent).toEqual([]);
    });

    test.each([
      [1, FanControl.FanMode.Auto, null],
      [2, FanControl.FanMode.Low, 16],
      [4, FanControl.FanMode.Medium, 50],
      [5, FanControl.FanMode.Medium, 66],
      [7, FanControl.FanMode.High, 100],
      [0, FanControl.FanMode.Off, 0],
    ])('maps Loxone fan speed %d while on to fan mode %d at %s%%', async (fan, fanMode, percent) => {
      const { endpoint, control, device, host } = await createAc();
      await sendLoxoneEvent(device, control, 'status', 1);
      await sendLoxoneEvent(device, control, 'fan', fan);
      await settle();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);
      expect(endpoint.getAttribute(FanControl, 'fanMode')).toBe(fanMode);
      expect(endpoint.getAttribute(FanControl, 'percentSetting')).toBe(percent);
      expect(host.sent).toEqual([]);
    });

    test('reports the fan as off while the AC is off and keeps unknown speeds unchanged', async () => {
      const { endpoint, control, device } = await createAc({ status: 1, fan: 4 });
      await device.restoreState();
      expect(endpoint.getAttribute(FanControl, 'percentSetting')).toBe(50);

      await sendLoxoneEvent(device, control, 'fan', 9);
      expect(endpoint.getAttribute(FanControl, 'percentSetting')).toBe(50);

      await sendLoxoneEvent(device, control, 'status', 0);
      expect(endpoint.getAttribute(FanControl, 'fanMode')).toBe(FanControl.FanMode.Off);
      expect(endpoint.getAttribute(FanControl, 'percentSetting')).toBe(0);
    });

    test('maps Loxone modes and temperatures without echo', async () => {
      const { endpoint, control, device, host } = await createAc();

      await sendLoxoneEvent(device, control, 'mode', 2);
      expect(endpoint.getAttribute(Thermostat, 'systemMode')).toBe(Thermostat.SystemMode.Heat);
      await sendLoxoneEvent(device, control, 'mode', 5);
      expect(endpoint.getAttribute(Thermostat, 'systemMode')).toBe(Thermostat.SystemMode.FanOnly);
      await sendLoxoneEvent(device, control, 'targetTemperature', 24.5);
      expect(endpoint.getAttribute(Thermostat, 'occupiedCoolingSetpoint')).toBe(2450);
      expect(endpoint.getAttribute(Thermostat, 'occupiedHeatingSetpoint')).toBe(2450);
      await sendLoxoneEvent(device, control, 'temperature', 22.3);
      expect(endpoint.getAttribute(Thermostat, 'localTemperature')).toBe(2230);
      await sendLoxoneEvent(device, control, 'silentMode', 1);

      await settle();
      expect(host.sent).toEqual([]);
    });
  });

  describe('Matter -> Loxone', () => {
    test('forwards on and off commands', async () => {
      const { endpoint, host } = await createAc();
      await endpoint.invokeBehaviorCommand(OnOff, 'on');
      await endpoint.invokeBehaviorCommand(OnOff, 'off');
      await settle();
      expect(sentCommands(host)).toEqual(['on', 'off']);
    });

    test('forwards controller setpoint changes as whole degrees', async () => {
      const { endpoint, host } = await createAc();
      await invokeSubscribeHandler(endpoint, Thermostat, 'occupiedCoolingSetpoint', 2440, 2300);
      await invokeSubscribeHandler(endpoint, Thermostat, 'occupiedHeatingSetpoint', 2050, 2300);
      await settle();
      expect(sentCommands(host)).toEqual(['setTarget/24', 'setTarget/21']);
    });

    test.each([
      [Thermostat.SystemMode.Off, 'off'],
      [Thermostat.SystemMode.Auto, 'setMode/1'],
      [Thermostat.SystemMode.Cool, 'setMode/3'],
      [Thermostat.SystemMode.Heat, 'setMode/2'],
      [Thermostat.SystemMode.FanOnly, 'setMode/5'],
      [Thermostat.SystemMode.Dry, 'setMode/4'],
    ])('forwards system mode %d as %s', async (mode, command) => {
      const { endpoint, host } = await createAc();
      await invokeSubscribeHandler(endpoint, Thermostat, 'systemMode', mode, Thermostat.SystemMode.Cool);
      await settle();
      expect(sentCommands(host)).toEqual([command]);
    });

    test('ignores system modes Loxone cannot represent', async () => {
      const { endpoint, host } = await createAc();
      await invokeSubscribeHandler(endpoint, Thermostat, 'systemMode', Thermostat.SystemMode.EmergencyHeat, Thermostat.SystemMode.Cool);
      await settle();
      expect(host.sent).toEqual([]);
    });

    test.each([
      [0, ['setFan/0']],
      [1, ['on', 'setFan/2']],
      [16, ['on', 'setFan/2']],
      [17, ['on', 'setFan/3']],
      [50, ['on', 'setFan/4']],
      [100, ['on', 'setFan/7']],
      [null, ['on', 'setFan/1']],
    ])('forwards percentSetting %s as %j', async (percent, commands) => {
      const { endpoint, host } = await createAc();
      await invokeSubscribeHandler(endpoint, FanControl, 'percentSetting', percent, 0);
      await settle();
      expect(sentCommands(host)).toEqual(commands);
    });

    test('turns the AC off for 0% when Loxone has no fan-off speed', async () => {
      const { endpoint, host } = await createAc({}, { fanspeed: fanSpeeds(1, 2, 3) });
      await invokeSubscribeHandler(endpoint, FanControl, 'percentSetting', 0, 50);
      await settle();
      expect(sentCommands(host)).toEqual(['off']);
    });

    test('forwards fanMode only when Loxone has no Auto speed', async () => {
      const withAuto = await createAc();
      await invokeSubscribeHandler(withAuto.endpoint, FanControl, 'fanMode', FanControl.FanMode.High, FanControl.FanMode.Off);
      await settle();
      expect(withAuto.host.sent).toEqual([]);
      await removeLoxoneDevices();

      const { endpoint, host } = await createAc({}, { fanspeed: fanSpeeds(0, 2, 3) });
      await invokeSubscribeHandler(endpoint, FanControl, 'fanMode', FanControl.FanMode.Low, FanControl.FanMode.Off);
      await invokeSubscribeHandler(endpoint, FanControl, 'fanMode', FanControl.FanMode.High, FanControl.FanMode.Low);
      await invokeSubscribeHandler(endpoint, FanControl, 'fanMode', FanControl.FanMode.Off, FanControl.FanMode.High);
      await invokeSubscribeHandler(endpoint, FanControl, 'fanMode', FanControl.FanMode.Medium, FanControl.FanMode.Off);
      await settle();
      expect(sentCommands(host)).toEqual(['on', 'setFan/2', 'on', 'setFan/3', 'setFan/0']);
    });

    test('does not forward attribute changes made locally, such as Loxone feedback', async () => {
      const { endpoint, host } = await createAc();
      await endpoint.setAttribute(Thermostat, 'occupiedCoolingSetpoint', 2500);
      await endpoint.setAttribute(Thermostat, 'systemMode', Thermostat.SystemMode.Heat);
      await endpoint.setAttribute(FanControl, 'percentSetting', 50);
      await settle();
      expect(host.sent).toEqual([]);
    });

    test('keeps fan commands in order and continues after a failure', async () => {
      const { endpoint, host } = await createAc();
      const errorSpy = vi.spyOn(endpoint.log, 'error');
      host.sendControlCommand.mockRejectedValueOnce(new Error('Miniserver unavailable'));

      await invokeSubscribeHandler(endpoint, FanControl, 'percentSetting', 50, 0);
      await invokeSubscribeHandler(endpoint, FanControl, 'percentSetting', 100, 50);
      await settle();

      expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Miniserver unavailable'));
      // The first batch stops at its failing command; the next batch is still sent in order.
      expect(host.sendControlCommand.mock.calls.map(([, command]) => command)).toEqual(['on', 'on', 'setFan/7']);
    });
  });

  test('declares its type names', () => {
    expect(AirConditioner.typeNames()).toEqual(['airconditioner', 'ac']);
  });
});
