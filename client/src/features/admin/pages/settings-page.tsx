import { CredentialType, DocumentType, NotificationEmailMode, type TenantSettings, type UpdateOwnTenantSettingsRequest } from '@pharmaqms/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState, type FormEvent, type ReactNode } from 'react';
import { Button } from '../../../components/ui/button';
import { Card, CardHeader } from '../../../components/ui/card';
import { ChangeReasonDialog } from '../../../components/ui/change-reason-dialog';
import { HistoryTab } from '../../../components/ui/history-tab';
import { Input, Select, Textarea } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { fetchOwnTenantSettings, fetchRoles, updateOwnTenantSettings } from '../../../lib/admin-api';
import { extractErrorMessage } from '../../../lib/api-error';
import { useAuth } from '../../auth/context/auth-context';

type EditableSettings = Required<UpdateOwnTenantSettingsRequest['settings']>;

const EDITABLE_KEYS: Array<keyof EditableSettings> = [
  'timezone',
  'signatureCredentialType',
  'idleLogoutMinutes',
  'idleLockMinutesRemembered',
  'notificationEmailMode',
  'trainingGracePeriodDays',
  'trainingAssessmentPassMarkPercentage',
  'trainingAssessmentMaxAttempts',
  'deviationDueDaysCritical',
  'deviationDueDaysMajor',
  'deviationDueDaysMinor',
  'changeControlDocTypes',
  'changeImpactFunctions',
  'blockUsageWhenCalibrationOverdue',
  'maintenanceRoleId',
  'requireMaintenanceVerification',
];

function pickEditable(settings: TenantSettings): EditableSettings {
  return Object.fromEntries(EDITABLE_KEYS.map((key) => [key, settings[key]])) as EditableSettings;
}

