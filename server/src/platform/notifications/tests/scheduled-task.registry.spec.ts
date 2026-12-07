import type { Model } from 'mongoose';
import type { TenantDocument } from '../../tenant/schemas/tenant.schema';
import { ONCE_A_DAY_MINUTES, ScheduledTaskRegistry } from '../scheduled/scheduled-task.registry';

// Active tenants as the registry reads them (find({ isActive: true }, { _id: 1 }).lean()).
function tenants(ids: string[]): Model<TenantDocument> {
  return { find: () => ({ lean: async () => ids.map((_id) => ({ _id })) }) } as unknown as Model<TenantDocument>;
}

describe('PLT-6 scheduled tasks', () => {
  it('PLT-6: runs every registered task with the run time; a failing task is logged and never stops the others', async () => {
    const registry = new ScheduledTaskRegistry(tenants([]));
    const now = new Date('2026-12-20T18:35:00.000Z');
    const seen: Array<{ key: string; now: Date }> = [];
    registry.register({ key: 'a.first', run: async (runAt) => void seen.push({ key: 'a.first', now: runAt }) });
    registry.register({ key: 'b.failing', run: async () => { throw new Error('boom'); } });
    registry.register({ key: 'c.last', run: async (runAt) => void seen.push({ key: 'c.last', now: runAt }) });

    expect(await registry.runAll(now)).toEqual({ ran: 2, skipped: 0, failed: 1 });
    expect(seen).toEqual([{ key: 'a.first', now }, { key: 'c.last', now }]);
  });

  it('PLT-6: a task key can be registered only once', () => {
    const registry = new ScheduledTaskRegistry(tenants([]));
    registry.register({ key: 'documents.effective-date-release', run: async () => undefined });
    expect(() => registry.register({ key: 'documents.effective-date-release', run: async () => undefined })).toThrow('already registered');
  });

  it('PLT-6: a once-a-day task runs on the first run after start-up, then not again until a day has passed', async () => {
    const registry = new ScheduledTaskRegistry(tenants([]));
    const runs: Date[] = [];
    registry.register({ key: 'x.daily-repair', intervalMinutes: ONCE_A_DAY_MINUTES, run: async (now) => void runs.push(now) });
    const start = new Date('2026-12-20T00:00:00.000Z');

    expect(await registry.runAll(start)).toEqual({ ran: 1, skipped: 0, failed: 0 });
    expect(await registry.runAll(new Date(start.getTime() + 5 * 60_000))).toEqual({ ran: 0, skipped: 1, failed: 0 });
    expect(await registry.runAll(new Date(start.getTime() + 23 * 60 * 60_000))).toEqual({ ran: 0, skipped: 1, failed: 0 });
    await registry.runAll(new Date(start.getTime() + 24 * 60 * 60_000));
    expect(runs).toHaveLength(2);
  });

  it('PLT-6 (Iron Rule 5): a per-tenant task runs once for each active tenant; a tenant that fails does not stop the others', async () => {
    const registry = new ScheduledTaskRegistry(tenants(['tenant-a', 'tenant-b', 'tenant-c']));
    const done: string[] = [];
    registry.register({
      key: 'x.per-tenant',
      runForTenant: async (tenantId) => {
        if (tenantId === 'tenant-b') throw new Error('tenant-b store unavailable');
        done.push(tenantId);
      },
    });

    expect(await registry.runAll(new Date('2026-12-20T00:00:00.000Z'))).toEqual({ ran: 0, skipped: 0, failed: 1 });
    expect(done).toEqual(['tenant-a', 'tenant-c']);
  });
});
