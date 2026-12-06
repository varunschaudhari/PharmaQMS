import { RoomClassification } from '@pharmaqms/shared';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { useNavigate } from 'react-router-dom';
import { Button } from '../../../components/ui/button';
import { Input, Select } from '../../../components/ui/form-controls';
import { FormField } from '../../../components/ui/form-field';
import { PageHeader } from '../../../components/ui/page-header';
import { fetchDepartments } from '../../../lib/admin-api';
import { extractErrorMessage } from '../../../lib/api-error';
import { createRoom } from '../../../lib/room-api';

// QRX-1: new room/area master record.
export function RoomCreatePage() {
  const navigate = useNavigate();
  const { data: departments } = useQuery({ queryKey: ['departments'], queryFn: fetchDepartments });

  const [name, setName] = useState('');
  const [block, setBlock] = useState('');
  const [classification, setClassification] = useState<RoomClassification>(RoomClassification.GENERAL);
  const [departmentId, setDepartmentId] = useState('');
  const [error, setError] = useState<string | null>(null);

  const createMutation = useMutation({
    mutationFn: () =>
      createRoom({
        name,
        block: block || undefined,
        classification,
        departmentId: departmentId || undefined,
      }),
    onSuccess: (room) => navigate(`/rooms/${room.id}`),
    onError: (err) => setError(extractErrorMessage(err) ?? 'Failed to create room.'),
  });

  function handleSubmit(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    createMutation.mutate();
  }

  return (
    <div className="max-w-lg space-y-6">
      <PageHeader backTo={{ to: '/rooms', label: 'Rooms / Areas' }} title="New room / area" />
      <form onSubmit={handleSubmit} className="space-y-4 rounded-lg border border-neutral-200 bg-surface p-5 shadow-card">
        <FormField label="Name" htmlFor="room-name" required>
          <Input id="room-name" required value={name} onChange={(event) => setName(event.target.value)} />
        </FormField>

        <FormField label="Block / building" htmlFor="room-block">
          <Input id="room-block" value={block} onChange={(event) => setBlock(event.target.value)} />
        </FormField>

        <FormField label="Classification" htmlFor="room-classification">
          <Select id="room-classification" value={classification} onChange={(event) => setClassification(event.target.value as RoomClassification)}>
            <option value={RoomClassification.GENERAL}>General</option>
            <option value={RoomClassification.CONTROLLED}>Controlled</option>
          </Select>
        </FormField>

        <FormField label="Department (owns overdue-cleaning notifications)" htmlFor="room-department">
          <Select id="room-department" value={departmentId} onChange={(event) => setDepartmentId(event.target.value)}>
            <option value="">No department</option>
            {(departments ?? []).map((department) => (
              <option key={department.id} value={department.id}>
                {department.name} ({department.code})
              </option>
            ))}
          </Select>
        </FormField>

        {error && <p className="text-sm text-danger-600">{error}</p>}
        <Button type="submit" variant="primary" isLoading={createMutation.isPending}>
          Create room
        </Button>
      </form>
    </div>
  );
}
