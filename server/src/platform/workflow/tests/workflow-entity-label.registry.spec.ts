import { Logger } from '@nestjs/common';
import { WorkflowEntityLabelRegistry } from '../workflow-entity-label.registry';

describe('PLT-4 WorkflowEntityLabelRegistry', () => {
  it('PLT-4: a record type can have only one label resolver', () => {
    const registry = new WorkflowEntityLabelRegistry();
    registry.register('Deviation', async () => new Map());
    expect(() => registry.register('Deviation', async () => new Map())).toThrow(/already registered/);
  });

  it('PLT-4: asks each type\'s resolver once, with the tenant and the distinct ids of that type', async () => {
    const registry = new WorkflowEntityLabelRegistry();
    const calls: Array<{ type: string; tenantId: string; ids: string[] }> = [];
    registry.register('Deviation', async (tenantId, ids) => {
      calls.push({ type: 'Deviation', tenantId, ids });
      return new Map(ids.map((id) => [id, `DEV ${id}`]));
    });
    registry.register('Capa', async (tenantId, ids) => {
      calls.push({ type: 'Capa', tenantId, ids });
      return new Map(ids.map((id) => [id, `CAPA ${id}`]));
    });

    const labels = await registry.resolve('tenant-1', [
      { entityType: 'Deviation', entityId: 'a' },
      { entityType: 'Capa', entityId: 'a' },
      { entityType: 'Deviation', entityId: 'b' },
      { entityType: 'Deviation', entityId: 'a' },
    ]);

    expect(calls).toHaveLength(2);
    expect(calls).toEqual(
      expect.arrayContaining([
        { type: 'Deviation', tenantId: 'tenant-1', ids: ['a', 'b'] },
        { type: 'Capa', tenantId: 'tenant-1', ids: ['a'] },
      ]),
    );
    expect(labels.get('Deviation:a')).toBe('DEV a');
    expect(labels.get('Deviation:b')).toBe('DEV b');
    expect(labels.get('Capa:a')).toBe('CAPA a');
  });

  it('PLT-4: types without a resolver, ids a resolver did not find, and ids nobody asked for get no label', async () => {
    const registry = new WorkflowEntityLabelRegistry();
    registry.register('Deviation', async () => new Map([['unrequested', 'DEV-9999 — not asked for']]));

    const labels = await registry.resolve('tenant-1', [
      { entityType: 'Deviation', entityId: 'missing' },
      { entityType: 'DummyRecord', entityId: 'x' },
    ]);

    expect(labels.size).toBe(0);
  });

  it('PLT-4: a failing resolver only loses its own labels — labels are display-only and never fail the request', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    const registry = new WorkflowEntityLabelRegistry();
    registry.register('Deviation', async () => {
      throw new Error('database unavailable');
    });
    registry.register('Capa', async (_tenantId, ids) => new Map(ids.map((id) => [id, `CAPA ${id}`])));

    const labels = await registry.resolve('tenant-1', [
      { entityType: 'Deviation', entityId: 'a' },
      { entityType: 'Capa', entityId: 'b' },
    ]);

    expect(labels.has('Deviation:a')).toBe(false);
    expect(labels.get('Capa:b')).toBe('CAPA b');
    expect(warn).toHaveBeenCalledWith(expect.stringContaining('database unavailable'));
    warn.mockRestore();
  });
});
