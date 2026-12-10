import { describe, expect, it } from 'vitest';

import { rebaseDraft } from '../src/server-draft.tsx';

// A Settings form's draft meets a refetched server value: typed fields must survive it (review C5).
describe('rebaseDraft', () => {
  const base = { org: 'Shop', web: '', rules: { derate: '0.8', drop: '' } };

  it('keeps a half-typed field and takes what changed elsewhere in the fields left alone', () => {
    const mine = { ...base, org: 'Sho' };
    const theirs = { ...base, web: 'example.org', rules: { derate: '0.7', drop: '' } };
    expect(rebaseDraft(base, mine, theirs)).toEqual({ value: { org: 'Sho', web: 'example.org', rules: { derate: '0.7', drop: '' } }, conflict: false });
  });

  it('flags a field changed on both sides, keeping mine unless the server is preferred (after our own save)', () => {
    const mine = { ...base, rules: { derate: '0.9', drop: '' } };
    const theirs = { ...base, rules: { derate: '0.7', drop: '' } };
    expect(rebaseDraft(base, mine, theirs)).toEqual({ value: mine, conflict: true });
    expect(rebaseDraft(base, mine, theirs, 'theirs')).toEqual({ value: theirs, conflict: false });
  });
});
