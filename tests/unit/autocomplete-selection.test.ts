import { describe, expect, it } from 'vitest';
import { createAutocompleteSelection } from '../../web/src/lib/autocomplete-selection';

function fixture() {
  const form = { contactId: 1, organizationId: 10 };
  const selection = createAutocompleteSelection(() => {
    form.contactId = 0;
    form.organizationId = 0;
  });
  const apply = (id: number) => {
    form.contactId = id;
    form.organizationId = id * 10;
  };
  return { form, selection, apply };
}

describe('editable entity selections', () => {
  it.each(['onInput', 'onClear'] as const)('%s invalidates every related ID', (event) => {
    const { form, selection } = fixture();
    selection.events[event]();
    expect(form).toEqual({ contactId: 0, organizationId: 0 });
  });

  it('replaces the old IDs only after the new contact resolves', async () => {
    const { form, selection, apply } = fixture();
    const pending = Promise.withResolvers<number>();
    const selecting = selection.resolve(() => pending.promise, apply);
    expect(form.contactId).toBe(0);
    pending.resolve(2);
    await selecting;
    expect(form).toEqual({ contactId: 2, organizationId: 20 });
  });

  it.each(['onInput', 'onClear'] as const)('ignores a late contact after %s', async (event) => {
    const { form, selection, apply } = fixture();
    const pending = Promise.withResolvers<number>();
    const selecting = selection.resolve(() => pending.promise, apply);
    selection.events[event]();
    pending.resolve(1);
    await selecting;
    expect(form.contactId).toBe(0);
  });

  it('keeps the latest selection when responses arrive out of order', async () => {
    const { form, selection, apply } = fixture();
    const pending = Promise.withResolvers<number>();
    const first = selection.resolve(() => pending.promise, apply);
    await selection.resolve(async () => 2, apply);
    pending.resolve(1);
    await first;
    expect(form).toEqual({ contactId: 2, organizationId: 20 });
  });

  it('preserves quick creation or reset against an earlier request', async () => {
    const { form, selection, apply } = fixture();
    const pending = Promise.withResolvers<number>();
    const selecting = selection.resolve(() => pending.promise, apply);
    selection.invalidate();
    apply(3);
    pending.resolve(1);
    await selecting;
    expect(form.contactId).toBe(3);
  });

  it('reports a load error without retaining the previous contact', async () => {
    const { form, selection, apply } = fixture();
    await expect(
      selection.resolve(async () => {
        throw new Error('load failed');
      }, apply),
    ).rejects.toThrow('load failed');
    expect(form).toEqual({ contactId: 0, organizationId: 0 });
  });
});
