import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { floatingPosition } from './floating';
import { Menu } from './Menu';

describe('floatingPosition', () => {
  const viewport = { width: 400, height: 800 };
  const popup = { width: 220, height: 300 };

  it('opens below when there is room', () => {
    const pos = floatingPosition({ top: 100, bottom: 130, left: 20, right: 60 }, viewport, popup, 'left');
    expect(pos).toMatchObject({ placement: 'below', top: 134, left: 20 });
  });

  it('flips above near the bottom edge and limits the height to the space there', () => {
    const pos = floatingPosition({ top: 700, bottom: 730, left: 20, right: 60 }, viewport, popup, 'left');
    expect(pos.placement).toBe('above');
    expect(pos.bottom).toBe(800 - 700 + 4);
    expect(pos.maxHeight).toBe(700 - 4 - 8);
  });

  it('keeps right-aligned popups inside the viewport', () => {
    const pos = floatingPosition({ top: 100, bottom: 130, left: 5, right: 40 }, viewport, popup, 'right');
    expect(pos.left).toBe(8);
  });
});

describe('Menu in a scroll container', () => {
  it('renders outside the clipping container, so every entry stays reachable', async () => {
    render(
      <div data-testid="carousel" style={{ overflowX: 'auto', height: 60 }}>
        <Menu
          items={Array.from({ length: 8 }, (_, i) => ({ label: `Tag ${i + 1}`, onSelect: () => undefined }))}
          trigger={({ toggle, triggerProps }) => (
            <button onClick={toggle} {...triggerProps}>
              Hinzufügen
            </button>
          )}
        />
      </div>,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Hinzufügen' }));
    const menu = screen.getByRole('menu');
    expect(screen.getByTestId('carousel').contains(menu)).toBe(false);
    expect(menu.parentElement).toBe(document.body);
    expect(screen.getAllByRole('menuitem')).toHaveLength(8);
    expect(screen.getByRole('button', { name: 'Hinzufügen' })).toHaveAttribute('aria-expanded', 'true');
  });
});
