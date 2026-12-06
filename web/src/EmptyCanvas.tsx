import { Fragment } from 'react';
import { actionsFor, COMMON_PARTICIPANTS, hintOf, isEnabled, type ActionContext } from './actions';
import { KindIcon, PARTICIPANT_LABELS, type KindRef } from './icons';

/** What an empty diagram of one type offers: its buttons, and the actions whose keys the hint
 *  names after `lead` (the buttons' by default). */
interface Starters {
  title: string;
  buttons: [id: string, kind: KindRef, label: string][];
  lead: string;
  hinted?: string[];
}

const CLASS: Starters = {
  title: 'Class diagram',
  buttons: [
    ['diagram.new.class', 'class', 'Class'],
    ['diagram.new.interface', 'interface', 'Interface'],
    ['package.create', 'package', 'Package'],
  ],
  lead: 'Double-click anywhere to place a class',
  hinted: ['diagram.new.class', 'diagram.new.interface', 'diagram.new.enum'],
};
const SEQUENCE: Starters = {
  title: 'Sequence diagram',
  buttons: COMMON_PARTICIPANTS.map((kind) => [`sequence.new.${kind}`, { participant: kind }, PARTICIPANT_LABELS[kind]]),
  lead: 'Add the first participant here, from the dock or with the + at the top',
};
/** Said when a diagram of no known type offers both. */
const EITHER = 'The first class or participant decides the diagram type';

/** Centred prompt on a diagram with nothing in it: no elements and no packages, or no
 *  participants on a sequence diagram. A diagram of no known type (a new file the library made
 *  no type for) offers the first elements of both types, under their names. Its buttons run the
 *  same registry actions as the dock; everything else lets pointer events through to the canvas. */
export function EmptyCanvas({ context }: { context: ActionContext }) {
  const tracks = context.diagram === null ? [CLASS, SEQUENCE] : [context.diagram === 'sequence' ? SEQUENCE : CLASS];
  const both = tracks.length > 1;
  const byId = new Map(actionsFor(context).map((a) => [a.id, a]));
  const hinted = tracks.flatMap(({ buttons, hinted = buttons.map(([id]) => id) }) => hinted);
  const keys = [...hinted.map((id) => byId.get(id)!.keys![0]), hintOf('palette.open')!];
  return (
    <section className="empty-canvas" aria-labelledby="empty-canvas-title">
      <h2 id="empty-canvas-title">Start your diagram</h2>
      <div className="empty-canvas-tracks">
        {tracks.map(({ title, buttons }) => (
          <div key={title} className="empty-canvas-buttons" role={both ? 'group' : undefined} aria-label={both ? title : undefined}>
            {both && <span className="empty-canvas-track">{title}</span>}
            {buttons.map(([id, kind, label]) => {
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
        ))}
      </div>
      <p className="empty-canvas-hint">
        {both ? EITHER : tracks[0].lead} · press{' '}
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