// PLT-8 / DEV-3 (SPEC.md §5.3, §7.5): the tenant's own site settings. Viewing needs admin:view;
// saving needs admin:edit and asks for the mandatory §5.1 reason. Only changed fields are sent, so
// the audit trail records exactly what moved. Token lifetimes and notification providers are
// managed by platform support and are not shown here.
export function SettingsPage() {
  const { user } = useAuth();
  const queryClient = useQueryClient();
  const canEdit = user?.permissions.includes('admin:edit') ?? false;

  const { data: settings, isLoading, error } = useQuery({ queryKey: ['tenant-settings'], queryFn: fetchOwnTenantSettings });
  const { data: roles = [] } = useQuery({ queryKey: ['roles'], queryFn: fetchRoles, enabled: canEdit });

  const [form, setForm] = useState<EditableSettings | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  // CHG-2: the raw textarea text, so a just-typed empty line is not swallowed while editing.
  const [impactText, setImpactText] = useState<string | null>(null);

  useEffect(() => {
    if (settings) setForm(pickEditable(settings));
  }, [settings]);

  if (isLoading) return <p className="text-sm text-neutral-500">Loading…</p>;
  if (!settings || !form) return <p className="text-sm text-danger-600">{extractErrorMessage(error) ?? 'Settings could not be loaded.'}</p>;

  const original = pickEditable(settings);
  const changed = EDITABLE_KEYS.filter((key) => JSON.stringify(form[key]) !== JSON.stringify(original[key]));
  const set = <K extends keyof EditableSettings>(key: K, value: EditableSettings[K]) => setForm({ ...form, [key]: value });
  const number = (key: keyof EditableSettings) => (event: { target: { value: string } }) =>
    set(key, (event.target.value === '' ? '' : Number(event.target.value)) as never);

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    setMessage(null);
    if (changed.length > 0) setConfirming(true);
  }

  return (
    <div className="max-w-3xl space-y-6">
      <PageHeader title="Settings" description="Site-wide settings for your organisation. Every change is recorded with its reason." />

      <form onSubmit={handleSubmit} className="space-y-6">
        <fieldset disabled={!canEdit} className="space-y-6">
          <Section title="General">
            <FormField label="Time zone" htmlFor="set-timezone" hint="IANA name, e.g. Asia/Kolkata. Dates and times are shown in this zone.">
              <Input id="set-timezone" value={form.timezone} onChange={(e) => set('timezone', e.target.value)} />
            </FormField>
            <FormField label="Notification emails" htmlFor="set-email-mode">
              <Select id="set-email-mode" value={form.notificationEmailMode} onChange={(e) => set('notificationEmailMode', e.target.value as NotificationEmailMode)}>
                <option value={NotificationEmailMode.IMMEDIATE}>Immediately</option>
                <option value={NotificationEmailMode.DAILY_DIGEST}>Daily digest</option>
              </Select>
            </FormField>
          </Section>

          <Section title="Sessions and e-signatures">
            <FormField
              label="Sign with"
              htmlFor="set-credential"
              hint={
                form.signatureCredentialType === CredentialType.PIN && original.signatureCredentialType !== CredentialType.PIN
                  ? 'Every signer must set a signing PIN before they can sign again.'
                  : undefined
              }
            >
              <Select id="set-credential" value={form.signatureCredentialType} onChange={(e) => set('signatureCredentialType', e.target.value as CredentialType)}>
                <option value={CredentialType.PASSWORD}>Password</option>
                <option value={CredentialType.PIN}>6-digit signing PIN</option>
              </Select>
            </FormField>
            <FormField label="Sign out after idle (minutes)" htmlFor="set-idle-logout">
              <Input id="set-idle-logout" type="number" min={1} max={480} value={form.idleLogoutMinutes} onChange={number('idleLogoutMinutes')} />
            </FormField>
            <FormField label="Lock shop-floor devices after idle (minutes)" htmlFor="set-idle-lock">
              <Input id="set-idle-lock" type="number" min={1} max={480} value={form.idleLockMinutesRemembered} onChange={number('idleLockMinutesRemembered')} />
            </FormField>
          </Section>

          <Section title="Training">
            <FormField label="Days before pending training is overdue" htmlFor="set-grace">
              <Input id="set-grace" type="number" min={1} value={form.trainingGracePeriodDays} onChange={number('trainingGracePeriodDays')} />
            </FormField>
            {/* TRN-6: "pass mark configurable". */}
            <FormField label="Quiz pass mark (%)" htmlFor="set-pass-mark">
              <Input id="set-pass-mark" type="number" min={1} max={100} value={form.trainingAssessmentPassMarkPercentage} onChange={number('trainingAssessmentPassMarkPercentage')} />
            </FormField>
            <FormField label="Quiz attempts before QA or the department head must allow more" htmlFor="set-max-attempts">
              <Input id="set-max-attempts" type="number" min={1} max={20} value={form.trainingAssessmentMaxAttempts} onChange={number('trainingAssessmentMaxAttempts')} />
            </FormField>
          </Section>

          <Section title="Deviations" description="Default investigation due date, in days after triage. QA can still set a different date when triaging.">
            <FormField label="Critical" htmlFor="set-dev-critical">
              <Input id="set-dev-critical" type="number" min={1} max={365} value={form.deviationDueDaysCritical} onChange={number('deviationDueDaysCritical')} />
            </FormField>
            <FormField label="Major" htmlFor="set-dev-major">
              <Input id="set-dev-major" type="number" min={1} max={365} value={form.deviationDueDaysMajor} onChange={number('deviationDueDaysMajor')} />
            </FormField>
            <FormField label="Minor" htmlFor="set-dev-minor">
              <Input id="set-dev-minor" type="number" min={1} max={365} value={form.deviationDueDaysMinor} onChange={number('deviationDueDaysMinor')} />
            </FormField>
          </Section>

          <Section title="Change control" description="Document types listed here cannot have a new version submitted until it references an approved change request.">
            <fieldset className="space-y-1">
              <legend className="text-sm font-medium text-neutral-700">Document types under change control</legend>
              {Object.values(DocumentType).map((docType) => (
                <label key={docType} className="flex items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={form.changeControlDocTypes.includes(docType)}
                    onChange={(e) =>
                      set(
                        'changeControlDocTypes',
                        e.target.checked ? [...form.changeControlDocTypes, docType] : form.changeControlDocTypes.filter((value) => value !== docType),
                      )
                    }
                  />
                  {docType.toUpperCase()}
                </label>
              ))}
            </fieldset>
            <FormField label="Impacted functions (one per line)" htmlFor="set-impact-functions" hint="Every change request is assessed by one person per function.">
              <Textarea
                id="set-impact-functions"
                rows={6}
                value={impactText ?? form.changeImpactFunctions.join('\n')}
                onChange={(e) => {
                  setImpactText(e.target.value);
                  set(
                    'changeImpactFunctions',
                    e.target.value
                      .split('\n')
                      .map((line) => line.trim())
                      .filter(Boolean),
                  );
                }}
              />
            </FormField>
          </Section>

          <Section title="Equipment">
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.blockUsageWhenCalibrationOverdue} onChange={(e) => set('blockUsageWhenCalibrationOverdue', e.target.checked)} />
              Block usage logging when calibration is overdue
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.requireMaintenanceVerification} onChange={(e) => set('requireMaintenanceVerification', e.target.checked)} />
              Closed maintenance tasks need a verification e-signature
            </label>
            <FormField label="Breakdown tasks are assigned to" htmlFor="set-maintenance-role">
              <Select id="set-maintenance-role" value={form.maintenanceRoleId ?? ''} onChange={(e) => set('maintenanceRoleId', e.target.value || null)}>
                <option value="">Not set</option>
                {roles.map((role) => (
                  <option key={role.id} value={role.id}>
                    {role.name}
                  </option>
                ))}
                {form.maintenanceRoleId && !roles.some((role) => role.id === form.maintenanceRoleId) && (
                  <option value={form.maintenanceRoleId}>Current role</option>
                )}
              </Select>
            </FormField>
          </Section>
        </fieldset>

        {canEdit && (
          <div className="flex items-center gap-3">
            <Button type="submit" variant="primary" disabled={changed.length === 0}>
              Save changes
            </Button>
            {changed.length > 0 && (
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setForm(original);
                  setImpactText(null);
                }}
              >
                Discard
              </Button>
            )}
            {message && <p className="text-sm text-neutral-700">{message}</p>}
          </div>
        )}
      </form>

      <Card>
        <HistoryTab entityType="Tenant" entityId={user?.tenantId ?? ''} />
      </Card>

      {confirming && (
        <ChangeReasonDialog
          title="Save settings"
          description={`Changing: ${changed.join(', ')}`}
          confirmLabel="Save settings"
          onConfirm={async (reason) => {
            const next = await updateOwnTenantSettings({ settings: Object.fromEntries(changed.map((key) => [key, form[key]])), reason });
            queryClient.setQueryData(['tenant-settings'], next);
            void queryClient.invalidateQueries({ queryKey: ['audit-history', 'Tenant'] });
            setConfirming(false);
            setImpactText(null);
            setMessage('Settings saved.');
          }}
          onCancel={() => setConfirming(false)}
        />
      )}
    </div>
  );
}

function Section({ title, description, children }: { title: string; description?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader title={title} description={description} />
      <div className="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">{children}</div>
    </Card>
  );
}
