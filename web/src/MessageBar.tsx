import type { ReactNode } from 'react';
import { MESSAGE_STYLES, actionById, hintOf, type ActionContext } from './actions';
import { ActionButton } from './fields';
import { SwapIcon } from './icons';
import type { SeqHead } from './model';

/** A small arrow as the canvas draws it, in the text colour of what holds it. */
export function ArrowGlyph({ head, dashed }: { head: SeqHead; dashed: boolean }) {
  return (
    <svg className="arrow-glyph" width={24} height={10} viewBox="0 0 24 10" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d={`M1.5,5H${head === 'filled' ? 16 : 22}`} strokeDasharray={dashed ? '3 2.6' : undefined} />
      {head === 'filled' && <path d="M22.5,5L15.5,1.6V8.4z" fill="currentColor" />}
      {head === 'open' && <path d="M17,1.2L22.5,5L17,8.8" />}
    </svg>
  );
}

/** Actions on the selected message, floating over it: each button runs an action from the
 *  registry, so it does what the same key or menu item does. */
export function MessageBar({ context }: { context: ActionContext }) {
  const button = (id: string, label: string, content?: ReactNode) => (
    <ActionButton key={id} action={actionById(id)} context={context} label={label}>{content}</ActionButton>
  );
  /** A style of arrow: its glyph, its name and its key. */
  const style = (id: string, label: string, glyph: { head: SeqHead; dashed: boolean }) =>
    button(id, label, <><ArrowGlyph {...glyph} />{label}<kbd aria-hidden>{hintOf(actionById(id))}</kbd></>);
  return (
    <div className="class-bar seq-bar" role="toolbar" aria-label="Message actions">
      {MESSAGE_STYLES.map((s) => style(`message.style.${s.id}`, s.label, s))}
      <span className="bar-sep" />
      {style('message.dashed', 'Dashed', { head: 'none', dashed: true })}
      {button('message.swap', 'Swap ends', <SwapIcon />)}
      {button('message.editLabel', 'Label')}
      {button('message.delete', 'Delete')}
    </div>
  );
}
