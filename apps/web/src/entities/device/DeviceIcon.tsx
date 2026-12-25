import { AppWindow, BellRing, Camera, DoorClosed, DoorOpen, Droplets, Lightbulb, Magnet, PanelTopOpen, Refrigerator, Snowflake, WashingMachine } from 'lucide-react';
import type { Device, DeviceType } from '@smart-home/shared';
import { kindOf } from './sensorKind';

const icons = {
  light: Lightbulb, ac: Snowflake, camera: Camera, door_sensor: DoorOpen,
  siren: BellRing, irrigation: Droplets, fridge: Refrigerator, washer: WashingMachine,
} as const;

/** One icon for an opening sensor everywhere (Home, Rooms, Security, favourites): by the owner's kind and the state. No link = the closed (neutral) icon. */
export const sensorIcon = (d: Device) => {
  const open = d.availability === 'online' && !d.stale && d.state.open === true, kind = kindOf(d);
  return kind === 'window' ? (open ? PanelTopOpen : AppWindow) : kind === 'unassigned' ? Magnet : open ? DoorOpen : DoorClosed;
};

export const DeviceIcon = ({ type, size = 20, device }: { type: DeviceType; size?: number; device?: Device }) => {
  const Icon = device && type === 'door_sensor' ? sensorIcon(device) : icons[type];
  return <Icon size={size} strokeWidth={1.75} aria-hidden />;
};
