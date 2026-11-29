import { OnOff } from 'matterbridge/matter/clusters';

import { OnOffButton } from '../src/devices/OnOffButton.js';
import { OnOffLight } from '../src/devices/OnOffLight.js';
import { OnOffOutlet } from '../src/devices/OnOffOutlet.js';
import { OnOffSwitch } from '../src/devices/OnOffSwitch.js';
import { PushButton } from '../src/devices/PushButton.js';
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

describe('on/off devices', () => {
  beforeAll(async () => {
    await startMatterEnvironment('OnOffDevices', 6104);
  });

  afterEach(async () => {
    await removeLoxoneDevices();
  });

  afterAll(async () => {
    await stopMatterEnvironment();
  });

  describe('OnOffLight (lighting controller Switch output)', () => {
    async function createLight(active?: number): Promise<DeviceFixture<OnOffLight>> {
      const host = createFakeHost();
      const control = buildControl('LightControllerV2/Switch', active === undefined ? {} : { states: { active } });
      const device = await addLoxoneDevice(new OnOffLight(control, host));
      return { host, control, device, endpoint: device.Endpoint };
    }

    test('follows Loxone active events without echo', async () => {
      const { endpoint, control, device, host } = await createLight();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);

      await sendLoxoneEvent(device, control, 'active', 1);
      await settle();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);

      await device.restoreState();
      await sendLoxoneEvent(device, control, 'active', 0);
      await settle();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
      expect(host.sent).toEqual([]);
    });

    test('forwards Matter on, off and toggle as on/off', async () => {
      const { endpoint, host, control } = await createLight();
      await endpoint.invokeBehaviorCommand(OnOff, 'on');
      await settle();
      await endpoint.invokeBehaviorCommand(OnOff, 'toggle');
      await settle();
      await endpoint.invokeBehaviorCommand(OnOff, 'toggle');
      await settle();
      expect(sentCommands(host)).toEqual(['on', 'off', 'on']);
      expect(host.sent[0].uuidAction).toBe(control.uuidAction);
    });

    test('does not send a command for a Matter on while already on', async () => {
      const { endpoint, host } = await createLight(1);
      await endpoint.invokeBehaviorCommand(OnOff, 'on');
      await settle();
      expect(host.sent).toEqual([]);
    });
  });

  describe.each([
    ['OnOffSwitch', OnOffSwitch, ['switch']],
    ['OnOffOutlet', OnOffOutlet, ['outlet', 'socket', 'plug']],
  ] as const)('%s', (_name, DeviceClass, typeNames) => {
    async function createDevice(): Promise<DeviceFixture<OnOffSwitch | OnOffOutlet>> {
      const host = createFakeHost();
      const control = buildControl('Switch');
      const device = await addLoxoneDevice(new DeviceClass(control, host));
      return { host, control, device, endpoint: device.Endpoint };
    }

    test('follows captured live Switch events without echo', async () => {
      const { endpoint, control, device, host } = await createDevice();
      const replayed = await replayLiveEvents(device, control, 'Switch', (event) => {
        expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(event.value === 1);
      });
      expect(replayed.length).toBeGreaterThan(0);
      await settle();
      expect(host.sent).toEqual([]);
    });

    test('starts from the captured active=1 state and follows Loxone events without echo', async () => {
      const { endpoint, control, device, host } = await createDevice();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);

      await sendLoxoneEvent(device, control, 'active', 0);
      await settle();
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
      expect(host.sent).toEqual([]);
    });

    test('sends the Matter command name to the control uuidAction', async () => {
      const { endpoint, control, host } = await createDevice();
      await endpoint.invokeBehaviorCommand(OnOff, 'off');
      await endpoint.invokeBehaviorCommand(OnOff, 'on');
      await settle();
      expect(host.sent).toEqual([
        { uuidAction: control.structureSection.uuidAction, command: 'off' },
        { uuidAction: control.structureSection.uuidAction, command: 'on' },
      ]);
    });

    test('declares its type names', () => {
      expect(DeviceClass.typeNames()).toEqual(typeNames);
    });
  });

  describe('OnOffButton', () => {
    test('sends a pulse for Matter on and resets itself to off', async () => {
      const host = createFakeHost();
      const device = await addLoxoneDevice(new OnOffButton(buildControl('Pushbutton'), host));
      const endpoint = device.Endpoint;

      await endpoint.invokeBehaviorCommand(OnOff, 'on');
      await settle();
      expect(sentCommands(host)).toEqual(['pulse']);
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(true);

      await settle(1100);
      expect(endpoint.getAttribute(OnOff, 'onOff')).toBe(false);
      expect(sentCommands(host)).toEqual(['pulse']);
    });

    test('sends off for Matter off and mirrors Loxone active', async () => {
      const host = createFakeHost();
      const control = buildControl('Pushbutton');
      const device = await addLoxoneDevice(new OnOffButton(control, host));

      await sendLoxoneEvent(device, control, 'active', 1);
      await settle();
      expect(device.Endpoint.getAttribute(OnOff, 'onOff')).toBe(true);

      await device.Endpoint.invokeBehaviorCommand(OnOff, 'off');
      await settle();
      expect(sentCommands(host)).toEqual(['off']);
    });
  });

  describe('PushButton', () => {
    test('emits a single press for each Loxone active=1 pulse and nothing on release', async () => {
      const host = createFakeHost();
      const control = buildControl('Pushbutton');
      const device = await addLoxoneDevice(new PushButton(control, host));
      const triggerSpy = vi.spyOn(device.Endpoint, 'triggerSwitchEvent');

      await device.restoreState();
      await sendLoxoneEvent(device, control, 'active', 1);
      await sendLoxoneEvent(device, control, 'active', 0);
      await sendLoxoneEvent(device, control, 'active', 1);

      expect(triggerSpy).toHaveBeenCalledTimes(2);
      expect(triggerSpy).toHaveBeenCalledWith('Single', device.Endpoint.log);
      expect(host.sent).toEqual([]);
    });
  });
});
