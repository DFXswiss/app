// Unit tests for deptBadge of note-utils: the badge of a note's department in the note list, its colour per
// department and the neutral colour of a department the app does not know.

jest.mock('@dfx.swiss/react', () => ({
  Department: { SUPPORT: 'Support', COMPLIANCE: 'Compliance', MARKETING: 'Marketing', COOPERATION: 'Cooperation' },
}));

import { Department } from '@dfx.swiss/react';
import { render, screen } from '@testing-library/react';
import { deptBadge } from 'src/components/compliance/note-utils';

describe('deptBadge', () => {
  it.each([
    ['Support', 'bg-dfxGray-300 text-dfxBlue-800'],
    ['Compliance', 'bg-dfxBlue-300/20 text-dfxBlue-400'],
    ['Marketing', 'bg-dfxGreen-100/20 text-dfxGreen-300'],
    ['Cooperation', 'bg-dfxGray-400 text-dfxBlue-800'],
  ])('shows %s in its colour', (department, classes) => {
    render(deptBadge(department as Department));
    expect(screen.getByText(department)).toHaveClass(...classes.split(' '));
  });

  it('shows a department the app does not know in the neutral colour', () => {
    render(deptBadge('Finance' as Department));
    expect(screen.getByText('Finance')).toHaveClass('bg-dfxGray-300', 'text-dfxBlue-800');
  });
});
