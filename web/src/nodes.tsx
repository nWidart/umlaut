import type { PointerEvent } from 'react';
import { Handle, Position, type Node, type NodeProps } from '@xyflow/react';
import type { Element, ElementKind, Package } from './model';
import { compartmentHeight, compartments, stereoText } from './geometry';

export type ElementNode = Node<{ el: Element }, 'element'>;
export type PackageNode = Node<{ pkg: Package; onGrab(pkg: string, e: PointerEvent): void }, 'package'>;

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

function Handles() {
  return (
    <>
      <Handle type="target" position={Position.Top} className="uml-handle uml-handle-target" />
      <Handle type="source" position={Position.Bottom} className="uml-handle uml-handle-source" />
    </>
  );
}

export function ElementNodeView({ data: { el }, width, height, selected }: NodeProps<ElementNode>) {
  if (el.kind === 'note') {
    return (
      <div className={`uml-note${selected ? ' selected' : ''}`} style={{ width, height }}>
        <Handles />
        {el.text}
      </div>
    );
  }
  const [letter, color] = BADGES[el.kind] ?? ['?', '#d0d0d0'];
  const italic = el.kind === 'interface' || el.kind === 'abstract_class';
  const stereo = stereoText(el);
  return (
    <div className={`uml-class${selected ? ' selected' : ''}${el.declared ? '' : ' implicit'}`} style={{ width, height }}>
      <Handles />
      <div className="uml-header">
        {stereo && <div className="uml-stereo">{stereo}</div>}
        <div className="uml-title">
          <span className="uml-badge" style={{ background: color }}>{letter}</span>
          <span className={italic ? 'uml-name italic' : 'uml-name'}>{el.name}</span>
          {el.generics && <span className="uml-generics">{el.generics}</span>}
        </div>
      </div>
      {compartments(el).map((members, ci) => (
        <div key={ci} className="uml-members" style={{ height: compartmentHeight(members, ci) }}>
          {members.map((m, i) => {
            const sep = m.text.match(SEPARATOR);
            return sep ? (
              <div key={i} className={`uml-sep sep-${sep[1][0] === '.' ? 'dot' : sep[1][0] === '=' ? 'double' : 'line'}`}>
                {sep[2] && <span>{sep[2].trim()}</span>}
              </div>
            ) : (
              <div key={i} className="uml-member">{m.text}</div>
            );
          })}
        </div>
      ))}
    </div>
  );
}

export function PackageNodeView({ data: { pkg, onGrab }, width, height }: NodeProps<PackageNode>) {
  return (
    <div className="uml-package" style={{ width, height }}>
      {/* The tab is the drag grip: frames themselves let clicks through to the pane and edges. */}
      <div className="uml-package-tab nopan nodrag" title={`Drag to move ${pkg.id}`} onPointerDown={(e) => onGrab(pkg.id, e)}>
        {pkg.name}
      </div>
    </div>
  );
}

export const nodeTypes = { element: ElementNodeView, package: PackageNodeView };
