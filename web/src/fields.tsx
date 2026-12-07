import { Button } from '@base-ui/react/button';
import { Toolbar } from '@base-ui/react/toolbar';
import { createContext, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState, type ComponentProps, type KeyboardEvent, type ReactElement, type ReactNode } from 'react';
import { actionById, hintOf, isEnabled, labelOf, matchesKey, type Action, type ActionContext, type AppCommands } from './actions';
import type { Lookup } from './core';
import { CloseIcon, KindIcon } from './icons';
import type { Selection, SelectionTarget } from './interaction';
import type { ElementKind, ClassModel, Package } from './model';
import { ELEMENT_KINDS, plural, tail } from './names';
import { TextArea, TextInput } from './TextInput';
import type { Step } from './textEdits';
import { Checkbox, Switch } from './ui/Check';
import { Field, FieldControl } from './ui/Field';
import { Select, type SelectOption } from './ui/Select';
import { Tip } from './ui/Tooltip';

/** The app's commands, for the fields below (provided by the inspector). */
export const FieldApp = createContext<AppCommands | null>(null);

function useFieldApp(): AppCommands {
  const app = useContext(FieldApp);
  if (!app) throw new Error('FieldApp missing');
  return app;
}

interface CommitOptions {
  /** The text the diagram holds now. */
  value: string;
  /** The edit that writes `text`. */
  steps(text: string): Step[];
  /** What to select once `text` is written (when the edit gives the element a new id): asked
   *  after the edit ran. */
  select?(text: string): Selection;
  /** After Enter wrote the change (or there was none). */
  onEnter?(): void;
}

/** How a field takes its text: one line, one line wrapped in a growing field, or several lines. */
type CommitMode = 'line' | 'wrap' | 'lines';

/**
 * A field that edits one value of the diagram in place: the change is written when the field
 * loses focus or on Enter (⌘↵ in a multi-line field), as one undoable edit. Escape drops the
 * change. While it holds no change, ⌘Z and ⇧⌘Z undo and redo the diagram, as on the canvas.
 * A change the core refuses stays in the field with the reason under it.
 */
function useCommit<E extends HTMLInputElement | HTMLTextAreaElement>(
  { value, steps, select, onEnter }: CommitOptions,
  mode: CommitMode,
  /** The caller's keys, run first; preventing the default skips the field's own. */
  before?: (e: KeyboardEvent<E>) => void,
) {
  const app = useFieldApp();
  // The change, with the value it started from: once the diagram's value changes under it (an
  // undo, an edit in the source, another member in this row), the change no longer applies.
  const [edit, setEdit] = useState<{ base: string; text: string } | null>(null);
  const [refused, setRefused] = useState<string | null>(null);
  const draft = edit && edit.base === value ? edit.text : null;
  const dirty = draft !== null && draft !== value;
  // A dry run per keystroke, not per render.
  const error = useMemo(() => (dirty ? app.check(steps(draft)) : null), [dirty, draft, value]); // eslint-disable-line react-hooks/exhaustive-deps

  /** Writes the change, if any; true when the field holds no change afterwards. */
  const save = (): boolean => {
    if (dirty) {
      if (error) return false;
      const why = app.commit(steps(draft), select && (() => select(draft)));
      setRefused(why);
      if (why) return false;
    }
    setEdit(null);
    return true;
  };

  const onKeyDown = (e: KeyboardEvent<E>) => {
    before?.(e);
    if (e.defaultPrevented) return;
    if (e.key === 'Escape') {
      if (dirty) {
        e.preventDefault();
        setEdit(null);
      } else {
        e.currentTarget.blur();
      }
    } else if (e.key === 'Enter' && !e.nativeEvent.isComposing && (mode !== 'lines' || e.metaKey || e.ctrlKey)) {
      e.preventDefault();
      if (save()) onEnter?.();
    } else if (!dirty) {
      const undo = matchesKey(e.nativeEvent, 'Mod+Z');
      if (undo || matchesKey(e.nativeEvent, 'Shift+Mod+Z') || matchesKey(e.nativeEvent, 'Mod+Y')) {
        e.preventDefault();
        if (undo) app.undo();
        else app.redo();
      }
    }
  };

  return {
    /** Why the change is refused, if it is. */
    error: error ?? (dirty ? refused : null),
    props: {
      value: draft ?? value,
      onChange: (e: { target: { value: string } }) => {
        setRefused(null);
        // A wrapped line stays one line: breaks typed or pasted become spaces.
        setEdit({ base: value, text: mode === 'wrap' ? e.target.value.replace(/\r?\n/g, ' ') : e.target.value });
      },
      onKeyDown,
      onBlur: () => void save(),
    },
  };
}

