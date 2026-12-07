import { Injectable } from '@nestjs/common';

// PLT-4 segregation of duties (decisions recorded 2026-12-06/07 with the developer): the users a
// record's module names as never approving or rejecting that record — its originator, and for
// document versions also whoever submitted it. The engine refuses them (even holding the step's
// role), never reassigns a step to them, and leaves the record out of their pending tasks.
// Contract for implementations: query ONLY within `tenantId` (Iron Rule 5); an unknown record
// excludes nobody.
export type ExcludedApproversResolver = (tenantId: string, entityId: string, submittedByUserId: string | null) => Promise<string[]>;

@Injectable()
export class WorkflowExcludedApproversRegistry {
  private readonly resolvers = new Map<string, ExcludedApproversResolver>();

  register(entityType: string, resolver: ExcludedApproversResolver): void {
    if (this.resolvers.has(entityType)) {
      throw new Error(`Excluded approvers for "${entityType}" are already registered.`);
    }
    this.resolvers.set(entityType, resolver);
  }

  async resolve(tenantId: string, entityType: string, entityId: string, submittedByUserId: string | null): Promise<string[]> {
    const resolver = this.resolvers.get(entityType);
    return resolver ? resolver(tenantId, entityId, submittedByUserId) : [];
  }
}
