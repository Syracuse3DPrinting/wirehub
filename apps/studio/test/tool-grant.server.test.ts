/** A `tools:run` token starts tool-stage runs and nothing else (docs/mcp.md); `run_tool` sends each stage to its route. */

import { describe, expect, it } from 'vitest';

import { isToolRun, narrowGrantAllows, TOOLS_SCOPE } from '../server/auth/tool-grant.ts';
import { scopeFor } from '../server/auth/tokens.ts';
import { TOOL_STAGES, toolStageRoute } from '../server/mcp/tools.ts';

describe('tool-run grant', () => {
  it('allows the five tool-stage runs and cancelling a job', () => {
    for (const p of ['/api/tool-outputs/pcbas/b1', '/api/enclosures/s1/generate', '/api/firmware/fw1/compile', '/api/print/mechanicals/m1', '/api/devices/d1/exports', '/api/jobs/0190a000-0000-7000-8000-000000000000/cancel']) {
      expect(isToolRun('POST', p), p).toBe(true);
      expect(narrowGrantAllows(['read', TOOLS_SCOPE], 'POST', p), p).toBe(true);
    }
  });

  it('refuses catalog writes, deletes, releases, settings, packs and draft edits', () => {
    for (const [m, p] of [
      ['PUT', '/api/designs/d1'], ['POST', '/api/designs'], ['DELETE', '/api/designs/d1'], ['POST', '/api/designs/d1/versions'],
      ['PUT', '/api/definitions/pcbas/b1'], ['PUT', '/api/settings'], ['POST', '/api/packs/install'], ['POST', '/api/batch'], ['POST', '/api/jobs'],
      ['PUT', '/api/firmware'], ['POST', '/api/firmware/fw1/source'], ['PUT', '/api/print/profiles'], ['POST', '/api/print/mechanicals/m1/files'],
      ['DELETE', '/api/print/mechanicals/m1/files/a1'], ['POST', '/api/print/mechanicals/m1/variants'], ['POST', '/api/print/slicers/orcaslicer/profiles'],
      ['DELETE', '/api/tool-outputs/pcbas/b1'], ['PUT', '/api/enclosures/s1/generate'],
    ] as const) {
      expect(scopeFor(m, p), `${m} ${p}`).not.toBe('read');
      expect(narrowGrantAllows(['read', TOOLS_SCOPE], m, p), `${m} ${p}`).toBe(false);
    }
  });

  it('adds to a draft-work grant without widening it', () => {
    expect(narrowGrantAllows(['read', 'drafts:write', TOOLS_SCOPE], 'PUT', '/api/designs/d1')).toBe(true);
    expect(narrowGrantAllows(['read', 'drafts:write', TOOLS_SCOPE], 'POST', '/api/enclosures/s1/generate')).toBe(true);
    expect(narrowGrantAllows(['read', 'drafts:write'], 'POST', '/api/enclosures/s1/generate')).toBe(false);
    expect(narrowGrantAllows(['read', 'drafts:write', TOOLS_SCOPE], 'DELETE', '/api/designs/d1')).toBe(false);
  });
});

describe('run_tool stages', () => {
  it('maps every stage to a route a tool-run grant may start', () => {
    const runs = Object.fromEntries(TOOL_STAGES.map((s) => [s, toolStageRoute(s, 'x1').run]));
    expect(runs).toEqual({
      'board-outputs': '/api/tool-outputs/pcbas/x1',
      enclosure: '/api/enclosures/x1/generate',
      firmware: '/api/firmware/x1/compile',
      slice: '/api/print/mechanicals/x1',
      'device-export': '/api/devices/x1/exports',
    });
    for (const s of TOOL_STAGES) {
      expect(isToolRun('POST', toolStageRoute(s, 'x1').run), s).toBe(true);
      expect(scopeFor('GET', toolStageRoute(s, 'x1').outputs), s).toBe('read');
    }
  });
});
