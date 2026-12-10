/** Drive the Radix `Select` (ui/Select.tsx) from a jsdom test: open the trigger by its label, pick an option by name. */
import { fireEvent, screen } from '@testing-library/react';

// the pieces of the platform Radix pokes that jsdom lacks
Object.assign(Element.prototype, { hasPointerCapture: () => false, setPointerCapture: () => undefined, releasePointerCapture: () => undefined, scrollIntoView: () => undefined });

function open(trigger: HTMLElement): void {
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
}

export async function choose(label: string | HTMLElement, option: string | RegExp): Promise<void> {
  const trigger = typeof label === 'string' ? screen.getByRole('combobox', { name: label }) : label;
  open(trigger);
  fireEvent.click(await screen.findByRole('option', { name: option }));
}

/** the names of the options a select offers (opens it, reads the list, closes it) */
export async function optionNames(label: string): Promise<string[]> {
  const trigger = screen.getByRole('combobox', { name: label });
  open(trigger);
  const names = (await screen.findAllByRole('option')).map((o) => o.textContent ?? '');
  fireEvent.keyDown(trigger, { key: 'Escape' });
  return names;
}
