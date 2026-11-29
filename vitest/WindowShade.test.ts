import type { MatterbridgeEndpoint } from 'matterbridge';
import { WindowCovering } from 'matterbridge/matter/clusters';

import { WindowShade } from '../src/devices/WindowShade.js';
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

const liftStatus = (endpoint: MatterbridgeEndpoint): WindowCovering.MovementStatus | undefined => endpoint.getAttribute(WindowCovering, 'operationalStatus')?.lift;

// The captured Jalousie is fully closed (position 1) and not moving.
describe('WindowShade', () => {
  beforeAll(async () => {
    await startMatterEnvironment('WindowShade', 6107);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  async function createShade(states: Record<string, number> = {}): Promise<DeviceFixture<WindowShade>> {
    const host = createFakeHost();
    const control = buildControl('Jalousie', { states });
    const device = await addLoxoneDevice(new WindowShade(control, host));
    return { host, control, device, endpoint: device.Endpoint };
  }

  test('restores the captured closed position', async () => {
    const { endpoint, device, host } = await createShade();
    expect(endpoint.getAttribute(WindowCovering, 'currentPositionLiftPercent100ths')).toBe(10000);

    await device.restoreState();
    expect(endpoint.getAttribute(WindowCovering, 'targetPositionLiftPercent100ths')).toBe(10000);
    expect(liftStatus(endpoint)).toBe(WindowCovering.MovementStatus.Stopped);
    expect(host.sent).toEqual([]);
  });

  test('maps Loxone position events to hundredths of a percent', async () => {
    const { endpoint, control, device, host } = await createShade();
    await sendLoxoneEvent(device, control, 'position', 0.42);
    expect(endpoint.getAttribute(WindowCovering, 'currentPositionLiftPercent100ths')).toBe(4200);
    await settle();
    expect(host.sent).toEqual([]);
  });

  // 0.57 * 10000 is 5699.999999999999 in floating point.
  test('rounds fractional Loxone positions to whole hundredths', async () => {
    const { endpoint, control, device } = await createShade();
    await sendLoxoneEvent(device, control, 'position', 0.57);
    expect(endpoint.getAttribute(WindowCovering, 'currentPositionLiftPercent100ths')).toBe(5700);
  });

  test('reports movement from the up/down flags after a short debounce', async () => {
    const { endpoint, control, device, host } = await createShade();

    await sendLoxoneEvent(device, control, 'targetPosition', 0.2);
    await sendLoxoneEvent(device, control, 'up', 1);
    expect(liftStatus(endpoint)).toBe(WindowCovering.MovementStatus.Stopped);
    await settle(150);
    expect(liftStatus(endpoint)).toBe(WindowCovering.MovementStatus.Opening);
    expect(endpoint.getAttribute(WindowCovering, 'targetPositionLiftPercent100ths')).toBe(2000);

    await sendLoxoneEvent(device, control, 'up', 0);
    await sendLoxoneEvent(device, control, 'down', 1);
    await settle(150);
    expect(liftStatus(endpoint)).toBe(WindowCovering.MovementStatus.Closing);

    // Conflicting flags are reported as stopped.
    await sendLoxoneEvent(device, control, 'up', 1);
    await settle(150);
    expect(liftStatus(endpoint)).toBe(WindowCovering.MovementStatus.Stopped);

    expect(host.sent).toEqual([]);
  });

  test.each([
    ['upOrOpen', undefined, 'FullUp'],
    ['downOrClose', undefined, 'FullDown'],
    ['stopMotion', undefined, 'stop'],
    ['goToLiftPercentage', 4200, 'manualPosition/42'],
    ['goToLiftPercentage', 9949, 'manualPosition/99'],
    ['goToLiftPercentage', 9950, 'FullDown'],
    ['goToLiftPercentage', 49, 'FullUp'],
    ['goToLiftPercentage', 150, 'manualPosition/2'],
  ] as const)('forwards %s %s as %s', async (command, liftPercent100thsValue, loxoneCommand) => {
    const { endpoint, host, control } = await createShade({ position: 0.5 });
    await (liftPercent100thsValue === undefined
      ? endpoint.invokeBehaviorCommand(WindowCovering, command)
      : endpoint.invokeBehaviorCommand(WindowCovering, 'goToLiftPercentage', { liftPercent100thsValue }));
    await settle();
    expect(sentCommands(host)).toEqual([loxoneCommand]);
    expect(host.sent[0].uuidAction).toBe(control.structureSection.uuidAction);
  });

  test('declares its type names', () => {
    expect(WindowShade.typeNames()).toEqual(['shade', 'windowshade', 'shading']);
  });
});
