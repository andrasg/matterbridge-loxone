import { BooleanState, IlluminanceMeasurement, OccupancySensing, PressureMeasurement, RelativeHumidityMeasurement, TemperatureMeasurement } from 'matterbridge/matter/clusters';

import { ContactSensor } from '../src/devices/ContactSensor.js';
import { HumiditySensor } from '../src/devices/HumiditySensor.js';
import { LightSensor } from '../src/devices/LightSensor.js';
import { MotionSensor } from '../src/devices/MotionSensor.js';
import { PressureSensor } from '../src/devices/PressureSensor.js';
import { TemperatureSensor } from '../src/devices/TemperatureSensor.js';
import { WaterLeakSensor } from '../src/devices/WaterLeakSensor.js';
import { addLoxoneDevice, createFakeHost, removeLoxoneDevices, startMatterEnvironment, stopMatterEnvironment } from './helpers/deviceHarness.js';
import { buildControl, replayLiveEvents, sendLoxoneEvent } from './helpers/loxoneFixtures.js';

// Analog sensors use the captured InfoOnlyAnalog (value 28), digital sensors the captured InfoOnlyDigital (active 1).
describe('sensors', () => {
  beforeAll(async () => {
    await startMatterEnvironment('Sensors', 6110);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  describe.each([
    ['TemperatureSensor', TemperatureSensor, TemperatureMeasurement, 2800, [[21.7, 2170] as const, [-3.5, -350] as const], ['temperature']],
    ['HumiditySensor', HumiditySensor, RelativeHumidityMeasurement, 2800, [[45.5, 4550] as const, [100, 10000] as const], ['humidity']],
    [
      'PressureSensor',
      PressureSensor,
      PressureMeasurement,
      28,
      [[1013.4, 1013] as const, [40000, 32767] as const, [-32000, -32000] as const, [Number.NaN, 0] as const],
      ['pressure'],
    ],
    ['LightSensor', LightSensor, IlluminanceMeasurement, 14473, [[0, 0] as const, [1000, 30001] as const], ['lightsensor']],
  ] as const)('%s', (_name, SensorClass, cluster, initial, updates, typeNames) => {
    test('starts from the captured value and follows Loxone value events', async () => {
      const host = createFakeHost();
      const control = buildControl('InfoOnlyAnalog');
      const device = await addLoxoneDevice(new SensorClass(control, host));
      expect(device.Endpoint.getAttribute(cluster, 'measuredValue')).toBe(initial);

      for (const [loxoneValue, matterValue] of updates) {
        await sendLoxoneEvent(device, control, 'value', loxoneValue);
        expect(device.Endpoint.getAttribute(cluster, 'measuredValue')).toBe(matterValue);
      }

      await device.restoreState();
      expect(host.sent).toEqual([]);
    });

    test('ignores text events', async () => {
      const control = buildControl('InfoOnlyAnalog');
      const device = await addLoxoneDevice(new SensorClass(control, createFakeHost()));
      await sendLoxoneEvent(device, control, 'value', 'not a number');
      expect(device.Endpoint.getAttribute(cluster, 'measuredValue')).toBe(initial);
    });

    test('declares its type names', () => {
      expect(SensorClass.typeNames()).toEqual(typeNames);
    });
  });

  test('scales fractional temperatures to whole hundredths', async () => {
    const control = buildControl('InfoOnlyAnalog');
    const device = await addLoxoneDevice(new TemperatureSensor(control, createFakeHost()));
    await sendLoxoneEvent(device, control, 'value', 19.9);
    expect(device.Endpoint.getAttribute(TemperatureMeasurement, 'measuredValue')).toBe(1990);
  });

  // -32768 is the null value of Matter's nullable int16.
  test('clamps very low pressure to the Matter minimum', async () => {
    const control = buildControl('InfoOnlyAnalog');
    const device = await addLoxoneDevice(new PressureSensor(control, createFakeHost()));
    await sendLoxoneEvent(device, control, 'value', -40000);
    expect(device.Endpoint.getAttribute(PressureMeasurement, 'measuredValue')).toBe(-32767);
  });

  test('reports captured live analog readings as whole hundredths', async () => {
    const host = createFakeHost();
    const control = buildControl('InfoOnlyAnalog');
    const device = await addLoxoneDevice(new TemperatureSensor(control, host));

    const replayed = await replayLiveEvents(device, control, 'InfoOnlyAnalog', (event) => {
      expect(device.Endpoint.getAttribute(TemperatureMeasurement, 'measuredValue')).toBe(Math.round((event.value ?? 0) * 100));
    });
    expect(replayed.length).toBeGreaterThan(0);
    expect(replayed.some((event) => !Number.isInteger((event.value ?? 0) * 100))).toBe(true);
    expect(host.sent).toEqual([]);
  });

  test('follows a captured live digital pulse sequence', async () => {
    const host = createFakeHost();
    const control = buildControl('InfoOnlyDigital');
    const device = await addLoxoneDevice(new ContactSensor(control, host));

    const replayed = await replayLiveEvents(device, control, 'InfoOnlyDigital', (event) => {
      expect(device.Endpoint.getAttribute(BooleanState.id, 'stateValue')).toBe(event.value === 1);
    });
    expect(replayed.map((event) => event.value)).toContain(0);
    expect(replayed.map((event) => event.value)).toContain(1);
    expect(host.sent).toEqual([]);
  });

  describe.each([
    ['ContactSensor', ContactSensor, BooleanState, 'stateValue', true, false, ['contactsensor', 'contact']],
    ['WaterLeakSensor', WaterLeakSensor, BooleanState, 'stateValue', true, false, ['leak', 'waterleak']],
    ['MotionSensor', MotionSensor, OccupancySensing, 'occupancy', { occupied: true }, { occupied: false }, ['motion', 'presence', 'occupancy']],
  ] as const)('%s', (_name, SensorClass, cluster, attribute, activeValue, inactiveValue, typeNames) => {
    test('starts from the captured active state and follows Loxone events', async () => {
      const host = createFakeHost();
      const control = buildControl('InfoOnlyDigital');
      const device = await addLoxoneDevice(new SensorClass(control, host));
      expect(device.Endpoint.getAttribute(cluster.id, attribute)).toEqual(activeValue);

      await sendLoxoneEvent(device, control, 'active', 0);
      expect(device.Endpoint.getAttribute(cluster.id, attribute)).toEqual(inactiveValue);

      await device.restoreState();
      expect(device.Endpoint.getAttribute(cluster.id, attribute)).toEqual(inactiveValue);
      expect(host.sent).toEqual([]);
    });

    test('declares its type names', () => {
      expect(SensorClass.typeNames()).toEqual(typeNames);
    });
  });
});
