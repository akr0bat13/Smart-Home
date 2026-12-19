import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Command, Device, Snapshot } from '@smart-home/shared';
import { api } from './client';
import { useT } from '../i18n';

const CACHE_KEY = 'sh.snapshot';
type Cached = { snapshot: Snapshot; savedAt: number };

function readCache(): Cached | undefined {
  try { return JSON.parse(localStorage.getItem(CACHE_KEY) ?? '') as Cached; } catch { return undefined; }
}

export const queryClient = new QueryClient({ defaultOptions: { queries: { retry: 1 } } });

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

/** Live snapshot polled from the API; falls back to the last known snapshot (flagged stale) when offline. */
export function useHome() {
  const qc = useQueryClient();
  const toast = useToast();
  const cached = readCache();
  const q = useQuery({
    queryKey: ['snapshot'],
    queryFn: async () => {
      const s = await api.snapshot();
      localStorage.setItem(CACHE_KEY, JSON.stringify({ snapshot: s, savedAt: Date.now() } satisfies Cached));
      return s;
    },
    initialData: cached?.snapshot,
    initialDataUpdatedAt: cached?.savedAt,
    refetchInterval: 5000,
    refetchOnWindowFocus: true,
  });
  const [online, setOnline] = useState(navigator.onLine);
  useEffect(() => {
    const on = () => { setOnline(true); void qc.invalidateQueries({ queryKey: ['snapshot'] }); };
    const off = () => setOnline(false);
    addEventListener('online', on); addEventListener('offline', off);
    return () => { removeEventListener('online', on); removeEventListener('offline', off); };
  }, [qc]);

  const stale = !online || q.isError || (q.data !== undefined && q.isFetching === false && q.dataUpdatedAt < Date.now() - 20_000);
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
