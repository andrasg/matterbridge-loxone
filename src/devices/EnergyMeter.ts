import LoxoneValueEvent from 'loxone-ts-api/dist/LoxoneEvents/LoxoneValueEvent.js';
import type Control from 'loxone-ts-api/dist/Structure/Control.js';
import type State from 'loxone-ts-api/dist/Structure/State.js';
import { electricalSensor, type MatterbridgeEndpoint } from 'matterbridge';
import { Descriptor, ElectricalEnergyMeasurement, ElectricalPowerMeasurement } from 'matterbridge/matter/clusters';

type MeterStateName = 'actual' | 'total' | 'totalNeg';

/**
 * Converts Loxone meter values to Matter's integer milli-units.
 *
 * @param {number} value The reading in the meter's configured unit.
 * @param {number} multiplier The number of milli-units per configured unit.
 * @returns {number | undefined} The integer milli-unit value, or undefined for invalid readings.
 */
function toMilliUnits(value: number, multiplier: number): number | undefined {
  const scaled = Math.round(value * multiplier);
  return Number.isFinite(value) && Number.isSafeInteger(scaled) ? scaled : undefined;
}

/**
 * Reads a Loxone meter's display unit without confusing non-electrical meters with electrical ones.
 *
 * @param {unknown} format The actualFormat or totalFormat field.
 * @param {string} units The accepted unit suffixes.
 * @returns {string | undefined} The matching suffix, if the format is supported.
 */
function meterUnit(format: unknown, units: readonly string[]): string | undefined {
  if (typeof format !== 'string') return undefined;
  const match = /^%[-+# 0-9.]*[fFgGeE]\s*([a-zA-Z]+)\s*$/.exec(format);
  return match && units.includes(match[1]) ? match[1] : undefined;
}

/**
 * Adds read-only Matter electrical measurement to an existing Loxone device endpoint.
 *
 * The endpoint gains the ElectricalSensor device type and the power topology, power measurement and
 * energy measurement clusters, next to its own device type. It must not be registered yet.
 *
 * @param {MatterbridgeEndpoint} endpoint The device endpoint to add the measurement to.
 * @param {Control} control The electrical Loxone Meter control.
 */
export class EnergyMeter {
  readonly endpoint: MatterbridgeEndpoint;
  readonly states: ReadonlyMap<MeterStateName, State>;
  private readonly powerMultiplier: number;
  private readonly energyMultiplier: number;

  constructor(endpoint: MatterbridgeEndpoint, control: Control) {
    if (control.type !== 'Meter') throw new Error(`Control '${control.uuidAction}' is not a Loxone Meter`);
    const powerUnit = meterUnit(control.structureSection.details?.actualFormat, ['W', 'kW']);
    const energyUnit = meterUnit(control.structureSection.details?.totalFormat, ['Wh', 'kWh']);
    if (!powerUnit || !energyUnit) throw new Error(`Meter '${control.uuidAction}' must report electrical power in W/kW and energy in Wh/kWh`);

    const states = new Map<MeterStateName, State>();
    for (const name of ['actual', 'total'] as const) {
      const state = control.statesByName.get(name);
      if (!state || !(state.latestEvent instanceof LoxoneValueEvent)) throw new Error(`Meter '${control.uuidAction}' has no initial numeric '${name}' state`);
      states.set(name, state);
    }
    const exported = control.statesByName.get('totalNeg');
    if (exported) {
      if (!(exported.latestEvent instanceof LoxoneValueEvent)) throw new Error(`Meter '${control.uuidAction}' has no initial numeric 'totalNeg' state`);
      states.set('totalNeg', exported);
    }

    this.powerMultiplier = powerUnit === 'kW' ? 1_000_000 : 1_000;
    this.energyMultiplier = energyUnit === 'kWh' ? 1_000_000 : 1_000;
    this.states = states;

    const power = this.readInitial('actual');
    const imported = this.readInitial('total');
    const exportedEnergy = exported ? this.readInitial('totalNeg') : null;
    if (imported < 0 || (exportedEnergy !== null && exportedEnergy < 0)) throw new Error(`Meter '${control.uuidAction}' has a negative cumulative energy reading`);

    this.endpoint = endpoint;

    // Same approach Matterbridge uses to add bridgedNode late: extend the device type map and the descriptor's list.
    if (!endpoint.deviceTypes.has(electricalSensor.code)) {
      endpoint.deviceTypes.set(electricalSensor.code, electricalSensor);
      const deviceTypeList = endpoint.getClusterServerOptions(Descriptor.id)?.deviceTypeList;
      if (Array.isArray(deviceTypeList)) deviceTypeList.push({ deviceType: electricalSensor.code, revision: electricalSensor.revision });
    }

    endpoint.createDefaultPowerTopologyClusterServer().createDefaultElectricalPowerMeasurementClusterServer(null, null, power);
    if (exported) {
      endpoint.createDefaultElectricalEnergyMeasurementClusterServer(imported, exportedEnergy);
    } else {
      endpoint.createImportedElectricalEnergyMeasurementClusterServer(imported);
    }
  }

  private readInitial(name: MeterStateName): number {
    const event = this.states.get(name)?.latestEvent;
    if (!(event instanceof LoxoneValueEvent)) throw new Error(`Meter initial '${name}' state is missing`);
    const value = toMilliUnits(event.value, name === 'actual' ? this.powerMultiplier : this.energyMultiplier);
    if (value === undefined) throw new Error(`Meter initial '${name}' reading is not finite or exceeds Matter's safe integer range`);
    return value;
  }

  /**
   * Checks whether a Loxone state UUID belongs to this meter.
   * @param {string} uuid The event UUID.
   * @returns {boolean} Whether the meter watches that UUID.
   */
  watches(uuid: string): boolean {
    for (const state of this.states.values()) if (state.uuid.stringValue === uuid) return true;
    return false;
  }

  /**
   * Updates the corresponding Matter measurement from a Loxone meter event.
   *
   * @param {LoxoneValueEvent} event The meter value event.
   * @returns {Promise<void>} Resolves after applying or rejecting the reading.
   */
  async handleEvent(event: LoxoneValueEvent): Promise<void> {
    for (const [name, state] of this.states) {
      if (event.uuid.stringValue !== state.uuid.stringValue) continue;
      const value = toMilliUnits(event.value, name === 'actual' ? this.powerMultiplier : this.energyMultiplier);
      if (value === undefined || (name !== 'actual' && event.value < 0)) {
        this.endpoint.log.warn(`Ignoring invalid '${name}' reading from meter '${state.parentControl.uuidAction}'`);
        return;
      }
      if (name === 'actual') {
        await this.endpoint.updateAttribute(ElectricalPowerMeasurement, 'activePower', value, this.endpoint.log);
      } else {
        await this.endpoint.updateAttribute(
          ElectricalEnergyMeasurement,
          name === 'total' ? 'cumulativeEnergyImported' : 'cumulativeEnergyExported',
          { energy: value },
          this.endpoint.log,
        );
      }
      return;
    }
  }

  /**
   * Restores the meter's most recently received values after the Matter endpoint is configured.
   *
   * @returns {Promise<void>} Resolves after restoring every meter state.
   */
  async restoreState(): Promise<void> {
    for (const state of this.states.values()) {
      if (!(state.latestEvent instanceof LoxoneValueEvent)) throw new Error(`Meter state '${state.name}' cannot be restored`);
      await this.handleEvent(state.latestEvent);
    }
  }
}
