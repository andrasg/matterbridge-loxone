import { type LoxoneTextEvent, LoxoneValueEvent } from 'loxone-ts-api/events';
import type { Control } from 'loxone-ts-api/structure';
import { bridgedNode, type MatterbridgeEndpoint, powerSource, smokeCoAlarm } from 'matterbridge';
import { SmokeCoAlarm } from 'matterbridge/matter/clusters';

import { getDetail } from '../utils/ControlDetails.js';
import type { DeviceHost } from './DeviceHost.js';
import { LoxoneDevice } from './LoxoneDevice.js';

const STATE_NAMES = ['level', 'alarmCause'] as const;
type StateNameType = (typeof STATE_NAMES)[number];

class SmokeAlarm extends LoxoneDevice<StateNameType> {
  public Endpoint: MatterbridgeEndpoint;
  private cause = 0;
  private level = 0;

  constructor(control: Control, host: DeviceHost) {
    super(control, host, [smokeCoAlarm, bridgedNode, powerSource], STATE_NAMES, 'smoke alarm', `${SmokeAlarm.name}_${control.structureSection.uuidAction.replace(/-/g, '_')}`);

    const availableAlarms = getDetail(control, 'availableAlarms');
    // oxlint-disable-next-line no-bitwise
    const supportsSmoke = typeof availableAlarms === 'number' && (availableAlarms & 0x01) !== 0;
    if (!supportsSmoke) throw new Error(`Control ${control.name} does not support smoke alarms.`);

    const latestCause = this.getLatestValueEvent('alarmCause');
    const latestLevel = this.getLatestValueEvent('level');

    this.cause = latestCause ? latestCause.value : 0;
    this.level = latestLevel ? latestLevel.value : 0;

    const alarmState = this.calculateAlarmState();

    this.Endpoint = this.createDefaultEndpoint().createSmokeOnlySmokeCOAlarmClusterServer(alarmState);
  }

  private calculateAlarmState(): SmokeCoAlarm.AlarmState {
    // oxlint-disable-next-line no-bitwise
    const isAlarm = (this.cause & 0x01) === 1 && (this.level === 1 || this.level === 2);
    const alarmState = isAlarm ? SmokeCoAlarm.AlarmState.Critical : SmokeCoAlarm.AlarmState.Normal;
    return alarmState;
  }

  override async handleLoxoneDeviceEvent(event: LoxoneValueEvent | LoxoneTextEvent): Promise<void> {
    if (!(event instanceof LoxoneValueEvent)) return;

    switch (this.stateNameOf(event)) {
      case 'level':
        this.level = event.value;
        break;
      case 'alarmCause':
        this.cause = event.value;
        break;
      default:
        this.Endpoint.log.warn(`Received unexpected event for state ${event.state?.name} on device ${this.longname}`);
        return;
    }

    await this.updateAttributesFromInternalState();
  }

  override async populateInitialState(): Promise<void> {
    const latestCause = this.getLatestValueEvent('alarmCause');
    const latestLevel = this.getLatestValueEvent('level');

    this.cause = latestCause.value;
    this.level = latestLevel.value;

    await this.updateAttributesFromInternalState();
  }

  private async updateAttributesFromInternalState(): Promise<void> {
    const alarmState = this.calculateAlarmState();
    await this.Endpoint.updateAttribute(SmokeCoAlarm.id, 'smokeState', alarmState, this.Endpoint.log);
  }

  static override typeNames(): string[] {
    return ['smoke', 'smokesensor'];
  }
}

export { SmokeAlarm };