/** A one-line field written to the diagram on blur or Enter (see useCommit). `onKeyDown` runs
 *  first; preventing the default skips the field's own keys. */
export function CommitInput({ value, steps, select, onEnter, onKeyDown, ...rest }: Omit<ComponentProps<'input'>, 'value' | 'onChange' | 'select'> & CommitOptions) {
  const { error, props } = useCommit<HTMLInputElement>({ value, steps, select, onEnter }, 'line', onKeyDown);
  return <Committed control={<TextInput />} error={error} {...rest} {...props} />;
}

/** `control` (a TextInput or TextArea) taking `props`, with the reason under it when `error`. */
function Committed({ control, error, ...props }: { control: ReactElement; error: string | null } & Record<string, unknown>) {
  return (
    <Field error={error}>
      <FieldControl {...props} render={control} />
    </Field>
  );
}

export const FIELD_SIZING = CSS.supports('field-sizing', 'content');

/** Fits a textarea's height to its text, in browsers without `field-sizing: content`. */
export function fitHeight(el: HTMLTextAreaElement) {
  el.style.height = 'auto';
  el.style.height = `${el.scrollHeight + el.offsetHeight - el.clientHeight}px`;
}

/** A one-line value in a soft-wrapping field that grows with its text, so long values stay
 *  readable in a narrow column. Keys as in CommitInput. */
