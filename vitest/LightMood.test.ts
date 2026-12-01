import { OnOff } from 'matterbridge/matter/clusters';

import { LightMood } from '../src/devices/LightMood.js';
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

// The captured lighting controller has moods 777 (all off), 778 (all on), 1, 2, 3 and 4, with 778 active.
describe('LightMood', () => {
  beforeAll(async () => {
    await startMatterEnvironment('LightMood', 6109);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  async function createMood(moodId: string): Promise<DeviceFixture<LightMood>> {
    const host = createFakeHost();
    const control = buildControl('LightControllerV2');
    const device = await addLoxoneDevice(new LightMood(control, host, { moodId }));
    return { host, control, device, endpoint: device.Endpoint };
  }

  // The full name exceeds 32 bytes, so the controller part is shortened to keep the mood name.
  test.each([
    ['0', 778, 'Mood 778', 'Test Room/LightControllerV/Mood 778', true],
    ['99', 777, 'Mood 777', 'Test Room/LightControllerV/Mood 777', false],
    ['2', 2, 'Mood 2', 'Test Room/LightControllerV2 /Mood 2', false],
  ])('moodId %s maps to mood %d (%s) named %s, initially on=%s', async (moodId, expectedId, name, longname, onOff) => {
    const { device, endpoint } = await createMood(moodId);
    expect(device.moodId).toBe(expectedId);
    expect(device.moodName).toBe(name);
    expect(device.longname).toBe(longname);
    expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(onOff);
  });

  test.each([
    [undefined, 'requires a valid moodId'],
    ['abc', 'requires a valid moodId'],
    ['55', 'Mood with ID 55 not found'],
  ])('rejects moodId %s', (moodId, message) => {
    const control = buildControl('LightControllerV2');
    expect(() => new LightMood(control, createFakeHost(), moodId === undefined ? {} : { moodId })).toThrow(message);
  });

  test('follows activeMoods and ignores moodList updates without echo', async () => {
    const { endpoint, control, device, host } = await createMood('2');

    await sendLoxoneEvent(device, control, 'activeMoods', '[2,4]');
    expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);

    await sendLoxoneEvent(device, control, 'moodList', '[]');
    expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);

    await sendLoxoneEvent(device, control, 'activeMoods', '[778]');
    expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);

    await device.restoreState();
    await settle();
    expect(host.sent).toEqual([]);
  });

  test('adds and removes the mood for Matter on and off', async () => {
    const { endpoint, host, control } = await createMood('99');
    await endpoint.invokeBehaviorCommand(OnOff, 'on');
    await endpoint.invokeBehaviorCommand(OnOff, 'off');
    await settle();
    expect(sentCommands(host)).toEqual(['addMood/777', 'removeMood/777']);
    expect(host.sent[0].uuidAction).toBe(control.structureSection.uuidAction);
  });

  test('declares its type names', () => {
    expect(LightMood.typeNames()).toEqual(['mood']);
  });
});
