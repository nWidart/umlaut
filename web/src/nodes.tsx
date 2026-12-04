import { useMemo, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent } from 'react';
import { Handle, NodeToolbar, Position, type Node, type NodeProps } from '@xyflow/react';
import * as core from './core';
import type { Element, Package } from './model';
import { compartmentHeight, elementSize, italicName, lineCounts, moreText, shownCompartments, stereoText } from './geometry';
import { FolderIcon, KIND_LABELS, KindIcon, kindColor } from './icons';
import { InlineName, useNaming } from './InlineName';
import { useInteraction, type InlineTarget, type Selection } from './interaction';
import { VISIBILITY, join, visibilityOf } from './names';
import { TextInput } from './TextInput';
import type { Step } from './textEdits';

/** `editing`: the part of this class edited in place, if any. */
export type ElementNode = Node<{ el: Element; editing?: InlineTarget }, 'element'>;
export type PackageNode = Node<{
  pkg: Package;
  label: string;
  /** A dragged class or package tab is over this frame; `refused`: the core refuses the move. */
  drop: 'target' | 'refused' | null;
  /** Selected package: this frame's package or one of the outer packages named in its label. */
  selectedPkg: string | null;
  /** Nothing inside: the frame surrounds a placeholder. */
  empty: boolean;
  /** Nesting depth (0 for a top-level frame); frames are tinted by it. */
  depth: number;
  onGrab(pkg: string, e: PointerEvent): void;
  onOpen(pkg: string): void;
}, 'package'>;

/** Package ids of the label's segments: `org.example.harbor` names three packages. */
export function labelSegments(pkg: Package, label: string): { text: string; id: string }[] {
  const ids = pkg.id.split('.');
  const segs = label.split('.');
  const offset = ids.length - segs.length;
  return segs.map((text, i) => ({ text, id: ids.slice(0, offset + i + 1).join('.') }));
}

/** Package named by the tab segment under an event, else the frame's own package. */
export const segmentAt = (target: EventTarget | null, fallback: string) =>
  (target instanceof HTMLElement && target.closest<HTMLElement>('[data-pkg]')?.dataset.pkg) || fallback;

/** A separator member line: its style, label and closing style. */
export const SEPARATOR = /^(--|\.\.|==|__)(.*?)(--|\.\.|==|__)?$/;

export { VISIBILITY };

/** A member line split into visibility, name and `: Type`; together exactly the line's text. */
export function memberParts(text: string): { vis: string; name: string; type: string } {
  const vis = visibilityOf(text);
  const rest = text.slice(vis.length);
  // The type follows the parameter list of a method, or the first colon of a field.
  const first = rest.indexOf(':'), paren = rest.indexOf('(');
  const from = paren >= 0 && (first < 0 || paren < first) ? Math.max(0, rest.lastIndexOf(')')) : 0;
  const colon = rest.indexOf(':', from);
  const at = colon < 0 ? rest.length : colon;
  return { vis, name: rest.slice(0, at), type: rest.slice(at) };
}

/** A member line with its visibility and type tinted; the characters are exactly the member's
 *  text, so its measured width holds. */
function MemberText({ text }: { text: string }) {
  const { vis, name, type } = memberParts(text);
  return (
    <>
      {vis && <span className={`vis-${VISIBILITY[vis]}`}>{vis}</span>}
      {name}
      {type && <span className="uml-type">{type}</span>}
    </>
  );
}

// Edges are routed independently of handles; handles are only grips to start a connection.
/** Connection handles. Edges are drawn between them, so a node that starts no connection keeps
 *  them, hidden. */
function Handles({ connectable = true }: { connectable?: boolean }) {
  return (
    <>
      {[Position.Top, Position.Right, Position.Bottom, Position.Left].map((p) => (
        <Handle key={p} id={p} type="source" position={p} className={connectable ? 'uml-handle' : 'uml-handle hidden'} isConnectable={connectable} />
      ))}
    </>
  );
}

const stop = (e: MouseEvent) => e.stopPropagation();

