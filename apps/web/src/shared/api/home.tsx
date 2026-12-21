import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Command, Device, Snapshot } from '@smart-home/shared';
import { api, authEvents } from './client';
import { useSession } from './session';
import { useT } from '../i18n';

const CACHE_KEY = 'sh.snapshot';
export const clearPrivateCache = () => localStorage.removeItem(CACHE_KEY);
type Cached = { snapshot: Snapshot; savedAt: number; userId: string };

/** The offline copy belongs to one user: anyone else (or nobody) gets nothing. */
function readCache(userId: string | undefined): Cached | undefined {
  try { const c = JSON.parse(localStorage.getItem(CACHE_KEY) ?? '') as Cached; return userId && c.userId === userId && c.snapshot?.access ? c : undefined; } catch { return undefined; }
}

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });
// An expired or revoked session drops every private copy at once; the app then shows the login screen.
authEvents.onExpired = () => { clearPrivateCache(); queryClient.clear(); queryClient.setQueryData(['session'], { authenticated: false, user: null }); };

function Toast({ text }: { text: string }) {
  const { t } = useT();
  return <div className="toast" role="status">{t(text)}</div>;
}

const ToastCtx = createContext<(msg: string) => void>(() => {});
export const useToast = () => useContext(ToastCtx);

export function HomeProvider({ children }: { children: ReactNode }) {
  const [toast, setToast] = useState<string | null>(null);
  const show = useCallback((m: string) => { setToast(m); setTimeout(() => setToast(null), 3500); }, []);
  return (
    <QueryClientProvider client={queryClient}>
      <ToastCtx.Provider value={show}>
        {children}
        {toast && <Toast text={toast} />}
      </ToastCtx.Provider>
    </QueryClientProvider>
  );
}

/**
 * The ONE event stream of the open app (mount it once, at the root). Browsers allow only ~6 connections per host,
 * so a stream per component would block page loads. EventSource reconnects by itself; every (re)connect starts with a 'sync' of all devices.
 */
export function useLiveStream() {
  const qc = useQueryClient();
  const live = useQuery<Snapshot>({ queryKey: ['snapshot'], enabled: false }).data?.appMode === 'live';
  useEffect(() => {
    if (!live) { qc.setQueryData(['sse'], false); return; }
    const es = new EventSource('/api/stream');
    const apply = (e: MessageEvent<string>) => {
      const { devices, meta, events } = JSON.parse(e.data) as { devices: Device[]; meta: { fullSyncAt: string | null; error: string | null }; events: (Snapshot['events'][number] & { level: 'info' | 'warning'; read: boolean })[] };
      qc.setQueryData<Snapshot>(['snapshot'], (s) => {
        if (!s) return s;
        const byId = new Map(devices.map((d) => [d.id, d]));
        const next = e.type === 'sync' ? devices : s.devices.map((d) => byId.get(d.id) ?? d);
        return { ...s, devices: next, events: events.map(({ id, at, kind, key, params }) => ({ id, at, kind, key, params })), notifications: events.map((x) => ({ ...x })), integrations: s.integrations.map((i) => (i.id === 'homeassistant' ? { ...i, status: meta.error ? 'error' : 'connected', lastSyncAt: meta.fullSyncAt } : i)) };
      });
    };
    es.addEventListener('sync', (e) => { qc.setQueryData(['sse'], true); apply(e); });
    es.addEventListener('devices', apply);
    es.onerror = () => qc.setQueryData(['sse'], false);
    return () => es.close();
  }, [live, qc]);
}

/** Live snapshot polled from the API; falls back to the last known snapshot (flagged stale) when offline. */
export function useHome() {
  const qc = useQueryClient();
  const toast = useToast();
  const { user } = useSession();
  const cached = readCache(user?.id);
  const q = useQuery({
    queryKey: ['snapshot'],
    queryFn: async () => {
      const s = await api.snapshot();
      localStorage.setItem(CACHE_KEY, JSON.stringify({ snapshot: s, savedAt: Date.now(), userId: user!.id } satisfies Cached));
      return s;
    },
    enabled: !!user,
    initialData: cached?.snapshot,
    initialDataUpdatedAt: cached?.savedAt,
    // Demo polls fast. Live is pushed over SSE; polling stays as a slower fallback (30 s, 60 s while the stream is up).
    refetchInterval: (query) => (query.state.data?.appMode === 'live' ? (qc.getQueryData(['sse']) ? 60_000 : 30_000) : 5000),
    refetchOnWindowFocus: true,
  });
  const live = q.data?.appMode === 'live';
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => { setOnline(true); void qc.invalidateQueries({ queryKey: ['snapshot'] }); };
    const off = () => setOnline(false);
    addEventListener('online', on); addEventListener('offline', off);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, [qc]);

  const stale = !online || q.isError || (q.data !== undefined && q.isFetching === false && !(live && qc.getQueryData(['sse'])) && q.dataUpdatedAt < Date.now() - (live ? 90_000 : 20_000));
  // Writes are never queued: if the server is unreachable the action simply fails.
  const act = useCallback(async (call: () => Promise<Snapshot>) => {
    try { qc.setQueryData(['snapshot'], await call()); }
    catch (e) { toast((e as Error).message === 'not_connected' ? 'err.notConnected' : 'err.action'); }
  }, [qc, toast]);

  return { snapshot: q.data, stale, savedAt: q.dataUpdatedAt, loading: q.isLoading, act };
}

export function useDeviceCommand(device: Device) {
  const { act } = useHome();
  return (cmd: Command) => act(() => api.command(device.id, cmd));
}
