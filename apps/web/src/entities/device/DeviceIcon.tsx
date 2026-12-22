import { BellRing, Camera, DoorOpen, Droplets, Lightbulb, Refrigerator, Snowflake, WashingMachine } from 'lucide-react';
import type { DeviceType } from '@smart-home/shared';

const icons = {
  light: Lightbulb, ac: Snowflake, camera: Camera, door_sensor: DoorOpen,
  siren: BellRing, irrigation: Droplets, fridge: Refrigerator, washer: WashingMachine,
} as const;

export const DeviceIcon = ({ type, size = 20 }: { type: DeviceType; size?: number }) => {
  const Icon = icons[type];
  return <Icon size={size} strokeWidth={1.75} aria-hidden />;
};
