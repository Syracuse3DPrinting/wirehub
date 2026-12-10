// @vitest-environment jsdom
/**
 * "Vendor documents" on a record page (a board, a shell): each linked PDF by name, opened
 * in-app from the asset store, with its source note; nothing when the record links none.
 */

import type { VendorDoc } from '@wirehub/model';
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';

import { VendorDocsBlock } from '../src/panels/RecordOverview.tsx';

afterEach(cleanup);

const docs: VendorDoc[] = [{ asset: 'a'.repeat(64), label: 'Drawing Rev A (bracket.pdf)', src: 'example-cad bracket Rev A' }];

describe('VendorDocsBlock', () => {
  it('lists each document with an in-app link and its source note', () => {
    render(<VendorDocsBlock docs={docs} href={(id) => `/api/assets/${id}`} />);
    const link = screen.getByRole('link', { name: 'Drawing Rev A (bracket.pdf)' });
    expect(link.getAttribute('href')).toBe(`/api/assets/${'a'.repeat(64)}`);
    expect(link.getAttribute('target')).toBe('_blank');
    expect(screen.getByTestId('vendor-docs').textContent).toContain('example-cad bracket Rev A');
  });

  it('names the document without a link when the host cannot open files', () => {
    render(<VendorDocsBlock docs={docs} />);
    expect(screen.queryByRole('link')).toBeNull();
    expect(screen.getByText('Drawing Rev A (bracket.pdf)')).toBeTruthy();
  });

  it('renders nothing when the record links no documents', () => {
    const { container } = render(<VendorDocsBlock docs={[]} />);
    expect(container.innerHTML).toBe('');
  });
});
