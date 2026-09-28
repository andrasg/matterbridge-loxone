import { bridgedNode, colorTemperatureLight, MatterbridgeEndpoint } from 'matterbridge';
import { ColorControl, LevelControl, OnOff } from 'matterbridge/matter/clusters';
import { getMoveToColorTemperatureRequest, getMoveToLevelRequest } from 'matterbridge/test-utils/matter';
import { addDevice, aggregator, deleteDevice } from 'matterbridge/test-utils/vitest';

import { LightCommandBridge, type LightColorState } from '../src/devices/LightCommandBridge.js';
import { settle, startMatterEnvironment, stopMatterEnvironment } from './helpers/deviceHarness.js';

interface Harness {
  endpoint: MatterbridgeEndpoint;
  bridge: LightCommandBridge;
  sent: string[];
  colorStates: (Readonly<LightColorState> | undefined)[];
  sendCommand: ReturnType<typeof vi.fn<(command: string) => Promise<void>>>;
}

let endpointCounter = 0;
const endpoints: MatterbridgeEndpoint[] = [];

async function createHarness(sendImpl?: (command: string) => Promise<void>): Promise<Harness> {
  const endpoint = new MatterbridgeEndpoint([colorTemperatureLight, bridgedNode], { id: `bridge_test_${++endpointCounter}` })
    .createDefaultIdentifyClusterServer()
    .createDefaultBridgedDeviceBasicInformationClusterServer('Bridge test', `serial${endpointCounter}`, 0xfff1, 'Matterbridge', 'Bridge test')
    .createDefaultGroupsClusterServer()
    .createDefaultOnOffClusterServer(false)
    .createDefaultLevelControlClusterServer(254)
    .createCtColorControlClusterServer(250, 154, 455);
  endpoint.addRequiredClusters();

  const sent: string[] = [];
  const colorStates: (Readonly<LightColorState> | undefined)[] = [];
  const sendCommand = vi.fn(
    sendImpl ??
      (async (command: string): Promise<void> => {
        await Promise.resolve();
        sent.push(command);
      }),
  );
  const bridge = new LightCommandBridge(
    endpoint,
    (colorState) => {
      colorStates.push(colorState ? { ...colorState } : undefined);
      const onOff = endpoint.getAttribute(OnOff, 'onOff') ? 'on' : 'off';
      const level = endpoint.getAttribute(LevelControl, 'currentLevel');
      const mireds = colorState?.colorTemperatureMireds ?? endpoint.getAttribute(ColorControl, 'colorTemperatureMireds');
      return `${onOff}/${level}/${mireds}`;
    },
    sendCommand,
  );

  expect(await addDevice(aggregator, endpoint)).toBe(true);
  endpoints.push(endpoint);
  return { endpoint, bridge, sent, colorStates, sendCommand };
}

describe('LightCommandBridge', () => {
  beforeAll(async () => {
    await startMatterEnvironment('LightCommandBridge', 6102);
  });

  afterEach(async () => {
    for (const endpoint of endpoints.splice(0)) await deleteDevice(aggregator, endpoint);
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  test('sends nothing while idle', async () => {
    const { sendCommand } = await createHarness();
    await settle();
    expect(sendCommand).not.toHaveBeenCalled();
  });

  test('merges the attribute changes of one Matter command into a single Loxone command', async () => {
    const { endpoint, sent } = await createHarness();
    await endpoint.invokeBehaviorCommand(LevelControl, 'moveToLevelWithOnOff', getMoveToLevelRequest(127, 0, true));
    await settle();
    expect(sent).toEqual(['on/127/250']);
  });

  test('forwards a colour change together with a snapshot of the requested colour', async () => {
    const { endpoint, sent, colorStates } = await createHarness();
    await endpoint.invokeBehaviorCommand(OnOff, 'on');
    await settle();
    await endpoint.invokeBehaviorCommand(ColorControl, 'moveToColorTemperature', getMoveToColorTemperatureRequest(300, 0, true));
    await settle();
    expect(sent).toEqual(['on/254/250', 'on/254/300']);
    expect(colorStates.at(-1)).toMatchObject({ colorTemperatureMireds: 300, colorMode: ColorControl.ColorMode.ColorTemperatureMireds });
    expect(colorStates[0]).toBeUndefined();
  });

  test('does not forward updates applied from Loxone feedback', async () => {
    const { endpoint, bridge, sendCommand } = await createHarness();
    await bridge.updateFromLoxone(async () => {
      await endpoint.updateAttribute(OnOff, 'onOff', true);
      await endpoint.updateAttribute(LevelControl, 'currentLevel', 100);
      await endpoint.updateAttribute(ColorControl, 'colorTemperatureMireds', 400);
    });
    await settle();
    expect(sendCommand).not.toHaveBeenCalled();
    expect(endpoint.getAttribute(LevelControl, 'currentLevel')).toBe(100);
  });

  test('resumes forwarding after feedback, even when the feedback update throws', async () => {
    const { endpoint, bridge, sent } = await createHarness();
    await expect(
      bridge.updateFromLoxone(async () => {
        await endpoint.updateAttribute(OnOff, 'onOff', true);
        throw new Error('feedback failed');
      }),
    ).rejects.toThrow('feedback failed');

    await endpoint.invokeBehaviorCommand(OnOff, 'off');
    await settle();
    expect(sent).toEqual(['off/254/250']);
  });

  test('sends one command at a time and collapses changes made meanwhile to the latest state', async () => {
    let inFlight = 0;
    let maxInFlight = 0;
    const releases: (() => void)[] = [];
    const sent: string[] = [];
    const { endpoint } = await createHarness(async (command) => {
      inFlight++;
      maxInFlight = Math.max(maxInFlight, inFlight);
      sent.push(command);
      await new Promise<void>((resolve) => releases.push(resolve));
      inFlight--;
    });

    await endpoint.invokeBehaviorCommand(OnOff, 'on');
    await settle();
    expect(sent).toEqual(['on/254/250']);

    await endpoint.invokeBehaviorCommand(LevelControl, 'moveToLevel', getMoveToLevelRequest(100, 0, true));
    await settle();
    await endpoint.invokeBehaviorCommand(LevelControl, 'moveToLevel', getMoveToLevelRequest(50, 0, true));
    await settle();
    expect(sent).toEqual(['on/254/250']);

    releases.shift()?.();
    await settle();
    expect(sent).toEqual(['on/254/250', 'on/50/250']);

    releases.shift()?.();
    await settle();
    expect(sent).toEqual(['on/254/250', 'on/50/250']);
    expect(maxInFlight).toBe(1);
  });

  test('logs a failed command and keeps forwarding later changes', async () => {
    const { endpoint, sendCommand, sent } = await createHarness();
    const errorSpy = vi.spyOn(endpoint.log, 'error');
    sendCommand.mockRejectedValueOnce(new Error('Miniserver unavailable'));

    await endpoint.invokeBehaviorCommand(OnOff, 'on');
    await settle();
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('Miniserver unavailable'));

    await endpoint.invokeBehaviorCommand(OnOff, 'off');
    await settle();
    expect(sent).toEqual(['off/254/250']);
  });
});
