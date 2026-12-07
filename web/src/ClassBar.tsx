import { useCallback, useRef, useState } from 'react';
import { Toolbar } from '@base-ui/react/toolbar';
import { NodeToolbar, Position, useStore, type ReactFlowState } from '@xyflow/react';
import { actionById, hintOf, labelOf, type ActionContext } from './actions';
import * as core from './core';
import { slideInside } from './geometry';
import { ActionButton } from './fields';
import { Tip } from './ui/Tooltip';
import { KindIcon } from './icons';
import { useInteraction, type InlineTarget } from './interaction';
import type { Element } from './model';
import { InlineField } from './nodes';

/** Height the bar needs above a class; with less room it goes under the class. */
const ROOM = 44;

/** A toolbar over class `id`, shifted sideways to stay inside the canvas; computed from the view,
 *  with the toolbar's own width measured only when it changes. */
function useInsideCanvas(id: string) {
  const [width, setWidth] = useState(0);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((el: HTMLDivElement | null) => {
    observer.current?.disconnect();
    observer.current = el && new ResizeObserver(() => setWidth(el.offsetWidth));
    observer.current?.observe(el!);
  }, []);
  // The class's centre and top on screen, and the canvas width.
  const [centre, top, canvas] = useStore((s: ReactFlowState) => {
    const n = s.nodeLookup.get(id);
    if (!n) return [0, 0, s.width];
    const [tx, ty, zoom] = s.transform;
    const { x, y } = n.internals.positionAbsolute;
    return [(x + (n.measured.width ?? 0) / 2) * zoom + tx, y * zoom + ty, s.width];
  }, (a, b) => a.every((v, i) => v === b[i]));
  const natural = centre - width / 2;
  const dx = slideInside(natural, width, 0, canvas) - natural;
  return { ref, style: { transform: `translateX(${dx}px)` }, top };
}

/** Actions on the one selected class, floating over it: each button runs an action from the
 *  registry, so it does what the same key, menu item or palette entry does. While a member is
 *  added in place, the field for it sits under the class instead. */
export function ClassBar({ el, context, inline }: { el: Element; context: ActionContext; inline: InlineTarget | null }) {
  const { openKindMenu } = useInteraction();
  // One placement for whichever is shown: the bar hides while the class is edited in place.
  const bar = useInsideCanvas(el.id);
  const adding = inline?.id === el.id && inline.part === 'new-member';
  const focus = actionById('view.focus');
  const button = (id: string, label: string) => <ActionButton action={actionById(id)} context={context} label={label} toolbar />;
  return (
    <>
      <NodeToolbar nodeId={el.id} isVisible={!inline} position={bar.top < ROOM ? Position.Bottom : Position.Top} offset={8}>
        <Toolbar.Root ref={bar.ref} style={bar.style} className="class-bar nodrag nopan" aria-label={`${el.name} actions`}>
          {button('class.addMember', el.kind === 'enum' ? '+ Value' : '+ Member')}
          <Toolbar.Button
            aria-haspopup="menu"
            onClick={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              openKindMenu(el.id, r.left, r.bottom + 4);
            }}
            disabled={!el.declared}
          >
            <KindIcon kind={el.kind} size={14} />
            Kind
          </Toolbar.Button>
          {button('class.addNote', 'Note')}
          {button('package.wrap', 'Wrap')}
          <Tip label={labelOf(focus, context)} hint={hintOf(focus)}>
            <Toolbar.Button className={context.focus ? 'active' : undefined} aria-pressed={!!context.focus} onClick={() => focus.run(context)}>
              Focus
              {context.focus > 0 && <span className="count-badge" aria-label={`${context.focus} step${context.focus === 1 ? '' : 's'}`}>{context.focus}</span>}
            </Toolbar.Button>
          </Tip>
          {button('class.inspect', 'Inspect')}
          {button('class.delete', 'Delete')}
        </Toolbar.Root>
      </NodeToolbar>
      {adding && (
        <NodeToolbar nodeId={el.id} isVisible position={Position.Bottom} offset={6}>
          <div ref={bar.ref} style={bar.style} className="member-adder nodrag nopan">
            <InlineField
              className="uml-inline-new"
              label={el.kind === 'enum' ? 'New value' : 'New member'}
              placeholder={el.kind === 'enum' ? 'VALUE' : '+name: Type  or  +method(): Type'}
              initial=""
              keepOpen
              floating
              steps={(text) => [(t) => core.addMember(t, el.id, text)]}
            />
            <span className="member-adder-hint">↵ add · Esc done</span>
          </div>
        </NodeToolbar>
      )}
    </>
  );
}
