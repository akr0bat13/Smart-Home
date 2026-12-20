import { createHash, createHmac, randomUUID } from 'node:crypto';
import type { Command, Device } from '@smart-home/shared';
import {
  AdapterError, type AdapterHealth, type CommandResult, type IntegrationAdapter,
} from '../adapters/types.js';

/** Known Tuya data centers; used only to find the right one when TUYA_BASE_URL is not set. */
export const TUYA_HOSTS = ['https://openapi-sg.iotbing.com', 'https://openapi.tuyaeu.com', 'https://openapi.tuyaus.com', 'https://openapi.tuyacn.com', 'https://openapi.tuyain.com'];

export interface TuyaConfig { accessId: string; accessSecret: string; baseUrl: string; uid: string }
interface TuyaReply<T> { success: boolean; result: T; code?: number; msg?: string }
interface TuyaDevice { id: string; name: string; category: string; product_name?: string; online: boolean; status?: { code: string; value: unknown }[]; update_time?: number }

const EMPTY_SHA256 = createHash('sha256').update('').digest('hex');

/** Tuya IoT Platform OpenAPI (documented HMAC-SHA256 signing). Credentials stay on the server; never put them in errors. */
export class TuyaClient {
  private token: { value: string; expiresAt: number } | null = null;
  constructor(private cfg: TuyaConfig, private doFetch: typeof fetch = fetch, private now = () => Date.now()) {}

  private sign(path: string, t: string, nonce: string, token = '', method = 'GET', body = '') {
    const stringToSign = `${method}\n${body ? createHash('sha256').update(body).digest('hex') : EMPTY_SHA256}\n\n${path}`;
    return createHmac('sha256', this.cfg.accessSecret).update(this.cfg.accessId + token + t + nonce + stringToSign).digest('hex').toUpperCase();
  }

  async call<T>(path: string, withToken = true, post?: unknown): Promise<T> {
    const t = String(this.now()), nonce = randomUUID();
    const token = withToken ? await this.accessToken() : '';
    let res: Response;
    const payload = post === undefined ? '' : JSON.stringify(post);
    try {
      res = await this.doFetch(new URL(path, this.cfg.baseUrl), {
        method: post === undefined ? 'GET' : 'POST', ...(payload ? { body: payload } : {}),
        headers: { client_id: this.cfg.accessId, sign: this.sign(path, t, nonce, token, post === undefined ? 'GET' : 'POST', payload), t, nonce, sign_method: 'HMAC-SHA256', ...(payload ? { 'content-type': 'application/json' } : {}), ...(token ? { access_token: token } : {}) },
        signal: AbortSignal.timeout(10_000),
      });
    } catch {
      throw new AdapterError('not_connected', 'Tuya cloud is unreachable');
    }
    if (res.status === 429) throw new AdapterError('rate_limited', 'Tuya is rate limiting');
    if (!res.ok) throw new AdapterError('upstream_error', `Tuya answered ${res.status}`);
    const body = (await res.json()) as TuyaReply<T>;
    if (!body.success) {
      // 1004 = sign invalid, 1010/1011 = token problems, 1106 = no permission on this project
      const auth = body.code === 1004 || body.code === 1010 || body.code === 1011 || body.code === 1106;
      throw new AdapterError(auth ? 'auth_failed' : 'upstream_error', `Tuya error ${body.code ?? ''}`.trim());
    }
    return body.result;
  }

  private async accessToken() {
    if (this.token && this.token.expiresAt > this.now() + 60_000) return this.token.value;
    const r = await this.call<{ access_token: string; expire_time: number }>('/v1.0/token?grant_type=1', false);
    this.token = { value: r.access_token, expiresAt: this.now() + r.expire_time * 1000 };
    return this.token.value;
  }

  /** Read-only spec/status probes for one device. local_key and other secrets are never returned. */
  async probe(deviceId: string) {
    const id = encodeURIComponent(deviceId);
    const step = async <T>(name: string, path: string, pick: (r: T) => unknown) => {
      try { return [name, { ok: true, data: pick(await this.call<T>(path)) }] as const; }
      catch (e) { return [name, { ok: false, error: e instanceof Error ? e.message : 'failed' }] as const; }
    };
    const rows = await Promise.all([
      step<Record<string, unknown>>('info', `/v1.0/devices/${id}`, (r) => ({ category: r.category, product_name: r.product_name, online: r.online, time_zone: r.time_zone, status: r.status })),
      step<unknown>('specifications', `/v1.0/devices/${id}/specifications`, (r) => r),
      step<unknown>('status', `/v1.0/devices/${id}/status`, (r) => r),
      step<unknown>('functions', `/v1.0/devices/${id}/functions`, (r) => r),
      step<unknown>('thing_model', `/v2.0/cloud/thing/${id}/model`, (r) => r),
      // Device report logs: is there history to recover missed watering cycles from? (query keys sorted, as Tuya signing requires)
      step<unknown>('logs_v1', `/v1.0/devices/${id}/logs?end_time=${Date.now()}&query_type=1&size=20&start_time=${Date.now() - 7 * 864e5}&type=7`, (r) => r),
      step<unknown>('logs_v2', `/v2.0/cloud/thing/${id}/report-logs?codes=switch_1,water_total&end_time=${Date.now()}&size=20&start_time=${Date.now() - 7 * 864e5}`, (r) => r),
      step<unknown>('properties', `/v2.0/cloud/thing/${id}/shadow/properties`, (r) => r),
    ]);
    return Object.fromEntries(rows);
  }