/** A name with break opportunities between its camel-case words, where it wraps when zoomed out
 *  (it never wraps otherwise). */
const withBreaks = (name: string) => name.split(/(?<=[a-z0-9])(?=[A-Z])/).flatMap((w, i) => (i ? [<wbr key={i} />, w] : [w]));

/**
 * A field over part of a class on the canvas (its name, a member, a member to add). Enter writes
 * it as one undoable edit, unless the core refuses it: the reason shows under the class. Escape
 * cancels; leaving the field writes it too, or drops what the core refuses. `keepOpen`: after
 * Enter the field empties for the next one instead of closing. `floating`: the field is already in
 * a toolbar over the canvas, so the reason shows right under it.
 */
export function InlineField({ initial, label, placeholder, className, steps, select, keepOpen, floating }: {
  initial: string;
  label: string;
  placeholder?: string;
  className: string;
  /** The edit that writes `text`. */
  steps(text: string): Step[];
  /** What to select after writing `text` (when the edit renames the element). */
  select?(text: string): Selection;
  keepOpen?: boolean;
  floating?: boolean;
}) {
  const { check, commit, stopInline } = useInteraction();
  const [text, setText] = useState(initial);
  const closed = useRef(false);
  const value = text.trim();
  const changed = value !== initial;
  // A dry run per keystroke, not per render.
  const error = useMemo(() => (changed ? check(steps(value)) : null), [value]); // eslint-disable-line react-hooks/exhaustive-deps
  const write = () => commit(steps(value), select?.(value)) === null;
  const close = (save: boolean) => {
    if (closed.current) return;
    closed.current = true;
    if (save && changed) write();
    stopInline();
  };
  return (
    <>
      <TextInput
        className={`uml-inline nodrag nopan ${className}`}
        aria-label={label}
        aria-invalid={!!error}
        placeholder={placeholder}
        spellCheck={false}
        autoFocus
        value={text}
        onFocus={(e) => e.currentTarget.select()}
        onChange={(e) => setText(e.target.value)}
        onDoubleClick={stop}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            e.preventDefault();
            close(false);
          } else if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
            e.preventDefault();
            if (error) return;
            if (!keepOpen || !changed) return close(true);
            if (write()) setText('');
          }
        }}
        onBlur={() => close(true)}
      />
      {error && (floating ? <div className="inline-error" role="alert">{error}</div> : (
        <NodeToolbar isVisible position={Position.Bottom} offset={6}>
          <div className="inline-error" role="alert">{error}</div>
        </NodeToolbar>
      ))}
    </>
  );
}

