import { Toolbar } from '@base-ui/react/toolbar';
import { useState, type ReactNode } from 'react';
import { MENUS, MESSAGE_BARS, MESSAGE_STYLES, actionById, buildMenu, hintOf, type ActionContext } from './actions';
import { ActionButton } from './fields';
import { MoreIcon, SwapIcon } from './icons';
import type { SeqHead } from './model';
import { createMenuHandle, MenuTrigger, SharedMenu } from './ui/Menu';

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

/** A message beside an activation bar: going into the bar it starts on its receiver, or out of
 *  the bar it ends on its sender. */
export function BarGlyph({ end }: { end: 'from' | 'to' }) {
  const into = end === 'to';
  return (
    <svg className="arrow-glyph" width={22} height={12} viewBox="0 0 22 12" fill="none" stroke="currentColor" strokeWidth={1.4} strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <rect x={into ? 16 : 1} y={1} width={5} height={into ? 10 : 6} rx={1} fill="currentColor" fillOpacity={0.25} />
      <path d={into ? 'M1.5,6H11.5' : 'M8,6H18'} />
      <path d={into ? 'M15,6L10.5,3.4V8.6z' : 'M21.5,6L17,3.4V8.6z'} fill="currentColor" />
    </svg>
  );
}

/** Actions on the selected message, floating over it: each button runs an action from the
 *  registry, so it does what the same key or menu item does. On a canvas too narrow for all of
 *  them, the arrows stay and the message's menu, behind "More actions", has the rest (styles.css). */
export function MessageBar({ context }: { context: ActionContext }) {
  const [more] = useState(createMenuHandle);
  const button = (id: string, label: string, content?: ReactNode) => (
    <ActionButton key={id} action={actionById(id)} context={context} label={label} toolbar>{content}</ActionButton>
  );
  /** A button with a glyph, a name and its key; on a narrow canvas the glyph alone, the name
   *  and the key in its tooltip (styles.css). */
  const keyed = (id: string, label: string, glyph: ReactNode, name = label) =>
    button(id, label, <>{glyph}{name && <span className="bar-name">{name}</span>}<kbd aria-hidden>{hintOf(actionById(id))}</kbd></>);
  const style = (id: string, label: string, glyph: { head: SeqHead; dashed: boolean }) => keyed(id, label, <ArrowGlyph {...glyph} />);
  return (
    <Toolbar.Root className="class-bar seq-bar" aria-label="Message actions">
      {MESSAGE_STYLES.map((s) => style(`message.style.${s.id}`, s.label, s))}
      <Toolbar.Separator className="bar-sep" />
      {style('message.dashed', 'Dashed', { head: 'none', dashed: true })}
      {button('message.swap', 'Swap ends', <SwapIcon />)}
      <Toolbar.Group className="bar-extra">
        <Toolbar.Separator className="bar-sep" />
        {MESSAGE_BARS.map((b) => keyed(`message.${b.id}`, b.label, <BarGlyph end={b.end} />, ''))}
        {keyed('message.reply', 'Add reply', <span className="glyph-back"><ArrowGlyph head="filled" dashed /></span>, '')}
        <Toolbar.Separator className="bar-sep" />
        {button('message.editLabel', 'Label')}
        {button('message.delete', 'Delete')}
      </Toolbar.Group>
      <Toolbar.Button
        className="bar-more" aria-label="More actions"
        render={<MenuTrigger handle={more} payload={() => ({ items: buildMenu(MENUS.message, context) })} />}
      >
        <MoreIcon />
      </Toolbar.Button>
      <SharedMenu handle={more} align="end" />
    </Toolbar.Root>
  );
}