export function CommitWrapInput({ value, steps, select, onEnter, onKeyDown, ...rest }: Omit<ComponentProps<'textarea'>, 'value' | 'onChange' | 'select'> & CommitOptions) {
  const { error, props } = useCommit<HTMLTextAreaElement>({ value, steps, select, onEnter }, 'wrap', onKeyDown);
  const ref = useRef<HTMLTextAreaElement>(null);
  useLayoutEffect(() => {
    if (!FIELD_SIZING && ref.current) fitHeight(ref.current);
  }, [props.value]);
  useEffect(() => {
    const el = ref.current;
    if (FIELD_SIZING || !el) return;
    // Refit on a new width only: the fit itself changes the height.
    let width = el.clientWidth;
    const observer = new ResizeObserver(() => {
      if (el.clientWidth === width) return;
      width = el.clientWidth;
      fitHeight(el);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return <Committed control={<TextArea rows={1} />} error={error} ref={ref} {...rest} {...props} />;
}

/** A multi-line field written to the diagram on blur or ⌘↵ (see useCommit). */
export function CommitTextArea({ value, steps, select, ...rest }: Omit<ComponentProps<'textarea'>, 'value' | 'onChange' | 'select'> & CommitOptions) {
  const { error, props } = useCommit<HTMLTextAreaElement>({ value, steps, select }, 'lines');
  return <Committed control={<TextArea />} error={error} {...rest} {...props} />;
}

/** Optional parts of an editor: hidden until they have a value (in `values`, read on the first
 *  render) or the user adds them. */
export function useSections<K extends string>(values: Record<K, unknown>) {
  const [open, setOpen] = useState(() => new Set((Object.keys(values) as K[]).filter((k) => values[k])));
  const focus = useRef<K | null>(null);
  useLayoutEffect(() => {
    if (!focus.current) return;
    const k = focus.current;
    document.querySelector<HTMLElement>(`:is(input, select, textarea)[data-section="${k}"], [data-section="${k}"] :is(input, select, textarea)`)?.focus();
    focus.current = null;
  });
  return {
    has: (k: K) => open.has(k),
    show: (k: K) => {
      focus.current = k;
      setOpen((s) => new Set(s).add(k));
    },
    hide: (k: K) =>
      setOpen((s) => {
        const next = new Set(s);
        next.delete(k);
        return next;
      }),
  };
}

/** "+ Label  + Cardinalities" buttons for the optional parts not shown yet. */
export function AddOptions<K extends string>({ options, sections }: {
  options: [K, string][];
  sections: { has(k: K): boolean; show(k: K): void };
}) {
  const hidden = options.filter(([k]) => !sections.has(k));
  if (!hidden.length) return null;
  return (
    <div className="add-options">
      {hidden.map(([k, label]) => (
        <button key={k} type="button" onClick={() => sections.show(k)}>+ {label}</button>
      ))}
    </div>
  );
}

/** One optional field with its label and a remove button that clears and hides it. */
export function Section({ name, label, htmlFor, onRemove, children }: {
  name: string;
  label: string;
  htmlFor?: string;
  onRemove(): void;
  children: ReactNode;
}) {
  return (
    <div className="field section" data-section={name}>
      <div className="section-head">
        <label htmlFor={htmlFor}>{label}</label>
        <Tip label="Remove"><button type="button" className="section-remove" aria-label={`Remove ${label.toLowerCase()}`} onClick={onRemove}><CloseIcon size={12} /></button></Tip>
      </div>
      {children}
    </div>
  );
}

export function PackageOptions({ packages }: { packages: Package[] }) {
  return (
    <>
      <option value="">(diagram root)</option>
      {[...packages].sort((a, b) => a.id.localeCompare(b.id)).map((p) => <option key={p.id} value={p.id}>{p.id}</option>)}
    </>
  );
}

export interface RefItem {
  name: string;
  result: Lookup;
  /** Kind offered when creating it (an implemented type is most likely an interface). */
  defaultKind: ElementKind;
}

/** Type names that do not resolve to one element: ambiguous ones say how to fix them, missing
 *  ones offer to create the type. */
export function TypeRefs({ items, onCreate, packages, defaultPkg, quiet }: {
  items: RefItem[];
  /** Collapse into one muted line (for mentions that are fine to leave unresolved). */
  quiet?: boolean;
  /** Creates the missing type `name`. */
  onCreate(name: string, kind: ElementKind, pkg: string | null): void;
  packages: Package[];
  defaultPkg: string | null;
}) {
  const problems = items.filter((i) => i.result.status !== 'found');
  if (!problems.length) return null;
  const list = (
    <ul className="refs">
      {problems.map(({ name, result, defaultKind }) => result.status === 'ambiguous' ? (
        <li key={name} className="ref warn">
          <span role="img" aria-label="Warning">⚠</span> <code>{name}</code> matches {result.ids.map(tail).join(' and ')}; write the full name (for example <code>{result.ids[0]}</code>).
        </li>
      ) : (
        <MissingRef key={name} name={name} defaultKind={defaultKind} defaultPkg={defaultPkg} packages={packages} onCreate={onCreate} />
      ))}
    </ul>
  );
  if (!quiet) return list;
  return (
    <details className="refs-quiet">
      <summary>
        {plural(problems.length, 'type')} not in the diagram: {problems.map((p) => p.name).join(', ')}
      </summary>
      {list}
    </details>
  );
}

function MissingRef({ name, defaultKind, defaultPkg, packages, onCreate }: {
  name: string;
  defaultKind: ElementKind;
  defaultPkg: string | null;
  packages: Package[];
  onCreate(name: string, kind: ElementKind, pkg: string | null): void;
}) {
  const [kind, setKind] = useState(defaultKind);
  const [pkg, setPkg] = useState(defaultPkg);
  return (
    <li className="ref missing">
      <span><code>{name}</code> is not in the diagram.</span>
      <span className="ref-create">
        <Select aria-label={`Kind of ${name}`} value={kind} options={KIND_OPTIONS} onChange={setKind} />
        in
        <select aria-label={`Package of ${name}`} value={pkg ?? ''} onChange={(e) => setPkg(e.target.value || null)}>
          <PackageOptions packages={packages} />
        </select>
        <button type="button" onClick={() => onCreate(name, kind, pkg)}>Create {name}</button>
      </span>
    </li>
  );
}

/** Names as chips: Enter or comma adds, ⌫ on an empty field removes the last one. */
export function ChipInput({ id, values, onChange, suggestions, placeholder }: {
  id: string;
  values: string[];
  onChange(values: string[]): void;
  suggestions: string[];
  placeholder?: string;
}) {
  const [text, setText] = useState('');
  const add = () => {
    const v = text.trim();
    if (v && !values.includes(v)) onChange([...values, v]);
    setText('');
  };
  return (
    <div className="chips">
      {values.map((v) => (
        <span key={v} className="chip mono" title={v}>
          <span>{v}</span>
          <button type="button" aria-label={`Remove ${v}`} onClick={() => onChange(values.filter((x) => x !== v))}><CloseIcon size={12} /></button>
        </span>
      ))}
      <TextInput
        id={id}
        className="mono"
        list={`${id}-list`}
        value={text}
        placeholder={values.length ? '' : placeholder}
        spellCheck={false}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={(e) => {
          if ((e.key === 'Enter' || e.key === ',') && text.trim()) {
            e.preventDefault();
            add();
          } else if (e.key === 'Backspace' && !text && values.length) {
            onChange(values.slice(0, -1));
          }
        }}
        onBlur={add}
      />
      <datalist id={`${id}-list`}>
        {suggestions.filter((s) => !values.includes(s)).map((s) => <option key={s} value={s} />)}
      </datalist>
    </div>
  );
}

const KIND_OPTIONS: SelectOption<ElementKind>[] = ELEMENT_KINDS.map(([value, label]) => ({ value, label, icon: <KindIcon kind={value} size={18} /> }));

/** An element kind, picked from a list of every kind; the button shows the kind's icon only. */
export function KindPicker({ value, onChange }: { value: ElementKind; onChange(kind: ElementKind): void }) {
  return <Select value={value} options={KIND_OPTIONS} iconOnly="Kind" onChange={onChange} />;
}

/** A button running a registry action, as its menu item would: disabled when it does not apply,
 *  its key in the tooltip. `label` overrides the action's own (a shorter one in a toolbar);
 *  `children`, when given, are drawn in its place and `label` names the button. An action with a
 *  state stays pressed while it holds, and readable then even where it changes nothing. */
export function ActionButton({ action: a, context, label = labelOf(a, context), toolbar, children }: {
  action: Action;
  context: ActionContext;
  label?: string;
  /** In a `Toolbar.Root`: an item of its roving focus, which stays focusable when disabled. */
  toolbar?: boolean;
  children?: ReactNode;
}) {
  const hint = hintOf(a);
  const pressed = a.checked?.(context);
  const enabled = isEnabled(a, context);
  const blocked = a.blocked?.(context);
  const disabled = !pressed && !enabled;
  // Blocked, it stays focusable (Base UI sets `aria-disabled` instead of `disabled`) so that its
  // tooltip can say why; a toolbar's disabled buttons stay focusable for its arrow keys anyway.
  const Root = toolbar ? Toolbar.Button : Button;
  return (
    <Tip label={blocked ?? (hint && label)} hint={blocked ? undefined : hint}>
      <Root
        className={a.danger ? 'danger' : pressed ? 'active' : undefined}
        aria-pressed={pressed}
        aria-label={children === undefined ? undefined : label}
        disabled={disabled}
        focusableWhenDisabled={toolbar || !!blocked}
        onClick={() => { if (enabled) a.run(context); }}
      >
        {children ?? label}
      </Root>
    </Tip>
  );
}

/** A check box (or a switch, `toggle`) running a registry action that has a state: checked while
 *  it holds, disabled with the reason as its tooltip where it cannot run, its key beside it. */
export function ActionCheck({ action: a, context, label = labelOf(a, context), toggle }: { action: Action; context: ActionContext; label?: string; toggle?: boolean }) {
  const hint = hintOf(a);
  const Control = toggle ? Switch : Checkbox;
  const control = <Control checked={!!a.checked?.(context)} disabled={!isEnabled(a, context)} onChange={() => a.run(context)} />;
  // A switch after its label, a check box before it.
  return (
    <Tip label={a.blocked?.(context)}>
      <label className={toggle ? 'switch' : 'check'}>
        {!toggle && control}
        {label}
        {toggle && control}
        {hint && <kbd aria-hidden>{hint}</kbd>}
      </label>
    </Tip>
  );
}

/** Buttons for registry actions, by id. */
export function ActionButtons({ ids, context }: { ids: string[]; context: ActionContext }) {
  return (
    <div className="inspector-actions">
      {ids.map((id) => <ActionButton key={id} action={actionById(id)} context={context} />)}
    </div>
  );
}

export interface FieldsProps {
  context: ActionContext & { model: ClassModel };
  getText(): string;
}

/** Edits whose refusal shows in the inspector, under the control that asked for them. */
export function useApply() {
  const app = useFieldApp();
  const [error, setError] = useState<string | null>(null);
  /** Whether the core accepts `steps` (a dry run, for controls that then run an app command). */
  const allowed = (steps: Step[]) => {
    const why = app.check(steps);
    setError(why);
    return !why;
  };
  /** Writes `steps`; false when refused. */
  const apply = (steps: Step[], select?: SelectionTarget) => {
    const why = app.commit(steps, select);
    setError(why);
    return !why;
  };
  const message = error && <p className="field-error" role="alert">{error}</p>;
  return { app, allowed, apply, message };
}
