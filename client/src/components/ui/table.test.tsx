import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Table, Td, Tr } from './table';

describe('UI Table cells', () => {
  it('UI: cells use proportional figures so record codes and dates are not spaced out', () => {
    render(
      <Table>
        <tbody>
          <Tr>
            <Td>ROOM-001</Td>
            <Td className="tabular-nums">42</Td>
          </Tr>
        </tbody>
      </Table>,
    );

    expect(screen.getByText('ROOM-001')).not.toHaveClass('tabular-nums');
    // A page can still opt a numeric cell in.
    expect(screen.getByText('42')).toHaveClass('tabular-nums');
  });
});
