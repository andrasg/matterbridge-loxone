import { LevelControl, OnOff } from 'matterbridge/matter/clusters';
import { getMoveToLevelRequest } from 'matterbridge/test-utils/matter';

import { DimmerLight } from '../src/devices/DimmerLight.js';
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

describe('DimmerLight', () => {
  beforeAll(async () => {
    await startMatterEnvironment('DimmerLight', 6101);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  async function createDimmer(position?: number): Promise<DeviceFixture<DimmerLight>> {
    const host = createFakeHost();
    const control = buildControl('LightControllerV2/Dimmer', position === undefined ? {} : { states: { position } });
    const device = await addLoxoneDevice(new DimmerLight(control, host));
    return { host, control, device, endpoint: device.Endpoint };
  }

  test('starts off from the captured Loxone sample and only watches position, not min/max/step', async () => {
    const { endpoint, device, host } = await createDimmer();
    expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
    expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(254);
    expect([...device.statesByName.keys()]).toEqual(['position']);
    expect(host.sent).toEqual([]);
  });

  test('starts on at the scaled level when Loxone reports a position', async () => {
    const { endpoint } = await createDimmer(40);
    expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);
    expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(102);
  });

  test('maps Loxone position events to Matter without sending anything back', async () => {
    const { endpoint, control, device, host } = await createDimmer();

    await sendLoxoneEvent(device, control, 'position', 50);
    await settle();
    expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);
    expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(127);

    await sendLoxoneEvent(device, control, 'position', 100);
    await settle();
    expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(254);

    await sendLoxoneEvent(device, control, 'position', 0);
    await settle();
    expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
    // The level is kept so a later "on" can restore it.
    expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(254);

    expect(host.sent).toEqual([]);
  });

  test('sends "on" for OnOff.on so Loxone restores its last position', async () => {
    const { endpoint, host, control } = await createDimmer();
    await endpoint.invokeBehaviorCommand(OnOff, 'on');
    await settle();
    expect(host.sent).toEqual([{ uuidAction: control.uuidAction, command: 'on' }]);
  });

  test('sends "off" for OnOff.off', async () => {
    const { endpoint, host } = await createDimmer(60);
    await endpoint.invokeBehaviorCommand(OnOff, 'off');
    await settle();
    expect(sentCommands(host)).toEqual(['off']);
  });

  test('sends the scaled position for moveToLevelWithOnOff', async () => {
    const { endpoint, host } = await createDimmer();
    await endpoint.invokeBehaviorCommand(LevelControl, 'moveToLevelWithOnOff', getMoveToLevelRequest(127, 0, true));
    await settle();
    expect(sentCommands(host)).toEqual(['50']);
  });

  test('never sends position 0 for the lowest Matter level while on', async () => {
    const { endpoint, host } = await createDimmer(60);
    await endpoint.invokeBehaviorCommand(LevelControl, 'moveToLevel', getMoveToLevelRequest(1, 0, true));
    await settle();
    expect(sentCommands(host)).toEqual(['1']);
  });

  test('does not echo a Loxone update that follows a Matter command', async () => {
    const { endpoint, control, device, host } = await createDimmer();
    await endpoint.invokeBehaviorCommand(LevelControl, 'moveToLevelWithOnOff', getMoveToLevelRequest(127, 0, true));
    await settle();
    expect(sentCommands(host)).toEqual(['50']);

    await sendLoxoneEvent(device, control, 'position', 50);
    await sendLoxoneEvent(device, control, 'position', 30);
    await settle();
    expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(76);
    expect(sentCommands(host)).toEqual(['50']);
  });

  test('logs and survives a failing Loxone command', async () => {
    const { endpoint, host } = await createDimmer();
    host.sendControlCommand.mockRejectedValueOnce(new Error('Miniserver unavailable'));
    const errorSpy = vi.spyOn(endpoint.log, 'error');

    await endpoint.invokeBehaviorCommand(OnOff, 'on');
    await settle();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Miniserver unavailable'));

    await endpoint.invokeBehaviorCommand(OnOff, 'off');
    await settle();
    expect(host.sendControlCommand).toHaveBeenLastCalledWith(expect.any(String), 'off');
  });

  test('is registered for the "dimmer" type name', () => {
    expect(DimmerLight.typeNames()).toEqual(['dimmer']);
  });
});
