// Builds typed loxone-ts-api structure objects and events from the anonymised testbench samples.

import { readFileSync } from 'node:fs';

import LoxoneTextEvent from 'loxone-ts-api/dist/LoxoneEvents/LoxoneTextEvent.js';
import LoxoneValueEvent from 'loxone-ts-api/dist/LoxoneEvents/LoxoneValueEvent.js';
import Control from 'loxone-ts-api/dist/Structure/Control.js';
import Room from 'loxone-ts-api/dist/Structure/Room.js';
import State from 'loxone-ts-api/dist/Structure/State.js';
import UUID from 'loxone-ts-api/dist/WebSocketMessages/UUID.js';

/** A state value captured from the Miniserver. Value states carry `value`, text states carry `text`. */
export interface SampleEvent {
  state: string;
  value?: number;
  text?: string;
}

/** A state change received after the initial state dump, from any control of the sample's type. */
export interface LiveSampleEvent extends SampleEvent {
  /** Milliseconds after listening started. */
  atMs: number;
  /** True when the event came from the control the sample's structure section was taken from. */
  fromSampleControl: boolean;
}

/** One anonymised control captured from the Miniserver testbench. */
export interface LoxoneSample {
  uuidAction: string;
  // oxlint-disable-next-line typescript/no-explicit-any
  structureSection: Record<string, any>;
  // oxlint-disable-next-line typescript/no-explicit-any
  parentStructureSection?: Record<string, any>;
  initialEvents: SampleEvent[];
  liveEvents: LiveSampleEvent[];
}

/** Keys of the captured samples in `vitest/fixtures/loxone-samples.json`. */
export type SampleKey =
  | 'LightControllerV2'
  | 'LightControllerV2/Dimmer'
  | 'LightControllerV2/Switch'
  | 'LightControllerV2/ColorPickerV2:TunableWhite'
  | 'LightControllerV2/ColorPickerV2:Rgb'
  | 'Radio'
  | 'Jalousie'
  | 'AcControl'
  | 'SmokeAlarm'
  | 'InfoOnlyAnalog'
  | 'InfoOnlyDigital'
  | 'Switch'
  | 'Pushbutton';

/** Overrides applied when building a control from a sample. */
export interface BuildControlOptions {
  /** Replaces the initial value or text of the named states. */
  states?: Record<string, number | string>;
  /** Shallow-merged into `structureSection.details`. */
  // oxlint-disable-next-line typescript/no-explicit-any
  details?: Record<string, any>;
  /** Removes the named states from the control entirely. */
  omitStates?: string[];
  /** Leaves the named states without a latest event. */
  withoutLatestEvent?: string[];
}

const ROOM_UUID = '0f000000-0000-0001-ffff000000000000';

// oxlint-disable-next-line typescript/no-unsafe-type-assertion
const samples = (JSON.parse(readFileSync(new URL('../fixtures/loxone-samples.json', import.meta.url), 'utf8')) as { samples: Record<SampleKey, LoxoneSample> }).samples;

/**
 * Returns a deep copy of a captured sample so tests can modify it freely.
 *
 * @param {SampleKey} key The sample key.
 * @returns {LoxoneSample} The sample.
 */
export function loadSample(key: SampleKey): LoxoneSample {
  return structuredClone(samples[key]);
}

/**
 * Creates a value event for a state, enriched the same way `LoxoneClient` enriches parsed events.
 *
 * @param {State} state The state the event belongs to.
 * @param {number} value The event value.
 * @returns {LoxoneValueEvent} The event.
 */
export function createValueEvent(state: State, value: number): LoxoneValueEvent {
  const buffer = Buffer.alloc(24);
  buffer.writeDoubleLE(value, 16);
  const event = new LoxoneValueEvent(buffer, 0);
  event.uuid = state.uuid;
  event.state = state;
  event.isEnriched = true;
  return event;
}

/**
 * Creates a text event for a state, enriched the same way `LoxoneClient` enriches parsed events.
 *
 * @param {State} state The state the event belongs to.
 * @param {string} text The event text.
 * @returns {LoxoneTextEvent} The event.
 */
export function createTextEvent(state: State, text: string): LoxoneTextEvent {
  const encoded = Buffer.from(text, 'utf8');
  const buffer = Buffer.alloc(36 + encoded.length);
  buffer.writeUInt32LE(encoded.length, 32);
  encoded.copy(buffer, 36);
  const event = new LoxoneTextEvent(buffer, 0);
  event.uuid = state.uuid;
  event.state = state;
  event.isEnriched = true;
  return event;
}

/**
 * Creates an event of the matching kind for a state value.
 *
 * @param {State} state The state the event belongs to.
 * @param {number | string} value A number for value states or a string for text states.
 * @returns {LoxoneValueEvent | LoxoneTextEvent} The event.
 */
export function createEvent(state: State, value: number | string): LoxoneValueEvent | LoxoneTextEvent {
  return typeof value === 'number' ? createValueEvent(state, value) : createTextEvent(state, value);
}

/**
 * Builds a `Control` with its states and latest events from a captured sample, mirroring `LoxoneClient.parseStructureFile()`.
 *
 * @param {SampleKey} key The sample key.
 * @param {BuildControlOptions} options Optional overrides.
 * @returns {Control} The control.
 */
