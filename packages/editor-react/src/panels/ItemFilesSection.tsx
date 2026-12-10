/**
 * An item's files (`ItemFile`, `itemFiles`): datasheets, drawings, firmware images, by content
 * address. Attach uploads through the host and saves the record with the file added; Remove saves
 * it without (the stored file stays, other records may name it).
 */

import { IconFileText, IconPaperclip, IconX } from '@tabler/icons-react';
import { useRef, useState, type JSX } from 'react';

import { itemFiles, type ItemFile, type VendorDoc } from '@wirehub/model';

import type { Outcome } from '../persistence.ts';
import { Button, IconButton } from '../ui/Button.tsx';
import { Section } from '../ui/Section.tsx';

/** How the host stores a file's bytes and names where it opens. */
export interface ItemFilesAdapter {
  /** store the bytes; the answer is the file entry to add (asset, label, role) */
  upload(file: File, role: string): Promise<Outcome<ItemFile>>;
  href(asset: string): string;
}

export interface ItemFilesSectionProps {
  record: { files?: ItemFile[]; vendorDocs?: VendorDoc[] };
  adapter?: ItemFilesAdapter;
  /** the role a new file gets (the item type's `files.role`) */
  role: string;
  readOnly: boolean;
  /** save the record with these files */
  onSave: (files: ItemFile[]) => Promise<void>;
}

export function ItemFilesSection(props: ItemFilesSectionProps): JSX.Element {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | undefined>(undefined);
  const files = itemFiles(props.record);
  const own = props.record.files ?? [];
  const attach = async (file: File): Promise<void> => {
    if (props.adapter === undefined) return;
    setBusy(true);
    setProblem(undefined);
    try {
      const stored = await props.adapter.upload(file, props.role);
      if (!stored.ok) return setProblem(stored.message);
      if (own.some((f) => f.asset === stored.value.asset)) return setProblem('That file is already attached.');
      await props.onSave([...own, stored.value]);
    } finally {
      setBusy(false);
    }
  };
  const canEdit = !props.readOnly && props.adapter !== undefined;
  return (
    <Section
      id="item-files"
      title="Files"
      summary={files.length}
      testId="item-files"
      {...(canEdit
        ? {
            actions: (
              <>
                <input ref={input} type="file" hidden aria-label="File to attach" onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ''; if (f !== undefined) void attach(f); }} />
                <Button size="sm" icon={<IconPaperclip size={14} aria-hidden />} loading={busy} onClick={() => input.current?.click()}>
                  Attach file
                </Button>
              </>
            ),
          }
        : {})}
    >
      {files.length === 0 && problem === undefined ? null : (
        <>
          <ul className="cs-wb-docs">
            {files.map((f) => (
              <li key={f.asset}>
                <IconFileText size={14} stroke={1.75} aria-hidden="true" />
                {props.adapter === undefined ? <span>{f.label}</span> : <a href={props.adapter.href(f.asset)} target="_blank" rel="noopener noreferrer" title={f.src}>{f.label}</a>}
                <span className="cs-chip" title="The file's role">{f.role}</span>
                {canEdit && own.some((o) => o.asset === f.asset) ? (
                  <IconButton size="sm" label={`Remove ${f.label}`} icon={<IconX size={14} />} disabled={busy} onClick={() => void props.onSave(own.filter((o) => o.asset !== f.asset))} />
                ) : null}
              </li>
            ))}
          </ul>
          {problem === undefined ? null : <p className="cs-field-bad" role="status">{problem}</p>}
        </>
      )}
    </Section>
  );
}
