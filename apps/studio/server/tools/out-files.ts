/**
 * Reading what a tool pack left in its output folder. The pack's container
 * wrote those files and the pack runs build code the user supplied (a
 * PlatformIO `extra_scripts`, a KiCad plugin), so nothing in the folder is
 * trusted: a `log.txt` that is a symlink to `/proc/self/environ` or a mounted
 * secret would otherwise be read with the worker's rights and land in the
 * stored build log. Every read here:
 *
 * - resolves the file's folder and requires it to be inside the output folder
 *   (a symlinked parent folder cannot lead elsewhere),
 * - opens the file itself with `O_NOFOLLOW` (a symlink is refused, not followed),
 * - requires a regular file (no FIFO that blocks, no device), and
 * - reads at most a stated number of bytes from the open descriptor.
 */

import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';

/** The pack's `log.txt`: a long build log is kept, its start dropped past this. */
export const MAX_TOOL_LOG_BYTES = 4 * 1024 * 1024;
/** The pack's `manifest.json`: a few KB in practice, even with many findings. */
export const MAX_TOOL_MANIFEST_BYTES = 4 * 1024 * 1024;

export type OutFileProblem = 'missing' | 'outside' | 'not-a-file' | 'too-large';

export class OutFileError extends Error {
  readonly problem: OutFileProblem;
  constructor(problem: OutFileProblem, message: string) {
    super(message);
    this.name = 'OutFileError';
    this.problem = problem;
  }
}

/**
 * The bytes of `rel` inside `outDir`, read safely (see above). Over `maxBytes`
 * it is refused, or with `tail` only its last `maxBytes` are returned.
 */
export function readOutFile(outDir: string, rel: string, maxBytes: number, options: { tail?: boolean } = {}): { bytes: Uint8Array; size: number; truncated: boolean } {
  const root = realpathSync(outDir);
  const path = join(outDir, rel);
  let folder: string;
  try {
    folder = realpathSync(dirname(path));
  } catch {
    throw new OutFileError('missing', `${rel} is missing`);
  }
  const inside = relative(root, folder);
  if (inside !== '' && (inside === '..' || inside.startsWith(`..${sep}`) || inside.startsWith(sep))) throw new OutFileError('outside', `${rel} is not inside the output folder`);
  let fd: number;
  try {
    fd = openSync(join(folder, rel.split('/').pop()!), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  } catch (error) {
    const code = (error as { code?: string }).code;
    if (code === 'ELOOP') throw new OutFileError('not-a-file', `${rel} is a symbolic link, not a file`);
    throw new OutFileError('missing', `${rel} is missing`);
  }
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile()) throw new OutFileError('not-a-file', `${rel} is not a file`);
    const size = stat.size;
    if (size > maxBytes && options.tail !== true) throw new OutFileError('too-large', `${rel} is ${Math.ceil(size / 1048576)} MB, over the ${Math.round(maxBytes / 1048576)} MB limit`);
    const length = Math.min(size, maxBytes);
    const bytes = new Uint8Array(length);
    let read = 0;
    while (read < length) {
      const n = readSync(fd, bytes, read, length - read, size - length + read);
      if (n === 0) break;
      read += n;
    }
    return { bytes: read === length ? bytes : bytes.subarray(0, read), size, truncated: size > length };
  } finally {
    closeSync(fd);
  }
}
