import { ScheduledTaskRegistry } from '../scheduled/scheduled-task.registry';

describe('PLT-6 scheduled tasks', () => {
  it('PLT-6: runs every registered task with the run time; a failing task is logged and never stops the others', async () => {
    const registry = new ScheduledTaskRegistry();
    const now = new Date('2026-12-20T18:35:00.000Z');
    const seen: Array<{ key: string; now: Date }> = [];
    registry.register({ key: 'a.first', run: async (runAt) => void seen.push({ key: 'a.first', now: runAt }) });
    registry.register({ key: 'b.failing', run: async () => { throw new Error('boom'); } });
    registry.register({ key: 'c.last', run: async (runAt) => void seen.push({ key: 'c.last', now: runAt }) });

    expect(await registry.runAll(now)).toEqual({ ran: 2, failed: 1 });
    expect(seen).toEqual([{ key: 'a.first', now }, { key: 'c.last', now }]);
  });

  it('PLT-6: a task key can be registered only once', () => {
    const registry = new ScheduledTaskRegistry();
    registry.register({ key: 'documents.effective-date-release', run: async () => undefined });
    expect(() => registry.register({ key: 'documents.effective-date-release', run: async () => undefined })).toThrow('already registered');
  });
});