  deviceStatus = (id: string) => this.call<{ code: string; value: unknown }[]>(`/v1.0/devices/${encodeURIComponent(id)}/status`);

  /** Writes data points. Callers must have checked permission, capability and limits first. */
  sendCommands = (id: string, commands: { code: string; value: unknown }[]) =>
    this.call<boolean>(`/v1.0/devices/${encodeURIComponent(id)}/commands`, true, { commands });

  /** Summary of Tuya's device report logs: counts, time span, codes and a few sample points. No ids, keys or raw payloads. */
  async historyProbe(deviceId: string, days = 7) {
    const id = encodeURIComponent(deviceId), end = Date.now(), start = end - days * 864e5;
    const paths = {
      v1: `/v1.0/devices/${id}/logs?end_time=${end}&query_type=1&size=100&start_time=${start}&type=7`,
      v2: `/v2.0/cloud/thing/${id}/report-logs?codes=switch_1,water_total,countdown_left&end_time=${end}&size=100&start_time=${start}`,
    };
    const out: Record<string, unknown> = {};
    for (const [k, path] of Object.entries(paths)) {
      try {
        const r = await this.call<Record<string, unknown>>(path);
        const rows = (['logs', 'list', 'report_logs', 'data'].map((f) => r?.[f]).find(Array.isArray) ?? []) as Record<string, unknown>[];
        const pts = rows.map((x) => ({ code: String(x.code ?? x.dp_code ?? ''), value: x.value as unknown, t: Number(x.event_time ?? x.time ?? 0) })).filter((x) => x.t > 0);
        out[k] = {
          ok: true, resultKeys: Object.keys(r ?? {}), count: pts.length, hasMore: !!(r as { has_next?: boolean })?.has_next,
          from: pts.length ? new Date(Math.min(...pts.map((p) => p.t))).toISOString() : null, to: pts.length ? new Date(Math.max(...pts.map((p) => p.t))).toISOString() : null,
          codes: [...new Set(pts.map((p) => p.code))], sample: pts.slice(0, 6).map((p) => ({ ...p, t: new Date(p.t).toISOString() })),
        };
      } catch (e) { out[k] = { ok: false, error: e instanceof Error ? e.message : 'failed' }; }
    }
    return out;
  }

  ping = async () => { await this.accessToken(); };
  async devices(): Promise<TuyaDevice[]> { return this.call<TuyaDevice[]>(`/v1.0/users/${encodeURIComponent(this.cfg.uid)}/devices`, true); }
}

/** Category sfkzq is Tuya's smart water valve controller; anything else is not shown until the owner picks it. */
export function mapTuyaDevice(d: TuyaDevice, now: Date): Device | null {
  if (d.category !== 'sfkzq') return null;
  const state: Record<string, unknown> = Object.fromEntries((d.status ?? []).map((s) => [s.code, s.value]));
  return {
    id: `tuya:${d.id}`, name: d.name, manufacturer: 'Tuya', model: d.product_name ?? d.category, deviceType: 'irrigation', roomId: '',
    integrationId: 'tuya', plannedIntegrationId: 'tuya', capabilities: [], isDemo: false,
    availability: d.online ? 'online' : 'offline', lastSeen: d.update_time ? new Date(d.update_time * 1000).toISOString() : now.toISOString(),
    connectionType: 'cloud', stateAccuracy: d.online ? 'confirmed' : 'unknown', state: d.online ? state : {},
  } as Device;
}

/** Read-only phase: the existing irrigation controller is never re-paired or commanded. */
export class TuyaAdapter implements IntegrationAdapter {
  readonly id = 'tuya' as const;
  readonly name = 'Tuya';
  readonly connectionType = 'cloud' as const;
  readonly rateLimit = { requests: 30, perSeconds: 60 };
  constructor(private client: TuyaClient, private clock = () => new Date()) {}

  authenticate = () => this.client.ping();
  refreshToken = () => this.client.ping();
  async discoverDevices() {
    return (await this.client.devices()).map((d) => mapTuyaDevice(d, this.clock())).filter((d): d is Device => d !== null);
  }
  async getDeviceState(id: string) {
    const d = (await this.discoverDevices()).find((x) => x.id === id);
    if (!d) throw new AdapterError('invalid_state', 'Unknown device');
    return d.state;
  }
  refreshState = (id: string) => this.getDeviceState(id);
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  async executeCommand(_device: Device, _command: Command): Promise<CommandResult> {
    throw new AdapterError('unsupported', 'Tuya control is disabled: read-only phase');
  }
  async healthCheck(): Promise<AdapterHealth> {
    try { await this.client.ping(); return { ok: true, status: 'connected' }; }
    catch (e) { return { ok: false, status: e instanceof AdapterError && e.code === 'not_connected' ? 'not_connected' : 'error' }; }
  }
}
