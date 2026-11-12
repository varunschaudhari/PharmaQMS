import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { Input } from '../../../components/ui/form-controls';
import { HistoryTab } from '../../../components/ui/history-tab';
import { PageHeader } from '../../../components/ui/page-header';
import { SignatureManifest } from '../../../components/ui/signature-manifest';
import { WorkflowStepper } from '../../../components/ui/workflow-stepper';
import { extractErrorMessage } from '../../../lib/api-error';
import { fetchSignatures } from '../../../lib/esign-api';
import { downloadQrLabel, fetchTestRecord, updateTestRecord } from '../../../lib/test-record-api';
import { submitWorkflow } from '../../../lib/workflow-api';

// Phase 0 gate demo detail page: every platform surface on one screen — metadata + audited
// edits, workflow stepper + submit, signature manifest, QR block, and the mandatory HistoryTab.
export function TestRecordDetailPage() {
  const { id } = useParams<{ id: string }>();
  const queryClient = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [editTitle, setEditTitle] = useState<string | null>(null);

  const { data: record, isLoading } = useQuery({
    queryKey: ['test-record', id],
    queryFn: () => fetchTestRecord(id as string),
    enabled: Boolean(id),
  });

  const { data: signatures } = useQuery({
    queryKey: ['signatures', 'TestRecord', id],
    queryFn: () => fetchSignatures('TestRecord', id as string),
    enabled: Boolean(id),
  });

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['test-record', id] });
    void queryClient.invalidateQueries({ queryKey: ['audit-history', 'TestRecord', id] });
  };

  const submitMutation = useMutation({
    mutationFn: () => submitWorkflow({ entityType: 'TestRecord', entityId: id as string }),
    onSuccess: invalidate,
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to submit.'),
  });

  const renameMutation = useMutation({
    mutationFn: (title: string) => updateTestRecord(id as string, { title }),
    onSuccess: () => {
      setEditTitle(null);
      invalidate();
    },
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to update.'),
  });

  if (isLoading || !record) {
    return <p className="text-sm text-neutral-500">Loading…</p>;
  }

  const canSubmit = !record.workflow || record.workflow.status === 'draft';

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Test record"
        title={`${record.recordNumber} — ${record.title}`}
        description={record.description}
        actions={
          canSubmit ? (
            <Button type="button" variant="primary" isLoading={submitMutation.isPending} onClick={() => submitMutation.mutate()}>
              Submit for approval
            </Button>
          ) : (
            record.workflow &&
            record.workflow.status === 'in_progress' && (
              <Link to={`/workflow/instances/${record.workflow.id}`} className="text-sm text-neutral-600 hover:underline">
                Open approval task
              </Link>
            )
          )
        }
      />

      {error && <p className="text-sm text-danger-600">{error}</p>}

      <Card>
        <CardHeader title="Edit (audited)" />
        {editTitle === null ? (
          <button type="button" onClick={() => setEditTitle(record.title)} className="mt-2 text-sm text-neutral-600 hover:underline">
            Rename record
          </button>
        ) : (
          <div className="mt-2 flex gap-2">
            <Input aria-label="New title" value={editTitle} onChange={(event) => setEditTitle(event.target.value)} />
            <Button type="button" variant="primary" disabled={!editTitle} isLoading={renameMutation.isPending} onClick={() => renameMutation.mutate(editTitle)}>
              Save
            </Button>
          </div>
        )}
      </Card>

      {record.workflow && (
        <Card>
          <CardHeader title="Approval workflow" />
          <div className="mt-2">
            <WorkflowStepper instance={record.workflow} />
          </div>
        </Card>
      )}

      <Card>
        <CardHeader title="Signatures" />
        <div className="mt-2">
          <SignatureManifest signatures={signatures ?? []} />
        </div>
      </Card>

      {record.qr && (
        <Card>
          <CardHeader title="QR label" />
          <p className="mt-1 text-sm text-neutral-600">
            Code <span className="font-mono">{record.qr.code}</span> —{' '}
            <Link to={`/s/${record.qr.code}`} className="hover:underline">
              open mobile view
            </Link>
          </p>
          <div className="mt-2 flex gap-2">
            <Button type="button" variant="secondary" onClick={() => void downloadQrLabel(record.qr!.code, 'single')}>
              Single label PDF
            </Button>
            <Button type="button" variant="secondary" onClick={() => void downloadQrLabel(record.qr!.code, 'a4')}>
              A4 sheet PDF
            </Button>
          </div>
        </Card>
      )}

      <Card>
        <HistoryTab entityType="TestRecord" entityId={record.id} />
      </Card>
    </div>
  );
}
