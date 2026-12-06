import { Injectable, Logger } from '@nestjs/common';

// PLT-4: turns a set of record ids of one entity type into display labels, e.g.
// "DEV-2026-0003 — HPLC pump pressure fluctuation". Contract for implementations: query ONLY
// within `tenantId` (Iron Rule 5) and simply leave out ids that are not found.
export type WorkflowEntityLabelResolver = (tenantId: string, entityIds: string[]) => Promise<Map<string, string>>;

export interface WorkflowEntityRef {
  entityType: string;
  entityId: string;
}

export function workflowEntityKey(ref: WorkflowEntityRef): string {
  return `${ref.entityType}:${ref.entityId}`;
}

// PLT-4: the workflow engine knows records only as (entityType, entityId). Business modules
// register a label resolver for each type they route through approvals (in their module's
// onModuleInit, like the PLT-6 due-date scanners), so the engine can show assignees which record
// a task is for without depending on any business module.
@Injectable()
export class WorkflowEntityLabelRegistry {
  private readonly logger = new Logger(WorkflowEntityLabelRegistry.name);
  private readonly resolvers = new Map<string, WorkflowEntityLabelResolver>();

  register(entityType: string, resolver: WorkflowEntityLabelResolver): void {
    if (this.resolvers.has(entityType)) {
      throw new Error(`A workflow label resolver for "${entityType}" is already registered.`);
    }
    this.resolvers.set(entityType, resolver);
  }

  // Labels keyed by workflowEntityKey(). Records without a label are absent. Labels are display
  // only, so a failing resolver is logged and skipped rather than failing the caller's request.
  async resolve(tenantId: string, refs: WorkflowEntityRef[]): Promise<Map<string, string>> {
    const idsByType = new Map<string, Set<string>>();
    for (const ref of refs) {
      const ids = idsByType.get(ref.entityType) ?? new Set<string>();
      ids.add(ref.entityId);
      idsByType.set(ref.entityType, ids);
    }

    const labels = new Map<string, string>();
    await Promise.all(
      [...idsByType].map(async ([entityType, ids]) => {
        const resolver = this.resolvers.get(entityType);
        if (!resolver) return;
        try {
          const found = await resolver(tenantId, [...ids]);
          for (const [entityId, label] of found) {
            if (ids.has(entityId)) labels.set(workflowEntityKey({ entityType, entityId }), label);
          }
        } catch (error) {
          this.logger.warn(`Could not label ${entityType} records: ${error instanceof Error ? error.message : String(error)}`);
        }
      }),
    );
    return labels;
  }
}
