import { Fragment } from 'react';
import { actionsFor, hintOf, isEnabled, type ActionContext } from './actions';
import { KindIcon } from './icons';
import type { ElementKind } from './model';

const BUTTONS: [id: string, kind: ElementKind | 'package', label: string][] = [
  ['diagram.new.class', 'class', 'Class'],
  ['diagram.new.interface', 'interface', 'Interface'],
  ['package.create', 'package', 'Package'],
];
/** Actions whose keys the hint names, after double-click. */
const HINTED = ['diagram.new.class', 'diagram.new.interface', 'diagram.new.enum'];

/** Centred prompt on a diagram with no elements and no packages. Its buttons run the same
 *  registry actions as the dock; everything else lets pointer events through to the canvas. */
export function EmptyCanvas({ context }: { context: ActionContext }) {
  const byId = new Map(actionsFor(context).map((a) => [a.id, a]));
  const keys = [...HINTED.map((id) => byId.get(id)!.keys![0]), hintOf('palette.open')!];
  return (
    <section className="empty-canvas" aria-labelledby="empty-canvas-title">
      <h2 id="empty-canvas-title">Start your diagram</h2>
      <div className="empty-canvas-buttons">
        {BUTTONS.map(([id, kind, label]) => {
          const action = byId.get(id)!;
          const key = action.keys?.[0];
          return (
            <button
              key={id}
              aria-keyshortcuts={key}
              title={key ? `New ${label.toLowerCase()} (${key})` : undefined}
              disabled={!isEnabled(action, context)}
              onClick={() => action.run(context)}
            >
              <KindIcon kind={kind} size={18} />
              {label}
            </button>
          );
        })}
      </div>
      <p className="empty-canvas-hint">
        Double-click anywhere to place a class · press{' '}
        {keys.map((k, i) => (
          <Fragment key={k}>
            {i > 0 && (i === keys.length - 1 ? ' or ' : ', ')}
            <kbd>{k}</kbd>
          </Fragment>
        ))}
      </p>
    </section>
  );
}
