import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input, Select } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { fetchDepartments } from '../../../lib/admin-api';
import { extractErrorMessage } from '../../../lib/api-error';
import { createEquipment } from '../../../lib/equipment-api';
import { fetchRoomList } from '../../../lib/room-api';

// EQP-1: new equipment master record.
export function EquipmentCreatePage() {
  const navigate = useNavigate();
  const { data: departments } = useQuery({ queryKey: ['departments'], queryFn: fetchDepartments });
  // QRX-1: rooms are an opaque reference on Equipment (no cross-module validation server-side —
  // see EquipmentData's header comment in packages/shared) — this dropdown is purely a UX
  // convenience for picking a valid room id.
  const { data: rooms } = useQuery({ queryKey: ['rooms', '', ''], queryFn: () => fetchRoomList({ limit: 100 }) });

  const [name, setName] = useState('');
  const [make, setMake] = useState('');
  const [modelName, setModelName] = useState('');
  const [serialNumber, setSerialNumber] = useState('');
  const [location, setLocation] = useState('');
  const [roomId, setRoomId] = useState('');
  const [departmentId, setDepartmentId] = useState('');
  const [isGmpCritical, setIsGmpCritical] = useState(false);
  const [installDate, setInstallDate] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      createEquipment({
        name,
        make: make || undefined,
        modelName: modelName || undefined,
        serialNumber: serialNumber || undefined,
        location,
        roomId: roomId || undefined,
        departmentId,
        isGmpCritical,
        installDate: installDate || undefined,
      }),
    onSuccess: (equipment) => navigate(`/equipment/${equipment.id}`),
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create equipment.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate();
  }

  return (
    <div className="max-w-lg space-y-6">
      <PageHeader backTo={{ to: '/equipment', label: 'Equipment' }} title="New equipment" />
      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Name" htmlFor="eq-name" required>
          <Input id="eq-name" required value={name} onChange={(event) => setName(event.target.value)} />
        </FormField>

        <div className="grid grid-cols-2 gap-3">
          <FormField label="Make" htmlFor="eq-make">
            <Input id="eq-make" value={make} onChange={(event) => setMake(event.target.value)} />
          </FormField>
          <FormField label="Model" htmlFor="eq-model">
            <Input id="eq-model" value={modelName} onChange={(event) => setModelName(event.target.value)} />
          </FormField>
        </div>

        <FormField label="Serial number" htmlFor="eq-serial">
          <Input id="eq-serial" value={serialNumber} onChange={(event) => setSerialNumber(event.target.value)} />
        </FormField>

        <FormField label="Location" htmlFor="eq-location" required>
          <Input id="eq-location" required placeholder="e.g. QC Lab — Bench 3" value={location} onChange={(event) => setLocation(event.target.value)} />
        </FormField>

        <FormField label="Room (QRX-1)" htmlFor="eq-room">
          <Select id="eq-room" value={roomId} onChange={(event) => setRoomId(event.target.value)}>
            <option value="">No room linked</option>
            {(rooms?.data ?? []).map((room) => (
              <option key={room.id} value={room.id}>
                {room.roomCode} — {room.name}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField label="Department" htmlFor="eq-department" required>
          <Select id="eq-department" required value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
            <option value="">Select department…</option>
            {(departments ?? []).map((department) => (
              <option key={department.id} value={department.id}>
                {department.name} ({department.code})
              </option>
            ))}
          </Select>
        </FormField>

        <FormField label="Install date" htmlFor="eq-install-date">
          <Input id="eq-install-date" type="date" value={installDate} onChange={(event) => setInstallDate(event.target.value)} />
        </FormField>

        <label className="flex items-center gap-2 text-sm text-neutral-700">
          <input type="checkbox" checked={isGmpCritical} onChange={(event) => setIsGmpCritical(event.target.checked)} />
          GMP-critical
        </label>

        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Create equipment
        </Button>
      </form>
    </div>
  );
}
