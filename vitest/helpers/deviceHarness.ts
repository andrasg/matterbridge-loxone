// Fake DeviceHost and Matter test-environment helpers for device tests.

import type Control from 'loxone-ts-api/dist/Structure/Control.js';
import type State from 'loxone-ts-api/dist/Structure/State.js';
import type { MatterbridgeEndpoint } from 'matterbridge';
import { AnsiLogger, LogLevel, TimestampFormat } from 'matterbridge/logger';
import { addDevice, aggregator, createServerNode, createTestEnvironment, deleteDevice, destroyTestEnvironment, flushServerNode, setupTest } from 'matterbridge/test-utils/vitest';
import { vi } from 'vitest';

import type { DeviceHost } from '../../src/devices/DeviceHost.js';
import type { LoxoneDevice } from '../../src/devices/LoxoneDevice.js';
import type { LoxonePlatformConfig } from '../../src/LoxonePlatformConfig.js';

/** A command the device sent to Loxone through the host. */
export interface SentCommand {
  uuidAction: string;
  command: string;
}

/** A device created for a test, together with the fake host and control it was built from. */
export interface DeviceFixture<T extends LoxoneDevice> {
  host: FakeHost;
  control: Control;
  device: T;
  endpoint: MatterbridgeEndpoint;
}

/** A `DeviceHost` that records every Loxone command instead of sending it. */
export interface FakeHost extends DeviceHost {
  /** Commands in the order they were sent. */
  readonly sent: SentCommand[];
  /** States returned by `getState`, keyed by UUID string. */
  readonly states: Map<string, State>;
  /** The mocked `sendControlCommand`, so tests can make it reject or delay. */
  readonly sendControlCommand: ReturnType<typeof vi.fn<(uuidAction: string, command: string) => Promise<void>>>;
}

/**
 * Creates a fake host. `sendControlCommand` records and resolves unless the test overrides it.
 *
 * @returns {FakeHost} The fake host.
 */
export function createFakeHost(): FakeHost {
  const sent: SentCommand[] = [];
  const states = new Map<string, State>();
  const config: LoxonePlatformConfig = {
    name: 'matterbridge-loxone',
    type: 'DynamicPlatform',
    version: '0.0.0',
    debug: false,
    unregisterOnShutdown: false,
    host: '',
    port: 80,
    username: '',
    password: '',
    uuidsandtypes: [],
    logevents: false,
    dumpcontrols: false,
    dumpstates: false,
  };
  return {
    log: new AnsiLogger({ logName: 'LoxoneTestHost', logTimestampFormat: TimestampFormat.TIME_MILLIS, logLevel: LogLevel.INFO }),
    config,
    version: '1.2.3',
    matterbridgeVersion: '3.10.11',
    sent,
    states,
    getState: (uuid: string) => states.get(uuid),
    sendControlCommand: vi.fn(async (uuidAction: string, command: string) => {
      sent.push({ uuidAction, command });
      await Promise.resolve();
    }),
  };
}

/**
 * Returns just the command strings sent through the host.
 *
 * @param {FakeHost} host The fake host.
 * @returns {string[]} The commands in order.
 */
export function sentCommands(host: FakeHost): string[] {
  return host.sent.map((entry) => entry.command);
}

/**
 * Creates the Matterbridge test environment and a server node with an aggregator for one test file.
 * Call from `beforeAll`; pair with {@link stopMatterEnvironment} in `afterAll`.
 *
 * @param {string} name A unique name for the test file, used for its temporary home directory.
 * @param {number} port A unique Matter port for the test file.
 * @returns {Promise<void>} Resolves once the server node exists.
 */
export async function startMatterEnvironment(name: string, port: number): Promise<void> {
  await setupTest(name, false);
  await createTestEnvironment();
  await createServerNode(port);
}

/**
 * Flushes the server node and destroys the Matterbridge test environment.
 *
 * @returns {Promise<void>} Resolves once the environment is destroyed.
 */
export async function stopMatterEnvironment(): Promise<void> {
  await flushServerNode();
  await destroyTestEnvironment();
}

const addedDevices: LoxoneDevice[] = [];

/**
 * Completes a device the way `LoxonePlatform.createDevice` does and adds its endpoint to the aggregator.
 *
 * @param {LoxoneDevice} device The device to add.
 * @param {string} batteryUuid Optional battery state UUID, as configured with `battery=<UUID>`.
 * @returns {Promise<T>} The same device, for chaining.
 * @template T
 */
export async function addLoxoneDevice<T extends LoxoneDevice>(device: T, batteryUuid?: string): Promise<T> {
  if (batteryUuid) device.WithReplacableBattery(batteryUuid);
  else device.WithWiredPower();
  device.Endpoint.addRequiredClusters();
  const added = await addDevice(aggregator, device.Endpoint);
  if (!added) throw new Error(`Could not add ${device.longname} to the aggregator`);
  addedDevices.push(device);
  return device;
}

/**
 * Removes every device added with {@link addLoxoneDevice}, so the next test can reuse the same control UUIDs.
 * Call from `afterEach`.
 *
 * @returns {Promise<void>} Resolves once all devices are removed.
 */
export async function removeLoxoneDevices(): Promise<void> {
  for (const device of addedDevices.splice(0)) {
    await deleteDevice(aggregator, device.Endpoint);
  }
}

/**
 * Waits for queued microtasks and short timers so fire-and-forget command forwarding can finish.
 *
 * @param {number} ms Extra delay in milliseconds.
 * @returns {Promise<void>} Resolves after the delay.
 */
export async function settle(ms = 10): Promise<void> {
  for (let turn = 0; turn < 5; turn++) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, ms));
}
