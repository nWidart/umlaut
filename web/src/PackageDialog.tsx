import { useId, useMemo, useRef, useState } from 'react';
import * as core from './core';
import { EditorDialog, PackageOptions, join, shortName, useSections } from './EditorDialog';
import type { Model } from './model';
import { sequence, type Step } from './textEdits';
import { TextInput } from './TextInput';

export type PackageDialogRequest =
  /** `classes`: declared elements to move into the new package. `anchor` places an empty one. */
  | { mode: 'create'; parent: string | null; classes: string[]; anchor: [number, number] | null }
  | { mode: 'edit'; id: string };

interface Props {
  request: PackageDialogRequest;
  model: Model;
  getText(): string;
  /** Applies the steps as one undoable edit; false keeps the dialog open. */
  onSave(steps: Step[], selectId: string): boolean;
  onClose(): void;
}

const NAME = /^[\p{L}_$][\p{L}\p{N}_$]*$/u;
const PREVIEW_LINES = 14;

/** `id` is `pkg` itself or inside it. */
export const within = (id: string, pkg: string) => id === pkg || id.startsWith(`${pkg}.`);

/** A package's or element's parent package, or null at the diagram root. */
export const parentOf = (id: string) => (id.includes('.') ? id.slice(0, id.lastIndexOf('.')) : null);

/** Deepest package containing every one of `packages` (null = root). */
export function commonPackage(packages: (string | null)[]): string | null {
  if (!packages.length || packages.some((p) => p === null)) return null;
  let common = packages[0]!.split('.');
  for (const p of packages) {
    const segs = p!.split('.');
    let i = 0;
    while (i < common.length && i < segs.length && common[i] === segs[i]) i++;
    common = common.slice(0, i);
  }
  return common.length ? common.join('.') : null;
}

/** Modal editor for a package: name and parent, validated by a dry run through the core. */
export function PackageDialog({ request, model: liveModel, getText, onSave, onClose }: Props) {
  // The diagram as it was when the dialog opened (saving changes the live model first).
  const [model] = useState(liveModel);
  const fieldId = useId();
  const nameInput = useRef<HTMLInputElement>(null);
  const initial = useMemo(() => {
    if (request.mode === 'edit') return { name: shortName(request.id), parent: parentOf(request.id) };
    const taken = (n: string) => model.packages.some((p) => p.id === join(request.parent, n)) || model.elements.some((e) => e.id === join(request.parent, n));
    let name = 'newpackage';
    for (let i = 2; taken(name); i++) name = `newpackage${i}`;
    return { name, parent: request.parent };
  }, [request, model]);
  const [name, setName] = useState(initial.name);
  const [parent, setParent] = useState(initial.parent);
  const sections = useSections<'parent'>([]);

  const finalId = join(parent, name);
  const nameValid = NAME.test(name);
  const editing = request.mode === 'edit' ? request.id : null;
  const contents = useMemo(() => {
    if (!editing) return null;
    const classes = model.elements.filter((e) => e.package && within(e.package, editing)).length;
    const packages = model.packages.filter((p) => p.id !== editing && within(p.id, editing)).length;
    return { classes, packages };
  }, [model, editing]);
  // A package cannot move into itself or anything inside it.
  const parents = useMemo(() => model.packages.filter((p) => !editing || !within(p.id, editing)), [model, editing]);

  const steps = useMemo((): Step[] => {
    if (request.mode === 'create') {
      const id = finalId;
      return [
        (t) => core.addPackage(t, parent, name, request.classes.length ? undefined : request.anchor ?? undefined),
        ...request.classes.map((c): Step => (t) => core.moveElement(t, c, id)),
      ];
    }
    const out: Step[] = [];
    let id = request.id;
    if (name !== shortName(id)) {
      const from = id;
      out.push((t) => core.renamePackage(t, from, name));
      id = join(parentOf(id), name);
    }
    if (parent !== parentOf(request.id)) {
      const from = id;
      out.push((t) => core.movePackage(t, from, parent));
    }
    return out;
  }, [request, name, parent, finalId]);

  // Dry run: the package's statement as saving would write it, or why it would be refused.
  const dryRun = useMemo(() => {
    if (!nameValid) return { error: null, preview: '' };
    try {
      const { text } = sequence(getText(), steps);
      const pkg = core.parse(text).packages.find((p) => p.id === finalId);
      const lines = pkg ? text.slice(pkg.range.start, pkg.range.end).split('\n') : [];
      const preview = lines.length > PREVIEW_LINES ? [...lines.slice(0, PREVIEW_LINES), '…'].join('\n') : lines.join('\n');
      return { error: null, preview };
    } catch (e) {
      return { error: e instanceof Error ? e.message : String(e), preview: '' };
    }
  }, [steps, getText, finalId, nameValid]);

  const dirty = name !== initial.name || parent !== initial.parent;
  const classes = request.mode === 'create' ? request.classes : [];
  const title = request.mode === 'create'
    ? classes.length ? `New package with ${classes.length} class${classes.length === 1 ? '' : 'es'}` : 'New package'
    : `Edit package ${shortName(request.id)}`;
  const summary = contents && (contents.classes || contents.packages)
    ? [contents.classes && `${contents.classes} class${contents.classes === 1 ? '' : 'es'}`, contents.packages && `${contents.packages} package${contents.packages === 1 ? '' : 's'}`]
      .filter(Boolean).join(', ')
    : 'empty';

  return (
    <EditorDialog
      title={title}
      note={request.mode === 'edit' && <span className="muted">{summary}</span>}
      dirty={dirty}
      canSave={nameValid && !dryRun.error && (dirty || request.mode === 'create')}
      error={dryRun.error}
      preview={dryRun.preview}
      saveLabel={request.mode === 'create' ? 'Create' : 'Save'}
      onSave={() => onSave(steps, finalId)}
      onClose={onClose}
      initialFocus={nameInput}
      selectInitial={request.mode === 'create'}
      className="package-dialog"
    >
      <div className="field">
        <label htmlFor={`${fieldId}-name`}>Name</label>
        <TextInput
          id={`${fieldId}-name`}
          ref={nameInput}
          className="mono"
          value={name}
          required
          pattern="[\p{L}_$][\p{L}\p{N}_$]*"
          spellCheck={false}
          aria-describedby={nameValid ? undefined : `${fieldId}-name-error`}
          aria-invalid={!nameValid}
          onChange={(e) => setName(e.target.value.trim())}
        />
        <p id={`${fieldId}-name-error`} className="field-error">
          One name segment: letters, digits, <code>_</code> or <code>$</code>, not starting with a digit.
        </p>
        <div className="context-line">
          {sections.has('parent') ? (
            <select aria-label="Parent package" data-section="parent" value={parent ?? ''} onChange={(e) => setParent(e.target.value || null)}>
              <PackageOptions packages={parents} />
            </select>
          ) : (
            <>
              in <code>{parent ?? '(diagram root)'}</code>
              <button type="button" className="link" onClick={() => sections.show('parent')}>change</button>
            </>
          )}
        </div>
      </div>
      {classes.length > 0 && (
        <div className="field">
          <span className="label">Moves into it</span>
          <ul className="moved-classes">
            {classes.map((c) => <li key={c}><code>{shortName(c)}</code> <span className="muted">from {parentOf(c) ?? '(diagram root)'}</span></li>)}
          </ul>
        </div>
      )}
    </EditorDialog>
  );
}
