import { AuditAction, type AuditEventData } from '@pharmaqms/shared';
import { auditTrailHtml } from '../audit-trail-html';

function event(overrides: Partial<AuditEventData> = {}): AuditEventData {
  return {
    id: 'evt-1',
    tenantId: 'tenant-1',
    actorId: 'user-1',
    actorName: 'Quinn QA',
    entityType: 'Equipment',
    entityId: 'eq-1',
    action: AuditAction.STATUS_CHANGE,
    changes: [{ field: 'status', oldValue: 'active', newValue: 'retired' }],
    reason: 'Decommissioned',
    occurredAt: '2026-07-31T20:30:00.000Z',
    ...overrides,
  };
}

describe('PLT-2 audit-trail PDF content (SPEC §5.1)', () => {
  it('PLT-2: shows who, what (field old → new), when in tenant-local time with the zone labelled, and why', () => {
    const html = auditTrailHtml({ title: 'Audit Trail — Equipment', subtitle: 'Record eq-1', events: [event()], timeZone: 'Asia/Kolkata' });

    expect(html).toContain('Quinn QA');
    expect(html).toContain('status');
    expect(html).toContain('active');
    expect(html).toContain('retired');
    expect(html).toContain('Decommissioned');
    // 20:30 UTC on 31 Jul is 02:00 IST on 1 Aug (Iron Rule 6).
    expect(html).toContain('2026-08-01 02:00');
    expect(html).toContain('All times are Asia/Kolkata');
  });

  it('PLT-2: user-entered text is HTML-escaped so it cannot alter the rendered record', () => {
    const html = auditTrailHtml({
      title: 'Audit Trail',
      subtitle: 'x',
      events: [event({ reason: '<script>alert(1)</script>', actorName: '<b>x</b>' })],
      timeZone: 'Asia/Kolkata',
    });

    expect(html).not.toContain('<script>alert(1)</script>');
    expect(html).toContain('&lt;script&gt;');
    expect(html).not.toContain('<b>x</b>');
  });

  it('PLT-2: an empty trail still renders a well-formed document', () => {
    const html = auditTrailHtml({ title: 'Audit Trail', subtitle: 'x', events: [], timeZone: 'Asia/Kolkata' });
    expect(html).toContain('No audit events recorded.');
  });
});
