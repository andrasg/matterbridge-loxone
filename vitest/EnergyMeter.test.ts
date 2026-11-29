import { electricalSensor, onOffLightSwitch } from 'matterbridge';
import { Descriptor, ElectricalEnergyMeasurement, ElectricalPowerMeasurement, OnOff, PowerTopology } from 'matterbridge/matter/clusters';

import { OnOffSwitch } from '../src/devices/OnOffSwitch.js';
import { addLoxoneDevice, createFakeHost, removeLoxoneDevices, startMatterEnvironment, stopMatterEnvironment } from './helpers/deviceHarness.js';
import { buildControl, buildMeterControl, createTextEvent, createValueEvent } from './helpers/loxoneFixtures.js';

describe('meter=<UUID> electrical monitoring', () => {
  beforeAll(async () => {
    await startMatterEnvironment('EnergyMeter', 6114);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  test('adds electrical measurement to the same endpoint as the device with initial kW and kWh readings', async () => {
    const host = createFakeHost();
    const meter = buildMeterControl({ actual: 0.625, total: 12.3 });
    const device = new OnOffSwitch(buildControl('Switch'), host);
    device.WithEnergyMeter(meter);
    await addLoxoneDevice(device);

    const sensor = device.Endpoint;
    expect(sensor.getChildEndpoints()).toEqual([]);
    expect(sensor.getDeviceTypes()).toContainEqual(onOffLightSwitch);
    expect(sensor.hasClusterServer(OnOff)).toBe(true);
    const listedTypes = sensor.getAttribute(Descriptor, 'deviceTypeList')?.map((entry) => entry.deviceType);
    expect(listedTypes).toEqual(expect.arrayContaining([onOffLightSwitch.code, electricalSensor.code]));
    expect(sensor.getDeviceTypes()).toContainEqual(electricalSensor);
    expect(sensor.hasClusterServer(PowerTopology)).toBe(true);
    expect(sensor.getAttribute(ElectricalPowerMeasurement, 'activePower')).toBe(625_000);
    expect(sensor.getAttribute(ElectricalEnergyMeasurement, 'cumulativeEnergyImported')).toEqual({ energy: 12_300_000 });
    expect(sensor.hasAttributeServer(ElectricalEnergyMeasurement, 'cumulativeEnergyExported')).toBe(false);
    expect(device.Endpoint.getAttribute(OnOff, 'onOff')).toBe(true);
    expect(host.sent).toEqual([]);
  });

  test('routes meter changes without switching the device or sending Loxone commands', async () => {
    const host = createFakeHost();
    const meter = buildMeterControl({ actual: 0.625, total: 12.3, totalNeg: 1.2 });
    const device = new OnOffSwitch(buildControl('Switch'), host);
    device.WithEnergyMeter(meter);
    await addLoxoneDevice(device);
    const sensor = device.Endpoint;
    const handleDeviceEvent = vi.spyOn(device, 'handleLoxoneDeviceEvent');

    for (const [name, value] of [
      ['actual', -0.215],
      ['total', 12.35],
      ['totalNeg', 1.25],
    ] as const) {
      const state = meter.statesByName.get(name);
      if (!state) throw new Error(`Meter state '${name}' missing`);
      const event = createValueEvent(state, value);
      state.latestEvent = event;
      await device.handleUpdateEvent(event);
    }

    expect(sensor.getAttribute(ElectricalPowerMeasurement, 'activePower')).toBe(-215_000);
    expect(sensor.getAttribute(ElectricalEnergyMeasurement, 'cumulativeEnergyImported')).toEqual({ energy: 12_350_000 });
    expect(sensor.getAttribute(ElectricalEnergyMeasurement, 'cumulativeEnergyExported')).toEqual({ energy: 1_250_000 });
    expect(handleDeviceEvent).not.toHaveBeenCalled();
    expect(host.sent).toEqual([]);

    for (const state of meter.states.values()) {
      if (state.name === 'actual') state.latestEvent = createValueEvent(state, 0.5);
    }
    await device.restoreState();
    expect(sensor.getAttribute(ElectricalPowerMeasurement, 'activePower')).toBe(500_000);

    const actual = meter.statesByName.get('actual');
    if (!actual) throw new Error('Meter actual missing');
    const warning = vi.spyOn(device.Endpoint.log, 'warn');
    await device.handleUpdateEvent(createTextEvent(actual, 'bad'));
    expect(warning).toHaveBeenCalledWith(expect.stringContaining('non-numeric energy meter event'));
    expect(handleDeviceEvent).not.toHaveBeenCalled();
  });

  test('accepts W/Wh, rejects non-electrical units and invalid controls', async () => {
    const device = new OnOffSwitch(buildControl('Switch'), createFakeHost());
    expect(() => device.WithEnergyMeter(buildMeterControl({ actual: 35.1, total: 1.25 }, '%.1f W', '%.2f Wh'))).not.toThrow();
    await addLoxoneDevice(device);
    const sensor = device.Endpoint;
    expect(sensor.getAttribute(ElectricalPowerMeasurement, 'activePower')).toBe(35_100);
    expect(sensor.getAttribute(ElectricalEnergyMeasurement, 'cumulativeEnergyImported')).toEqual({ energy: 1_250 });

    expect(() => new OnOffSwitch(buildControl('Switch'), createFakeHost()).WithEnergyMeter(buildControl('Switch'))).toThrow('is not a Loxone Meter');
    expect(() => new OnOffSwitch(buildControl('Switch'), createFakeHost()).WithEnergyMeter(buildMeterControl(undefined, '%.2fl/min'))).toThrow('must report electrical power');
    expect(() => new OnOffSwitch(buildControl('Switch'), createFakeHost()).WithEnergyMeter(buildMeterControl({ actual: 2 }))).toThrow("no initial numeric 'total'");
  });

  test('ignores non-finite, negative cumulative and unsafe readings', async () => {
    const host = createFakeHost();
    const meter = buildMeterControl();
    const device = new OnOffSwitch(buildControl('Switch'), host);
    device.WithEnergyMeter(meter);
    await addLoxoneDevice(device);
    const sensor = device.Endpoint;
    const warn = vi.spyOn(sensor.log, 'warn');
    const total = meter.statesByName.get('total');
    if (!total) throw new Error('Meter total missing');
    for (const value of [-1, -0.00000001, Number.NaN, Number.MAX_SAFE_INTEGER]) {
      await device.handleUpdateEvent(createValueEvent(total, value));
    }
    expect(sensor.getAttribute(ElectricalEnergyMeasurement, 'cumulativeEnergyImported')).toEqual({ energy: 12_300_000 });
    expect(warn.mock.calls.filter(([message]) => typeof message === 'string' && message.includes("Ignoring invalid 'total'"))).toHaveLength(4);
    expect(host.sent).toEqual([]);
  });
});
