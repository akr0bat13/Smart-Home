import type { Device } from '@smart-home/shared';

export type SensorKind = 'door' | 'window' | 'unassigned';
/** What the owner said the sensor is on. Never guessed from the model: one sensor model fits doors and windows alike. */
export const kindOf = (d: Device): SensorKind => { const k = (d.state as { userKind?: unknown }).userKind; return k === 'door' || k === 'window' ? k : 'unassigned'; };
export const originalNameOf = (d: Device) => { const n = (d.state as { originalName?: unknown }).originalName; return typeof n === 'string' ? n : d.name; };
/** i18n key of "open"/"closed" in the right grammatical gender for the kind. */
export const openKey = (kind: SensorKind, open: boolean) => `sec.${kind}.${open ? 'open' : 'closed'}`;
