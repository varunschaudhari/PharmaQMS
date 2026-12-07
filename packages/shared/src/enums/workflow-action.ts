// PLT-4: actions a caller can perform against a WorkflowInstance (SPEC.md §6.1 / §7.1 DOC-3).
export enum WorkflowAction {
  SUBMIT = 'submit',
  APPROVE = 'approve',
  REJECT = 'reject',
  REASSIGN = 'reassign',
  // DOC-3 (decision recorded 2026-12-07 with the developer): the author or submitter takes a
  // submission back to draft, with a reason. Offered only through the owning module's endpoint
  // (document versions), never on the generic act endpoint.
  WITHDRAW = 'withdraw',
}
