import type { MouseEvent, PointerEvent } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { Element, ElementKind, Package } from './model';
import { compartmentHeight, compartments, stereoText } from './geometry';
import { useInteraction } from './interaction';

export type ElementNode = Node<{ el: Element }, 'element'>;
export type PackageNode = Node<{ pkg: Package; label: string; dropTarget: boolean; onGrab(pkg: string, e: PointerEvent): void }, 'package'>;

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
  const { openEditor, openKindMenu } = useInteraction();
  if (el.kind === 'note') {
    return (
      <div
        className={`uml-note${selected ? ' selected' : ''}`}
        style={{ width, height }}
        title="Double-click to edit"
        onDoubleClick={(e) => { stop(e); openEditor(el.id); }}
      >
        <Handles />
        {el.text}
      </div>
    );
  }
  const [letter, color] = BADGES[el.kind] ?? ['?', '#d0d0d0'];
  const italic = el.kind === 'interface' || el.kind === 'abstract_class';
  const stereo = stereoText(el);
  return (
    <div
      className={`uml-class${selected ? ' selected' : ''}${el.declared ? '' : ' implicit'}`}
      style={{ width, height }}
      title="Double-click to edit"
      onDoubleClick={(e) => { stop(e); openEditor(el.id); }}
    >
      <Handles />
      <div className="uml-header">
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
          <span className={italic ? 'uml-name italic' : 'uml-name'}>{el.name}</span>
          {el.generics && <span className="uml-generics">{el.generics}</span>}
        </div>
      </div>
      {compartments(el).map((members, ci) => (
        <div key={ci} className="uml-members" style={{ height: compartmentHeight(members, ci) }}>
          {members.map((m) => {
            const index = el.members.indexOf(m);
            const sep = m.text.match(SEPARATOR);
            return sep ? (
              <div key={index} className={`uml-sep sep-${sep[1][0] === '.' ? 'dot' : sep[1][0] === '=' ? 'double' : 'line'}`}>
                {sep[2] && <span>{sep[2].trim()}</span>}
              </div>
            ) : (
              <div key={index} className="uml-member">{m.text}</div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function PackageNodeView({ data: { pkg, label, onGrab, dropTarget }, width, height }: NodeProps<PackageNode>) {
  return (
    <div className={`uml-package${dropTarget ? ' drop-target' : ''}`} style={{ width, height }}>
      {/* The tab is the drag grip: frames themselves let clicks through to the pane and edges. */}
      <div className="uml-package-tab nopan nodrag" title={`Drag to move ${pkg.id}`} onPointerDown={(e) => onGrab(pkg.id, e)}>
        {label}
      </div>
    </div>
  );
}

export const nodeTypes = { element: ElementNodeView, package: PackageNodeView };
