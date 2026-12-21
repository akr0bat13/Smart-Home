import type { FastifyBaseLogger } from 'fastify';
import type { Db } from './db/index.js';
import type { HaClient } from './integrations/homeassistant.js';

/** Counters the runtime log reports; routes bump them. */
export const metrics = { sse: 0 };

const MB = (n: number) => Math.round(n / 1048576);

/**
 * Production only. Every 5 minutes: process memory (RSS, heap, external), open SSE streams, database pool.
 * Every 6 hours (and once after start): what Home Assistant has loaded and how many entities, so its memory can be explained.
 * Nothing private is logged: no coordinates, names, tokens or entity states.
 */
export function startRuntimeLog(log: FastifyBaseLogger, db: Db, ha: HaClient | null, every = 300_000) {
  const mem = () => {
    const m = process.memoryUsage();
    log.info({ runtime: { rssMB: MB(m.rss), heapUsedMB: MB(m.heapUsed), heapTotalMB: MB(m.heapTotal), externalMB: MB(m.external), buffersMB: MB(m.arrayBuffers), sse: metrics.sse, pool: db.stats?.() ?? null, upMin: Math.round(process.uptime() / 60) } }, 'runtime');
  };
  const haInfo = async () => {
    if (!ha) return;
    const [cfg, states] = await Promise.all([ha.config(), ha.states()]);
    const domains: Record<string, number> = {};
    for (const s of states) { const d = s.entity_id.split('.')[0]!; domains[d] = (domains[d] ?? 0) + 1; }
    const top = [...new Set(cfg.components?.map((c) => c.split('.')[0]!))].sort();
    log.info({ homeAssistant: { version: cfg.version, loadedComponents: cfg.components?.length, topLevel: top.length, names: top, entities: states.length, entityDomains: domains } }, 'ha inventory');
  };
  const t1 = setInterval(mem, every); t1.unref();
  const t2 = setInterval(() => void haInfo().catch(() => undefined), 6 * 3_600_000); t2.unref();
  const t3 = setTimeout(() => { mem(); void haInfo().catch(() => undefined); }, 60_000); t3.unref();
  return () => { clearInterval(t1); clearInterval(t2); clearTimeout(t3); };
}