export function buildControl(key: SampleKey, options: BuildControlOptions = {}): Control {
  const sample = loadSample(key);
  const section = sample.structureSection;
  if (options.details) section.details = { ...section.details, ...options.details };

  const room = new Room(UUID.fromString(ROOM_UUID), 'Test Room');
  const parent = sample.parentStructureSection ? new Control(sample.uuidAction.split('/')[0], sample.parentStructureSection, room) : undefined;
  const control = new Control(sample.uuidAction, section, room, parent);

  const initialValues = new Map<string, number | string>();
  for (const event of sample.initialEvents) initialValues.set(event.state, event.value ?? event.text ?? '');
  for (const [name, value] of Object.entries(options.states ?? {})) initialValues.set(name, value);

  // oxlint-disable-next-line typescript/no-unsafe-type-assertion
  for (const [name, uuid] of Object.entries(section.states as Record<string, string>)) {
    if (options.omitStates?.includes(name)) continue;
    const state = new State(UUID.fromString(uuid), name, control);
    control.addState(state);
    const value = initialValues.get(name);
    if (value !== undefined && !options.withoutLatestEvent?.includes(name)) state.latestEvent = createEvent(state, value);
  }
  return control;
}

/**
 * Creates a standalone state that is not part of a control, e.g. a battery state referenced by UUID.
 *
 * @param {string} uuid The state UUID.
 * @param {string} name The state name.
 * @param {Control} parentControl The control that owns the state.
 * @param {number} value The initial value.
 * @returns {State} The state with its latest event set.
 */
export function createStandaloneState(uuid: string, name: string, parentControl: Control, value: number): State {
  const state = new State(UUID.fromString(uuid), name, parentControl);
  state.latestEvent = createValueEvent(state, value);
  return state;
}

/**
 * Builds a small electrical Meter control with the units observed on the Miniserver.
 *
 * @param {Record<string, number>} values Initial actual, total and optional totalNeg readings.
 * @param {string} actualFormat Loxone power display format.
 * @param {string} totalFormat Loxone energy display format.
 * @returns {Control} A typed Meter with value states.
 */
export function buildMeterControl(values: Record<string, number> = { actual: 0.625, total: 12.3 }, actualFormat = '%.3fkW', totalFormat = '%.1fkWh'): Control {
  const uuid = '0f000000-0000-0001-ffff000000000001';
  const control = new Control(uuid, { type: 'Meter', name: 'Meter sample', uuidAction: uuid, details: { actualFormat, totalFormat }, states: {} }, buildControl('Switch').room);
  for (const [name, value] of Object.entries(values)) {
    const stateUuid = `0f000000-0000-0001-ffff00000000000${name === 'actual' ? '2' : name === 'total' ? '3' : '4'}`;
    const state = createStandaloneState(stateUuid, name, control, value);
    control.addState(state);
  }
  return control;
}

/** A device that handles Loxone update events, as the platform dispatches them. */
export interface LoxoneEventTarget {
  handleUpdateEvent(event: LoxoneValueEvent | LoxoneTextEvent): Promise<void>;
}

/**
 * Delivers a Loxone state update to a device the same way the platform does: the client stores the
 * event as the state's latest event and the platform then calls `handleUpdateEvent`.
 *
 * @param {LoxoneEventTarget} device The device receiving the event.
 * @param {Control} control The control owning the state.
 * @param {string} stateName The state name.
 * @param {number | string} value A number for value states or a string for text states.
 * @returns {Promise<LoxoneValueEvent | LoxoneTextEvent>} The delivered event.
 */
export async function sendLoxoneEvent(device: LoxoneEventTarget, control: Control, stateName: string, value: number | string): Promise<LoxoneValueEvent | LoxoneTextEvent> {
  const state = control.statesByName.get(stateName);
  if (!state) throw new Error(`Control ${control.type} has no state '${stateName}'`);
  const event = createEvent(state, value);
  state.latestEvent = event;
  await device.handleUpdateEvent(event);
  return event;
}

/**
 * Replays the live events captured for a sample onto a device, in capture order.
 * Events from other controls of the same type are delivered through the sample control's state of the same name.
 *
 * @param {LoxoneEventTarget} device The device receiving the events.
 * @param {Control} control The control built from the same sample.
 * @param {SampleKey} key The sample key.
 * @param {(event: LiveSampleEvent) => Promise<void> | void} afterEach Optional callback after each delivered event, e.g. for assertions.
 * @returns {Promise<LiveSampleEvent[]>} The replayed events.
 */
export async function replayLiveEvents(
  device: LoxoneEventTarget,
  control: Control,
  key: SampleKey,
  afterEach?: (event: LiveSampleEvent) => Promise<void> | void,
): Promise<LiveSampleEvent[]> {
  const events = loadSample(key).liveEvents.filter((event) => control.statesByName.has(event.state));
  for (const event of events) {
    await sendLoxoneEvent(device, control, event.state, event.value ?? event.text ?? '');
    await afterEach?.(event);
  }
  return events;
}
