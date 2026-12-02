import type { LoxoneValueEvent } from 'loxone-ts-api/events';
import type { Control } from 'loxone-ts-api/structure';
import { type MatterbridgeEndpoint, occupancySensor } from 'matterbridge';
import { OccupancySensing } from 'matterbridge/matter/clusters';

import type { DeviceHost } from './DeviceHost.js';
import { type ActiveOnlyStateNamesType, SingleDataPointSensor } from './SingleDataPointSensor.js';

class MotionSensor extends SingleDataPointSensor<ActiveOnlyStateNamesType> {
  public Endpoint: MatterbridgeEndpoint;

  constructor(control: Control, host: DeviceHost) {
    super(control, host, MotionSensor.name, 'motion sensor', 'active', occupancySensor, OccupancySensing.id, 'occupancy');

    const latestValueEvent = this.getLatestValueEvent('active');
    const initialValue = this.valueConverter(latestValueEvent).occupied;

    this.Endpoint = this.createDefaultEndpoint().createDefaultOccupancySensingClusterServer(initialValue);
  }

  override valueConverter(event: LoxoneValueEvent | undefined): { occupied: boolean } {
    return event ? { occupied: event.value === 1 } : { occupied: false };
  }

  static override typeNames(): string[] {
    return ['motion', 'presence', 'occupancy'];
  }
}

export { MotionSensor };
