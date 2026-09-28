import type Control from 'loxone-ts-api/dist/Structure/Control.js';
import { OnOff } from 'matterbridge/matter/clusters';

import { RadioButton } from '../src/devices/RadioButton.js';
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
import { buildControl, sendLoxoneEvent } from './helpers/loxoneFixtures.js';

// The captured Radio has outputs 1, 2, 3, 7 and 8, an "All off" entry and output 8 active.
describe('RadioButton', () => {
  beforeAll(async () => {
    await startMatterEnvironment('RadioButton', 6106);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  async function createRadio(outputIds: string[], options: Parameters<typeof buildControl>[1] = {}): Promise<{ host: FakeHost; control: Control; buttons: RadioButton[] }> {
    const host = createFakeHost();
    const control = buildControl('Radio', options);
    const buttons: RadioButton[] = [];
    for (const outputId of outputIds) buttons.push(await addLoxoneDevice(new RadioButton(control, host, { outputId })));
    return { host, control, buttons };
  }

  test('creates one endpoint per output, named after the output', async () => {
    const { buttons, host } = await createRadio(['8', '1', 'allOff']);
    expect(buttons.map((button) => button.longname)).toEqual(['Test Room/Radio sample/Output 8', 'Test Room/Radio sample/Output 1', 'Test Room/Radio sample/All off']);
    expect(buttons.map((button) => button.Endpoint.getAttribute(OnOff, 'onOff'))).toEqual([true, false, false]);
    expect(new Set(buttons.map((button) => button.Endpoint.serialNumber)).size).toBe(3);
    expect(host.sent).toEqual([]);
  });

  test.each([
    [undefined, 'requires outputId 1-16 or allOff'],
    ['17', 'requires outputId 1-16 or allOff'],
    ['01', 'requires outputId 1-16 or allOff'],
    ['abc', 'requires outputId 1-16 or allOff'],
    ['5', 'Could not find output 5'],
  ])('rejects outputId %s', (outputId, message) => {
    const control = buildControl('Radio');
    expect(() => new RadioButton(control, createFakeHost(), outputId === undefined ? {} : { outputId })).toThrow(message);
  });

  test('rejects allOff when the Radio has no all-off entry', () => {
    const control = buildControl('Radio', { details: { allOff: '  ' } });
    expect(() => new RadioButton(control, createFakeHost(), { outputId: 'allOff' })).toThrow('does not support allOff');
  });

  test('accepts 0 as an alias for allOff', async () => {
    const { buttons } = await createRadio(['0']);
    expect(buttons[0].outputId).toBe(0);
    expect(buttons[0].outputName).toBe('All off');
  });

  test('moves the on state between outputs on Loxone activeOutput events without echo', async () => {
    const { control, buttons, host } = await createRadio(['1', '8', 'allOff']);
    const onStates = (): (boolean | undefined)[] => buttons.map((button) => button.Endpoint.getAttribute(OnOff, 'onOff'));

    await sendLoxoneEvent(buttons[0], control, 'activeOutput', 1);
    await sendLoxoneEvent(buttons[1], control, 'activeOutput', 1);
    await sendLoxoneEvent(buttons[2], control, 'activeOutput', 1);
    expect(onStates()).toEqual([true, false, false]);

    for (const button of buttons) await sendLoxoneEvent(button, control, 'activeOutput', 0);
    expect(onStates()).toEqual([false, false, true]);

    await settle();
    expect(host.sent).toEqual([]);
  });

  test('selects an output with its number and deselects the active output with reset', async () => {
    const { buttons, host, control } = await createRadio(['2', '8']);
    await buttons[0].Endpoint.invokeBehaviorCommand(OnOff, 'on');
    await settle();
    expect(host.sent).toEqual([{ uuidAction: control.structureSection.uuidAction, command: '2' }]);

    await buttons[0].Endpoint.invokeBehaviorCommand(OnOff, 'off');
    await settle();
    expect(sentCommands(host)).toEqual(['2', 'reset']);
  });

  test('does not deselect an output that is not active', async () => {
    const { buttons, host } = await createRadio(['1']);
    await buttons[0].Endpoint.invokeBehaviorCommand(OnOff, 'off');
    await settle();
    expect(host.sent).toEqual([]);
  });

  test('turning allOff on resets, turning it off is refused', async () => {
    const { buttons, host } = await createRadio(['allOff'], { states: { activeOutput: 0 } });
    const allOff = buttons[0].Endpoint;

    await allOff.invokeBehaviorCommand(OnOff, 'on');
    await settle();
    expect(sentCommands(host)).toEqual(['reset']);

    await expect(allOff.invokeBehaviorCommand(OnOff, 'off')).rejects.toThrow('allOff');
    await settle();
    expect(sentCommands(host)).toEqual(['reset']);
  });

  test('serialises commands across outputs and uses the last selection until Loxone reports back', async () => {
    const { buttons, host } = await createRadio(['1', '2']);
    await Promise.all([buttons[0].Endpoint.invokeBehaviorCommand(OnOff, 'on'), buttons[1].Endpoint.invokeBehaviorCommand(OnOff, 'on')]);
    await settle();
    expect(sentCommands(host)).toEqual(['1', '2']);

    // Output 2 was selected last, so output 1 is no longer considered active.
    await buttons[0].Endpoint.invokeBehaviorCommand(OnOff, 'off');
    await settle();
    expect(sentCommands(host)).toEqual(['1', '2']);
  });

  test('uses newer Loxone feedback instead of the last sent selection', async () => {
    const { buttons, control, host } = await createRadio(['1', '2']);
    await buttons[1].Endpoint.invokeBehaviorCommand(OnOff, 'on');
    await settle();

    await sendLoxoneEvent(buttons[0], control, 'activeOutput', 1);
    await buttons[0].Endpoint.invokeBehaviorCommand(OnOff, 'off');
    await settle();
    expect(sentCommands(host)).toEqual(['2', 'reset']);
  });

  test('declares its type names', () => {
    expect(RadioButton.typeNames()).toEqual(['radio', 'radiobutton']);
  });
});