export function ElementNodeView({ data: { el, editing }, width, height, selected, isConnectable }: NodeProps<ElementNode>) {
  const { openEditor, openKindMenu, startInline } = useInteraction();
  const naming = useNaming().id === el.id;
  if (el.kind === 'note') {
    return (
      <div
        className={`uml-note${selected ? ' selected' : ''}`}
        style={{ width, height }}
        title="Double-click to edit"
        onDoubleClick={(e) => { stop(e); openEditor(el.id); }}
      >
        <Handles connectable={isConnectable} />
        {el.text}
      </div>
    );
  }
  const stereo = stereoText(el);
  // Selected (or with a member being edited), a cut class shows every member, drawn past its box.
  const all = selected || editing?.part === 'member';
  const shown = shownCompartments(el, all);
  const lines = lineCounts(shown);
  return (
    <div
      className={`uml-class${selected ? ' selected' : ''}${el.declared ? '' : ' implicit'}`}
      style={{ width, height: all ? elementSize(el, true).height : height, '--kind': kindColor(el.kind) } as CSSProperties}
      title="Double-click a name or member to edit it here, elsewhere to edit in the inspector"
      // The name and each member are edited in place; the rest of the box opens the inspector.
      onDoubleClick={(e) => {
        stop(e);
        const t = e.target as HTMLElement;
        const member = t.closest<HTMLElement>('[data-member]');
        if (t.closest('.uml-name')) startInline({ id: el.id, part: 'name' });
        else if (member && el.declared) startInline({ id: el.id, part: 'member', index: Number(member.dataset.member) });
        else openEditor(el.id);
      }}
    >
      <Handles />
      <div className="uml-header">
        {stereo && <div className="uml-stereo">{stereo}</div>}
        <div className="uml-title">
          <button
            className="uml-kind nodrag"
            tabIndex={-1} // the canvas is one tab stop; the kind is also in the menu and ⌘K
            aria-label={`${KIND_LABELS[el.kind]}: change kind`}
            title={`${KIND_LABELS[el.kind]}: change kind`}
            onClick={(e) => { stop(e); openKindMenu(el.id, e.clientX, e.clientY); }}
            onDoubleClick={stop}
          >
            <KindIcon kind={el.kind} />
          </button>
          {naming ? <InlineName name={el.name} /> : editing?.part === 'name' ? (
            <InlineField
              className="uml-inline-name"
              label="Name"
              initial={el.name}
              steps={(name) => [(t) => core.renameElement(t, el.id, name)]}
              select={(name) => ({ element: join(el.package, name) })}
            />
          ) : (
            <span className={italicName(el) ? 'uml-name italic' : 'uml-name'}>{withBreaks(el.name)}</span>
          )}
          {el.generics && <span className="uml-generics">{el.generics}</span>}
        </div>
      </div>
      {shown.lists.map((members, ci) => (
        <div key={ci} className="uml-members" style={{ height: compartmentHeight(lines[ci]) }}>
          {members.map((m) => {
            const index = el.members.indexOf(m);
            const sep = m.text.match(SEPARATOR);
            return sep ? (
              <div key={index} className={`uml-sep sep-${sep[1][0] === '.' ? 'dot' : sep[1][0] === '=' ? 'double' : 'line'}`}>
                {sep[2] && <span>{sep[2].trim()}</span>}
              </div>
            ) : editing?.part === 'member' && editing.index === index ? (
              <div key={index} className="uml-member">
                <InlineField
                  className="uml-inline-member"
                  label={`Member ${index + 1}`}
                  initial={m.text}
                  // Emptied, the member is deleted.
                  steps={(text) => [(t) => core.setMember(t, el.id, index, text)]}
                />
              </div>
            ) : (
              <div key={index} className="uml-member" data-member={index}><MemberText text={m.text} /></div>
            );
          })}
          {shown.more > 0 && ci === shown.lists.length - 1 && <div className="uml-member uml-more">{moreText(shown.more)}</div>}
        </div>
      ))}
    </div>
  );
}

export function PackageNodeView({ data: { pkg, label, onGrab, onOpen, drop, selectedPkg, empty, depth }, width, height }: NodeProps<PackageNode>) {
  const segments = labelSegments(pkg, label);
  const selected = segments.some((s) => s.id === selectedPkg);
  return (
    <div
      className={`uml-package tint-${depth % 3}${depth % 2 ? ' odd' : ''}${drop ? ` drop-${drop}` : ''}${selected ? ' selected' : ''}`}
      data-depth={depth}
      style={{ width, height }}
    >
      {/* The tab is the drag grip: frames themselves let clicks through to the pane and edges.
          Each segment of a dotted label stands for its own package (click selects, double-click edits). */}
      <div
        className="uml-package-tab nopan nodrag"
        title={`${pkg.id}: drag to move, double-click to edit`}
        onPointerDown={(e) => onGrab(segmentAt(e.target, pkg.id), e)}
        onDoubleClick={(e) => { e.stopPropagation(); onOpen(segmentAt(e.target, pkg.id)); }}
      >
        <FolderIcon size={12} />
        {segments.map((s, i) => (
          <span key={s.id}>
            {i > 0 && '.'}
            <span data-pkg={s.id} className={s.id === selectedPkg ? 'seg selected' : 'seg'}>{s.text}</span>
          </span>
        ))}
      </div>
      {empty && <div className="uml-package-empty">empty</div>}
    </div>
  );
}

export const nodeTypes = { element: ElementNodeView, package: PackageNodeView };
