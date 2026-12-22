import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type { Device } from '@smart-home/shared';
import { api } from '../../shared/api/client';
import { useDeviceCommand, useHome, useToast } from '../../shared/api/home';
import { isConnected } from './model';

/**
 * One-tap switching of a light, shared by Home and Rooms.
 * `can` is true only when a tap may send a command: the light is reachable, its power is a confirmed boolean (never a blind toggle),
 * and for LifeSmart channels the owner enabled the capability and the user holds lighting.control. The shown state never changes before the server confirms.
 */
export function useLightSwitch(device: Device) {
  const { snapshot } = useHome();
  const send = useDeviceCommand(device);
  const toast = useToast();
  const qc = useQueryClient();
  const [busy, setBusy] = useState(false);
  const on = device.state.on;
  const known = typeof on === 'boolean' && isConnected(device) && !device.stale;
  const ls = device.integrationId === 'lifesmart';
  const allowed = device.deviceType === 'light' && known && (ls
    ? snapshot?.appMode === 'live' && snapshot.access.permissions.includes('lighting.control') && (snapshot.liveCommands ?? []).includes('lifesmart.light') && device.stateAccuracy === 'confirmed'
    : !!device.isDemo);
  const toggle = async () => {
    if (!allowed || busy) return; // no repeat taps while a command runs
    setBusy(true);
    try {
      if (ls) await api.liveCommand(device.id, { type: 'light_power', on: !on });
      else await send({ type: 'power', on: !on });
    } catch { toast('err.lightNotConfirmed'); }
    finally { setBusy(false); void qc.invalidateQueries({ queryKey: ['snapshot'] }); }
  };
  return { can: allowed, busy, on: known ? Boolean(on) : null, toggle };
}
