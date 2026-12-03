import type { MouseEvent, PointerEvent } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { Element, ElementKind, Package } from './model';
import { LINE_H, compartmentHeight, compartments, stereoText } from './geometry';
import { InlineInput, useInteraction } from './interaction';

export type ElementNode = Node<{ el: Element }, 'element'>;
export type PackageNode = Node<{ pkg: Package; dropTarget: boolean; onGrab(pkg: string, e: PointerEvent): void }, 'package'>;

const BADGES: Partial<Record<ElementKind, [string, string]>> = {
  class: ['C', '#add1b2'],
  abstract_class: ['A', '#a9dcdf'],
  interface: ['I', '#b4a7e5'],
  enum: ['E', '#eb937f'],
  annotation: ['@', '#e3664a'],
  entity: ['E', '#add1b2'],
  exception: ['X', '#f4a6a6'],
  struct: ['S', '#d0d0d0'],
  record: ['R', '#d0d0d0'],
  protocol: ['P', '#d0d0d0'],
  metaclass: ['M', '#d0d0d0'],
  stereotype: ['S', '#d0d0d0'],
  circle: ['○', '#d0d0d0'],
  diamond: ['◇', '#d0d0d0'],
};

const SEPARATOR = /^(--|\.\.|==|__)(.*?)(--|\.\.|==|__)?$/;

// Edges are routed independently of handles; handles are only grips to start a connection.
function Handles() {
  return (
    <>
      {[Position.Top, Position.Right, Position.Bottom, Position.Left].map((p) => (
        <Handle key={p} id={p} type="source" position={p} className="uml-handle" />
      ))}
    </>
  );
}

const stop = (e: MouseEvent) => e.stopPropagation();

export function ElementNodeView({ data: { el }, width, height, selected }: NodeProps<ElementNode>) {
  if (el.kind === 'note') {
    return (
      <div className={`uml-note${selected ? ' selected' : ''}`} style={{ width, height }}>
        <Handles />
        {el.text}
      </div>
    );
  }
  const { editing, startEdit, openKindMenu } = useInteraction();
  const mine = editing?.id === el.id ? editing : null;
  const [letter, color] = BADGES[el.kind] ?? ['?', '#d0d0d0'];
  const italic = el.kind === 'interface' || el.kind === 'abstract_class';
  const stereo = stereoText(el);
  const groups = compartments(el);
  const newAfter = mine?.kind === 'new-member' ? mine.after : undefined;
  // The new-member row goes after member `after`, or at the end of the last compartment.
  const newRowIn = newAfter === undefined ? -1 : newAfter === null ? groups.length - 1 : groups.findIndex((g) => g.some((m) => el.members.indexOf(m) === newAfter));
  const newRow = <InlineInput key="new" initial="" placeholder="+field: Type  or  +method(): Type" className="uml-member-input" />;
  return (
    <div
      className={`uml-class${selected ? ' selected' : ''}${el.declared ? '' : ' implicit'}`}
      style={{ width, height }}
      onDoubleClick={(e) => { stop(e); startEdit({ kind: 'new-member', id: el.id, after: null }); }}
    >
      <Handles />
      <div className="uml-header" onDoubleClick={(e) => { stop(e); startEdit({ kind: 'name', id: el.id }); }}>
        {stereo && <div className="uml-stereo">{stereo}</div>}
        <div className="uml-title">
          <button
            className="uml-badge nodrag"
            style={{ background: color }}
            title="Change kind"
            onClick={(e) => { stop(e); openKindMenu(el.id, e.clientX, e.clientY); }}
            onDoubleClick={stop}
          >
            {letter}
          </button>
          {mine?.kind === 'name' ? (
            <InlineInput initial={el.name} className="uml-name-input" />
          ) : (
            <span className={italic ? 'uml-name italic' : 'uml-name'} title="Double-click to rename">{el.name}</span>
          )}
          {el.generics && <span className="uml-generics">{el.generics}</span>}
        </div>
      </div>
      {groups.map((members, ci) => (
        <div key={ci} className="uml-members" style={{ height: compartmentHeight(members, ci) + (ci === newRowIn ? LINE_H : 0) }}>
          {members.flatMap((m) => {
            const index = el.members.indexOf(m);
            const sep = m.text.match(SEPARATOR);
            const row =
              mine?.kind === 'member' && mine.index === index ? (
                <InlineInput key={index} initial={m.text} className="uml-member-input" />
              ) : sep ? (
                <div key={index} className={`uml-sep sep-${sep[1][0] === '.' ? 'dot' : sep[1][0] === '=' ? 'double' : 'line'}`}>
                  {sep[2] && <span>{sep[2].trim()}</span>}
                </div>
              ) : (
                <div key={index} className="uml-member" onDoubleClick={(e) => { stop(e); startEdit({ kind: 'member', id: el.id, index }); }}>
                  {m.text}
                </div>
              );
            return newAfter === index ? [row, newRow] : [row];
          })}
          {ci === newRowIn && newAfter === null && newRow}
        </div>
      ))}
    </div>
  );
}

export function PackageNodeView({ data: { pkg, onGrab, dropTarget }, width, height }: NodeProps<PackageNode>) {
  return (
    <div className={`uml-package${dropTarget ? ' drop-target' : ''}`} style={{ width, height }}>
      {/* The tab is the drag grip: frames themselves let clicks through to the pane and edges. */}
      <div className="uml-package-tab nopan nodrag" title={`Drag to move ${pkg.id}`} onPointerDown={(e) => onGrab(pkg.id, e)}>
        {pkg.name}
      </div>
    </div>
  );
}

export const nodeTypes = { element: ElementNodeView, package: PackageNodeView };
