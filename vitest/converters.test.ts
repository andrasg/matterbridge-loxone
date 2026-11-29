import type LoxoneValueEvent from 'loxone-ts-api/dist/LoxoneEvents/LoxoneValueEvent.js';
import { PowerSource, SmokeCoAlarm, Thermostat } from 'matterbridge/matter/clusters';

import { BatteryLevelInfo } from '../src/data/BatteryLevelInfo.js';
import { LoxoneLevelInfo } from '../src/data/LoxoneLevelInfo.js';
import { MatterLevelInfo } from '../src/data/MatterLevelInfo.js';
import { alarmStateValueConverter, booleanValueConverter, numberValueConverter, onOffValueConverter, systemModeValueConverter } from '../src/utils/Converters.js';
import { buildControl, createTextEvent, createValueEvent } from './helpers/loxoneFixtures.js';

const control = buildControl('InfoOnlyAnalog');
const valueState = control.statesByName.get('value');
if (!valueState) throw new Error('InfoOnlyAnalog sample has no value state');
// A state that has not received an event from Loxone yet.
const missingEvent = undefined;
const valueEvent = (value: number): LoxoneValueEvent => createValueEvent(valueState, value);

describe('LoxoneLevelInfo', () => {
  test.each([
    [0, 1, false],
    [0.2, 1, true],
    [1, 3, true],
    [40, 102, true],
    [50, 127, true],
    [99, 251, true],
    [100, 254, true],
    [120, 254, true],
  ])('Loxone %d%% -> Matter level %d, on=%s', (loxone, matter, onOff) => {
    const fromEvent = LoxoneLevelInfo.fromLoxoneEvent(valueEvent(loxone));
    expect(fromEvent).toMatchObject({ loxoneLevel: loxone, matterLevel: matter, onOff });
    expect(new LoxoneLevelInfo(loxone)).toMatchObject({ loxoneLevel: loxone, matterLevel: matter, onOff });
  });

  test('defaults to off at the minimum level without an event', () => {
    expect(LoxoneLevelInfo.fromLoxoneEvent(missingEvent)).toMatchObject({ loxoneLevel: 0, matterLevel: 1, onOff: false });
  });
});

describe('MatterLevelInfo', () => {
  test.each([
    [0, 0],
    [1, 0],
    [2, 1],
    [3, 1],
    [127, 50],
    [128, 50],
    [253, 100],
    [254, 100],
    [300, 100],
  ])('Matter level %d -> Loxone %d%%', (matter, loxone) => {
    expect(MatterLevelInfo.fromMatterNumber(matter)).toMatchObject({ matterLevel: matter, loxoneLevel: loxone });
  });

  test('round-trips every Loxone percentage through Matter unchanged', () => {
    for (let percent = 1; percent <= 100; percent++) {
      const matterLevel = new LoxoneLevelInfo(percent).matterLevel;
      expect(MatterLevelInfo.fromMatterNumber(matterLevel).loxoneLevel).toBe(percent);
    }
  });
});

describe('BatteryLevelInfo', () => {
  test.each([
    [100, 100, 200, PowerSource.BatChargeLevel.Ok, false],
    [55, 55, 110, PowerSource.BatChargeLevel.Ok, false],
    [33.3, 33.5, 67, PowerSource.BatChargeLevel.Ok, false],
    [21, 21, 42, PowerSource.BatChargeLevel.Ok, false],
    [20, 20, 40, PowerSource.BatChargeLevel.Warning, false],
    [11, 11, 22, PowerSource.BatChargeLevel.Warning, false],
    [10, 10, 20, PowerSource.BatChargeLevel.Critical, false],
    [0, 0, 0, PowerSource.BatChargeLevel.Critical, false],
    [150, 100, 200, PowerSource.BatChargeLevel.Ok, true],
    [-5, 0, 0, PowerSource.BatChargeLevel.Critical, true],
    [Number.NaN, 0, 0, PowerSource.BatChargeLevel.Critical, true],
    [Number.POSITIVE_INFINITY, 0, 0, PowerSource.BatChargeLevel.Critical, true],
  ])('battery %d%% -> %d%% (%d half-percent), charge level %d, adjusted=%s', (value, percent, remaining, status, adjusted) => {
    expect(BatteryLevelInfo.fromEvent(valueEvent(value))).toMatchObject({
      batteryPercent: percent,
      batteryRemaining: remaining,
      batteryStatus: status,
      batteryPercentageAdjusted: adjusted,
    });
  });

  test('rejects missing and text events', () => {
    expect(() => BatteryLevelInfo.fromEvent(missingEvent)).toThrow('Invalid event type');
    expect(() => BatteryLevelInfo.fromEvent(createTextEvent(valueState, '50'))).toThrow('Invalid event type: LoxoneTextEvent');
  });
});

describe('Converters', () => {
  test('onOff and boolean converters treat only 1 as true', () => {
    for (const converter of [onOffValueConverter, booleanValueConverter]) {
      expect(converter(valueEvent(1))).toBe(true);
      expect(converter(valueEvent(0))).toBe(false);
      expect(converter(valueEvent(0.5))).toBe(false);
      expect(converter(valueEvent(2))).toBe(false);
      expect(converter(missingEvent)).toBe(false);
    }
  });

  test('numberValueConverter scales to hundredths', () => {
    expect(numberValueConverter(valueEvent(28))).toBe(2800);
    expect(numberValueConverter(valueEvent(21.7))).toBe(2170);
    expect(numberValueConverter(valueEvent(-3.5))).toBe(-350);
    expect(numberValueConverter(missingEvent)).toBe(0);
  });

  test('alarmStateValueConverter is critical only for 1', () => {
    expect(alarmStateValueConverter(valueEvent(1))).toBe(SmokeCoAlarm.AlarmState.Critical);
    expect(alarmStateValueConverter(valueEvent(0))).toBe(SmokeCoAlarm.AlarmState.Normal);
    expect(alarmStateValueConverter(missingEvent)).toBe(SmokeCoAlarm.AlarmState.Normal);
  });

  test.each([
    [0, Thermostat.SystemMode.Off],
    [1, Thermostat.SystemMode.Auto],
    [2, Thermostat.SystemMode.Heat],
    [3, Thermostat.SystemMode.Cool],
    [4, Thermostat.SystemMode.Dry],
    [5, Thermostat.SystemMode.FanOnly],
    [6, Thermostat.SystemMode.Off],
  ])('Loxone AC mode %d -> Matter system mode %d', (mode, expected) => {
    expect(systemModeValueConverter(valueEvent(mode))).toBe(expected);
  });
});
