/** Shared contract for editable labels backed by entity IDs. */
export function createAutocompleteSelection(clearSelection: () => void) {
  let revision = 0;

  function invalidate() {
    revision += 1;
    clearSelection();
  }

  async function resolve<T>(load: () => Promise<T>, apply: (value: T) => void): Promise<void> {
    invalidate();
    const currentRevision = revision;
    const value = await load();
    // Typing, clearing, picking again or quick creation supersedes this selection.
    if (revision === currentRevision) apply(value);
  }

  return { events: { onInput: invalidate, onClear: invalidate }, invalidate, resolve };
}
