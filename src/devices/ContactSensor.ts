import type { LoxoneValueEvent } from 'loxone-ts-api/events';
import type { Control } from 'loxone-ts-api/structure';
import { contactSensor, type MatterbridgeEndpoint } from 'matterbridge';
import { BooleanState } from 'matterbridge/matter/clusters';

import { booleanValueConverter } from '../utils/Converters.js';
import type { DeviceHost } from './DeviceHost.js';
import { type ActiveOnlyStateNamesType, SingleDataPointSensor } from './SingleDataPointSensor.js';

class ContactSensor extends SingleDataPointSensor<ActiveOnlyStateNamesType> {
  public Endpoint: MatterbridgeEndpoint;

  constructor(control: Control, host: DeviceHost) {
    super(control, host, ContactSensor.name, 'contact sensor', 'active', contactSensor, BooleanState.id, 'stateValue');

    const latestValueEvent = this.getLatestValueEvent('active');
    const initialValue = this.valueConverter(latestValueEvent);

    this.Endpoint = this.createDefaultEndpoint().createDefaultBooleanStateClusterServer(initialValue);
  }

  override valueConverter(event: LoxoneValueEvent | undefined): boolean {
    return booleanValueConverter(event);
  }

  static override typeNames(): string[] {
    return ['contactsensor', 'contact'];
  }
}

export { ContactSensor };
