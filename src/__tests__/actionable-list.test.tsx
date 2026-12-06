import { fireEvent, render, screen } from '@testing-library/react';
import * as React from 'react';

jest.mock('@dfx.swiss/react-components', () => ({
  AlignContent: { BETWEEN: 'between' },
  DfxIcon: ({ icon, color, size }: { icon: string; color: string; size?: string }) => (
    <span data-testid={`icon-${icon}`} data-color={color} data-size={size} />
  ),
  IconColor: { WHITE: 'white', DARK_GRAY: 'dark-gray', BLUE: 'blue' },
  IconSize: { MD: 'md' },
  IconVariant: { PLUS: 'plus', THREE_DOTS_VERT: 'menu', EXPAND_LESS: 'less', EXPAND_MORE: 'more' },
  StyledDataTable: ({ children }: { children: React.ReactNode }) => <div data-testid="table">{children}</div>,
  StyledDataTableRow: ({ children, onClick }: { children: React.ReactNode; onClick?: () => void }) => (
    <div role="row" onClick={onClick}>
      {children}
    </div>
  ),
  StyledVerticalStack: ({ children, className }: { children: React.ReactNode; className?: string }) => (
    <section className={className}>{children}</section>
  ),
}));

jest.mock('../contexts/settings.context', () => ({
  useSettingsContext: () => ({ translate: (scope: string, value: string) => `${scope}:${value}` }),
}));

import ActionableList from '../components/actionable-list';

function buttonForIcon(icon: string): HTMLButtonElement {
  const button = screen.getByTestId(`icon-${icon}`).closest('button');
  if (!(button instanceof HTMLButtonElement)) throw new Error(`button for ${icon} is missing`);
  return button;
}

describe('ActionableList', () => {
  it('uses empty defaults without rendering an empty section', () => {
    const { container } = render(<ActionableList />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the translated empty state and interactive add button', () => {
    const onAdd = jest.fn();
    render(<ActionableList label="Accounts" noItemsHint addButtonOnClick={onAdd} />);

    expect(screen.getByRole('heading', { name: 'Accounts' })).toBeInTheDocument();
    expect(screen.getByText('general/errors:No entries yet')).toBeInTheDocument();
    const add = buttonForIcon('plus');
    expect(screen.getByTestId('icon-plus')).toHaveAttribute('data-color', 'dark-gray');
    fireEvent.mouseEnter(add);
    expect(screen.getByTestId('icon-plus')).toHaveAttribute('data-color', 'white');
    fireEvent.mouseLeave(add);
    fireEvent.click(add);
    expect(onAdd).toHaveBeenCalledTimes(1);
  });

  it('shows active items, toggles disabled items and preserves row behavior and tags', () => {
    const onActive = jest.fn();
    const onDisabled = jest.fn();
    render(
      <ActionableList
        label="Accounts"
        showItemsText="Show disabled"
        hideItemsText="Hide disabled"
        items={[
          { key: 'active', label: 'Active', subLabel: 'ready', tag: 'Default', onClick: onActive },
          { key: 'disabled', label: 'Disabled', subLabel: 'archived', isDisabled: true, onClick: onDisabled },
        ]}
      />,
    );

    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Default')).toBeInTheDocument();
    expect(screen.queryByText('Disabled')).not.toBeInTheDocument();
    expect(screen.getByTestId('icon-more')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Active').closest('[role="row"]') as HTMLElement);
    expect(onActive).toHaveBeenCalledTimes(1);

    fireEvent.click(screen.getByText('Show disabled'));
    expect(screen.getByText('Disabled')).toHaveClass('text-dfxGray-700');
    expect(screen.getByTestId('icon-less')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Disabled').closest('[role="row"]') as HTMLElement);
    expect(onDisabled).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByText('Hide disabled'));
    expect(screen.queryByText('Disabled')).not.toBeInTheDocument();
  });

  it('filters hidden menu actions, stops row clicks and honors both menu-closing modes', () => {
    const onRow = jest.fn();
    const keepOpen = jest.fn();
    const close = jest.fn();
    render(
      <ActionableList
        items={[
          {
            key: 'menu',
            label: 'With menu',
            subLabel: 'ready',
            onClick: onRow,
            menuItems: [
              { label: 'Keep open', onClick: keepOpen },
              { label: 'Close', onClick: close, closeOnClick: true },
              { label: 'Hidden', onClick: jest.fn(), hidden: true },
            ],
          },
        ]}
      />,
    );

    fireEvent.click(buttonForIcon('menu'));
    expect(onRow).toHaveBeenCalledTimes(1);
    onRow.mockClear();
    expect(screen.queryByRole('button', { name: 'Hidden' })).not.toBeInTheDocument();
    fireEvent.mouseDown(screen.getByRole('button', { name: 'Keep open' }));
    fireEvent.click(screen.getByRole('button', { name: 'Keep open' }));
    expect(keepOpen).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
    expect(onRow).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: 'Close' })).not.toBeInTheDocument();

    fireEvent.click(buttonForIcon('menu'));
    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole('button', { name: 'Keep open' })).not.toBeInTheDocument();
  });

  it('removes the document mousedown handler when unmounted with a menu open', () => {
    const addEventListener = jest.spyOn(document, 'addEventListener');
    const removeEventListener = jest.spyOn(document, 'removeEventListener');

    try {
      const { unmount } = render(
        <ActionableList
          items={[
            {
              key: 'menu',
              label: 'With menu',
              subLabel: 'ready',
              menuItems: [{ label: 'Action', onClick: jest.fn() }],
            },
          ]}
        />,
      );

      fireEvent.click(buttonForIcon('menu'));
      const mousedownHandlers = addEventListener.mock.calls.filter(([event]) => event === 'mousedown');
      expect(mousedownHandlers).toHaveLength(1);
      const handler = mousedownHandlers[0][1];

      unmount();

      const removedMousedownHandlers = removeEventListener.mock.calls.filter(([event]) => event === 'mousedown');
      expect(removedMousedownHandlers).toEqual([['mousedown', handler]]);
    } finally {
      removeEventListener.mockRestore();
      addEventListener.mockRestore();
    }
  });
});
