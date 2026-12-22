import { BedDouble, Car, DoorOpen, Leaf, List, Package, Sofa, Trees, Utensils, WashingMachine, type LucideIcon } from 'lucide-react';

/** Picks an icon from the room's id or name (ru/en). A user-chosen icon will take priority once rooms are editable. */
const RULES: [RegExp, LucideIcon][] = [
  [/гостин|living|lounge|зал\b/i, Sofa], [/спальн|bedroom|bed\b/i, BedDouble], [/кухн|kitchen/i, Utensils],
  [/прачеч|стирк|laundry|washing/i, WashingMachine], [/гараж|garage/i, Car], [/террас|веранд|балкон|terrace|patio|balcony|porch/i, Trees],
  [/сад|garden|yard|двор/i, Leaf],
];
export const roomIcon = (...names: string[]): LucideIcon => RULES.find(([re]) => names.some((n) => re.test(n)))?.[1] ?? DoorOpen;
export const AllDevicesIcon = List;
export const NoRoomIcon = Package;
