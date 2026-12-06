// The open diagram's name in the toolbar: click to rename it in place, and whether its changes
// are saved, as the host reports it.
import { useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import type { Host, SaveState } from './host';
import { displayName, extensionOf, nameError } from './library';
import { TextInput } from './TextInput';
import { Tip } from './ui/Tooltip';

const SAVE_LABELS: Record<SaveState, [string, string]> = {
  saved: ['Saved', 'All changes are saved'],
  saving: ['Saving…', 'Saving your changes'],
  unsaved: ['Unsaved', 'Changes not saved yet'],
};

/** `locked`: the name cannot be changed meanwhile (while comparing versions). */
export function DocName({ host, locked = false }: { host: Host; locked?: boolean }) {
  const doc = useSyncExternalStore(host.subscribe, host.document);
  const [value, setValue] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  /** Set while the field is open, so a blur as it closes submits nothing. */
  const open = useRef(false);
  const busy = useRef(false);
  if (!doc) return null;
  const ext = extensionOf(doc.name);
  const name = displayName(doc.name);
  const [label, title] = SAVE_LABELS[doc.save];
  const status = <span className={`doc-save ${doc.save}`} title={title}>{label}</span>;

  if (value === null) {
    return (
      <>
        {doc.renamable ? (
          <Tip label={`${doc.name}: click to rename`}>
            <button className="doc-name" disabled={locked} onClick={() => { open.current = true; setValue(name); setError(null); }}>
              {name}<span className="doc-ext">{ext}</span>
            </button>
          </Tip>
        ) : (
          <strong className="doc-name" title="Save the diagram to name it">{doc.name}</strong>
        )}
        {status}
      </>
    );
  }

  const close = () => {
    open.current = false;
    setValue(null);
  };
  const submit = async (e?: FormEvent) => {
    e?.preventDefault();
    const next = value.trim();
    if (!open.current || busy.current) return;
    if (next === name) return close();
    const problem = nameError(next);
    if (problem) return setError(problem);
    busy.current = true;
    try {
      await host.renameDocument(next + ext);
      close();
    } catch (err) {
      setError(String(err));
    } finally {
      busy.current = false;
    }
  };
  return (
    <form className="doc-rename" onSubmit={submit}>
      <TextInput
        // Wide enough for the name as typed, within the toolbar's limits.
        style={{ width: `${Math.max(8, value.length + 2)}ch` }}
        value={value}
        aria-label="Diagram name"
        aria-invalid={!!error}
        aria-describedby={error ? 'doc-rename-error' : undefined}
        autoComplete="off"
        spellCheck={false}
        autoFocus
        onFocus={(e) => e.target.select()}
        onChange={(e) => { setValue(e.target.value); setError(null); }}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            close();
          }
        }}
        onBlur={() => void submit()}
      />
      <span className="doc-ext">{ext}</span>
      {error && <span id="doc-rename-error" className="doc-rename-error" role="alert">{error}</span>}
    </form>
  );
}
