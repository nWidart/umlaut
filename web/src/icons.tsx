// Inline SVG icons: one glyph per element kind (drawn in its kind colour on a tinted square), and
// the 16px chrome icons. All are monoline, stroked with the current text colour.
import type { CSSProperties, ReactNode } from 'react';
import type { ElementKind, ParticipantKind } from './model';

/** Element kinds, plus packages (which are not elements but are created from the same menus). */
export type IconKind = ElementKind | 'package';

export const KIND_LABELS: Record<IconKind, string> = {
  class: 'Class', interface: 'Interface', abstract_class: 'Abstract class', enum: 'Enum', entity: 'Entity',
  annotation: 'Annotation', record: 'Record', exception: 'Exception', struct: 'Struct', protocol: 'Protocol',
  metaclass: 'Metaclass', stereotype: 'Stereotype', circle: 'Circle', diamond: 'Diamond', note: 'Note', package: 'Package',
};

/** The colour token of a kind (defined in styles.css for light and dark). */
export const kindColor = (kind: IconKind) => `var(--kind-${kind}-fg)`;

const classBox = <><rect x="2.5" y="2.5" width="11" height="11" rx="1.5" /><path d="M2.5 6h11M5 9h6M5 11.5h4" /></>;

export const GLYPHS: Record<IconKind, ReactNode> = {
  class: classBox,
  abstract_class: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" strokeDasharray="2.2 1.6" />
      <path d="M2.5 6h11M5 9h6M5 11.5h4" />
    </>
  ),
  interface: <><circle cx="8" cy="5.5" r="3" /><path d="M8 8.5v5.5" /></>,
  enum: <path d="M3 4.5h.01M3 8h.01M3 11.5h.01M6 4.5h7M6 8h7M6 11.5h7" />,
  entity: (
    <>
      <ellipse cx="8" cy="4" rx="5" ry="2" />
      <path d="M3 4v8c0 1.1 2.2 2 5 2s5-.9 5-2V4M3 8c0 1.1 2.2 2 5 2s5-.9 5-2" />
    </>
  ),
  annotation: <path d="M10.5 8a2.5 2.5 0 1 1-5 0a2.5 2.5 0 0 1 5 0v1a1.75 1.75 0 0 0 3.5 0V8a6 6 0 1 0-2.4 4.8" />,
  record: <><rect x="2.5" y="3" width="11" height="10" rx="1.5" /><path d="M2.5 6.5h11M7 6.5V13" /></>,
  exception: <path d="M9 1.5 3.5 9H8l-1 5.5L12.5 7H8z" />,
  struct: (
    <>
      <rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1" /><rect x="9" y="2.5" width="4.5" height="4.5" rx="1" />
      <rect x="2.5" y="9" width="4.5" height="4.5" rx="1" /><rect x="9" y="9" width="4.5" height="4.5" rx="1" />
    </>
  ),
  protocol: <><circle cx="6" cy="8" r="3.5" /><circle cx="10" cy="8" r="3.5" /></>,
  metaclass: <><rect x="2.5" y="2.5" width="11" height="11" rx="1.5" /><rect x="5.5" y="5.5" width="5" height="5" rx="1" /></>,
  stereotype: <path d="M4 5 1.5 8 4 11M6.5 5 4 8l2.5 3M9.5 5 12 8l-2.5 3M12 5l2.5 3-2.5 3" />,
  circle: <circle cx="8" cy="8" r="5.5" />,
  diamond: <path d="M8 2.5 13.5 8 8 13.5 2.5 8z" />,
  note: <path d="M3.5 2.5h6l3 3v8h-9zM9.5 2.5v3h3" />,
  package: <path d="M2 4.5c0-.6.4-1 1-1h3l1.5 1.5H13c.6 0 1 .4 1 1V12c0 .6-.4 1-1 1H3c-.6 0-1-.4-1-1z" />,
};

export const PARTICIPANT_LABELS: Record<ParticipantKind, string> = {
  participant: 'Participant', actor: 'Actor', boundary: 'Boundary', control: 'Control', entity: 'Entity',
  database: 'Database', collections: 'Collections', queue: 'Queue',
};

/** Participant kinds of sequence diagrams, in the same 16px monoline style. */
export const PARTICIPANT_GLYPHS: Record<ParticipantKind, ReactNode> = {
  participant: <><rect x="3" y="2.5" width="10" height="5" rx="1.2" /><path d="M8 7.5v6.5" strokeDasharray="1.6 1.8" /></>,
  actor: <><circle cx="8" cy="3.8" r="2" /><path d="M8 5.8v4.7M4.5 7.6h7M8 10.5l-3 3.5M8 10.5l3 3.5" /></>,
  boundary: <><path d="M2.5 4v8M2.5 8h3" /><circle cx="9.5" cy="8" r="4" /></>,
  control: <><circle cx="8" cy="9" r="4.5" /><path d="M9 2.5 7 4.5l2 2" /></>,
  entity: <><circle cx="8" cy="7" r="4.5" /><path d="M3.5 13.5h9" /></>,
  database: GLYPHS.entity,
  collections: <><rect x="2.5" y="5.5" width="9" height="8" rx="1" /><path d="M5 5.5V3h8.5v8h-2" /></>,
  queue: <><path d="M4.5 4h7c1.1 0 2 1.8 2 4s-.9 4-2 4h-7c-1.1 0-2-1.8-2-4s.9-4 2-4z" /><path d="M11.5 4c-1.1 0-2 1.8-2 4s.9 4 2 4" /></>,
};

/** The colour token of a participant kind: the kind colours, shared with class diagrams. */
export const PARTICIPANT_COLORS: Record<ParticipantKind, ElementKind> = {
  participant: 'class', actor: 'interface', boundary: 'struct', control: 'enum', entity: 'entity',
  database: 'record', collections: 'abstract_class', queue: 'protocol',
};

export const PARTICIPANT_KINDS = Object.keys(PARTICIPANT_LABELS) as ParticipantKind[];

/** Rows of a sequence diagram the dock creates (notes take the note's glyph), with their glyph and
 *  the kind whose colour they take. */
export type SeqRowKind = 'message' | 'group' | 'divider' | 'delay';
const ROW_GLYPHS: Record<SeqRowKind, [IconKind, ReactNode]> = {
  message: ['class', <path d="M2.5 8h10m-3-3 3 3-3 3" />],
  group: ['package', <><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M2 6.5h4.5L8 5V2.5" /></>],
  divider: ['metaclass', <path d="M2 6.5h12M2 9.5h12" />],
  delay: ['metaclass', <path d="M4 8h.01M8 8h.01M12 8h.01" />],
};

/** A kind an icon stands for: an element kind or a package, a participant kind, or a row of a
 *  sequence diagram. */
export type KindRef = IconKind | { participant: ParticipantKind } | { row: SeqRowKind };

/** A kind's glyph on a tinted rounded square of `size` px (20 in node headers, 16 in menu rows).
 *  Decorative: the kind is always named next to it, or by the button that holds it. */
export function KindIcon({ kind, size = 20 }: { kind: KindRef; size?: number }) {
  const [color, shape] = typeof kind !== 'object' ? [kind, GLYPHS[kind]]
    : 'row' in kind ? ROW_GLYPHS[kind.row]
    : [PARTICIPANT_COLORS[kind.participant], PARTICIPANT_GLYPHS[kind.participant]];
  const style = { '--kind': kindColor(color), width: size, height: size, borderRadius: size / 4 } as CSSProperties;
  const glyph = Math.round(size * 0.65);
  return (
    <span className="kind-icon" style={style} aria-hidden="true">
      <svg width={glyph} height={glyph} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
        {shape}
      </svg>
    </span>
  );
}

// Chrome icons: 16px, drawn with the current text colour.
const Svg = ({ children, size = 16 }: { children: ReactNode; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {children}
  </svg>
);
export const FolderIcon = ({ size }: { size?: number }) => <Svg size={size}>{GLYPHS.package}</Svg>;
export const LibraryIcon = () => <Svg><path d="M2.5 3h4v10h-4zM6.5 3h4v10h-4zM11 3.6l2.6-.6 1.9 9.5-2.6.6z" /></Svg>;
export const GridIcon = () => <Svg>{GLYPHS.struct}</Svg>;
export const ListIcon = () => <Svg><path d="M5.5 4h8M5.5 8h8M5.5 12h8M2.5 4h.01M2.5 8h.01M2.5 12h.01" /></Svg>;
export const PlusIcon = () => <Svg><path d="M8 3v10M3 8h10" /></Svg>;
export const ImportIcon = () => <Svg><path d="M8 2.5v7.5m-3-3 3 3 3-3M2.5 10.5v2a1 1 0 0 0 1 1h9a1 1 0 0 0 1-1v-2" /></Svg>;
export const SearchIcon = () => <Svg><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3" /></Svg>;
export const ZoomInIcon = () => <Svg><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3M5 7h4M7 5v4" /></Svg>;
export const ZoomOutIcon = () => <Svg><circle cx="7" cy="7" r="4.5" /><path d="m10.5 10.5 3 3M5 7h4" /></Svg>;
export const FitIcon = () => <Svg><path d="M2.5 6V3.5a1 1 0 0 1 1-1H6M10 2.5h2.5a1 1 0 0 1 1 1V6M13.5 10v2.5a1 1 0 0 1-1 1H10M6 13.5H3.5a1 1 0 0 1-1-1V10" /><rect x="5.5" y="5.5" width="5" height="5" rx=".8" /></Svg>;
export const LayoutIcon = () => <Svg><rect x="5.5" y="2" width="5" height="3.5" rx=".8" /><rect x="1.5" y="10.5" width="5" height="3.5" rx=".8" /><rect x="9.5" y="10.5" width="5" height="3.5" rx=".8" /><path d="M8 5.5V8M4 10.5V8h8v2.5" /></Svg>;
/** A framed map with the view's rectangle on it. */
export const MinimapIcon = () => <Svg><rect x="1.5" y="2.5" width="13" height="11" rx="1.5" /><rect x="7.5" y="7" width="5" height="4.5" rx=".6" /></Svg>;
/** A dot in a ring of four ticks: the selection, with what touches it. */
export const FocusIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><circle cx="8" cy="8" r="2" /><circle cx="8" cy="8" r="5.5" /><path d="M8 1v1.5M8 13.5V15M1 8h1.5M13.5 8H15" /></Svg>;
export const MoreIcon = () => <Svg><circle cx="3.5" cy="8" r=".6" fill="currentColor" /><circle cx="8" cy="8" r=".6" fill="currentColor" /><circle cx="12.5" cy="8" r=".6" fill="currentColor" /></Svg>;
export const DiagramIcon = () => <Svg><rect x="2" y="2.5" width="6" height="4.5" rx=".8" /><rect x="8" y="9" width="6" height="4.5" rx=".8" /><path d="M5 7v4h3" /></Svg>;
/** Two lifelines and a message between them. */
export const SequenceIcon = () => <Svg><rect x="2" y="2" width="4" height="3" rx=".8" /><rect x="10" y="2" width="4" height="3" rx=".8" /><path d="M4 5v9M12 5v9M4 9.5h7.5m-2-2 2 2-2 2" /></Svg>;
export const Chevron = ({ open }: { open: boolean }) => <Svg size={12}><path d={open ? 'm4 6 4 4 4-4' : 'm6 4 4 4-4 4'} /></Svg>;
/** Points up: for a control whose menu opens above it. */
export const ChevronUpIcon = () => <Svg size={12}><path d="m4 10 4-4 4 4" /></Svg>;
export const ChevronRightIcon = ({ size = 12 }: { size?: number }) => <Svg size={size}><path d="m6 3.5 4.5 4.5L6 12.5" /></Svg>;
export const BackIcon = () => <Svg size={14}><path d="m10 3-5 5 5 5" /></Svg>;
export const StarIcon = ({ filled }: { filled: boolean }) => (
  <Svg>
    <path d="m8 2 1.8 3.8 4.2.5-3.1 2.9.8 4.1L8 11.3l-3.7 2 .8-4.1L2 6.3l4.2-.5z" fill={filled ? 'currentColor' : 'none'} />
  </Svg>
);
/** Lines at two depths, for formatting the source. */
export const FormatIcon = () => <Svg><path d="M2.5 3.5h11M5.5 6.5h8M5.5 9.5h8M2.5 12.5h11" /></Svg>;
export const UndoIcon = () => <Svg><path d="M5.5 3 2.5 6l3 3" /><path d="M2.5 6h7a4 4 0 0 1 0 8H7" /></Svg>;
export const RedoIcon = () => <Svg><path d="m10.5 3 3 3-3 3" /><path d="M13.5 6h-7a4 4 0 0 0 0 8H9" /></Svg>;
/** A panel docked on the right, for the inspector. */
export const InspectorIcon = () => <Svg><rect x="2" y="2.5" width="12" height="11" rx="1.5" /><path d="M9.5 2.5v11M11.25 5.5h.5M11.25 7.5h.5" /></Svg>;
export const SwapIcon = () => <Svg><path d="M2.5 5.5h11m-3-3 3 3-3 3M13.5 10.5h-11m3-3-3 3 3 3" /></Svg>;
export const CloseIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="m4 4 8 8M12 4l-8 8" /></Svg>;
export const CheckIcon = ({ size = 16 }: { size?: number }) => <Svg size={size}><path d="m3 8.5 3.5 3.5L13 4.5" /></Svg>;
export const SunIcon = () => <Svg size={14}><circle cx="8" cy="8" r="3" /><path d="M8 1.5v1.5M8 13v1.5M1.5 8H3M13 8h1.5M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M3.4 12.6l1.1-1.1M11.5 4.5l1.1-1.1" /></Svg>;
export const MoonIcon = () => <Svg size={14}><path d="M13.5 9.5A5.5 5.5 0 1 1 6.5 2.5a4.5 4.5 0 0 0 7 7z" /></Svg>;
export const AutoIcon = () => <Svg size={14}><rect x="2" y="3" width="12" height="8.5" rx="1.5" /><path d="M5.5 14h5M8 11.5V14" /></Svg>;

/** The app's mark (.github/assets/brand.html), in its fixed brand colours (tokens in styles.css). */
export const LogoMark = ({ size = 22 }: { size?: number }) => (
  <svg className="logo-mark" width={size} height={size} viewBox="32 32 448 448" aria-hidden="true">
    <rect x="35" y="35" width="442" height="442" rx="93" fill="var(--logo-bg)" stroke="var(--logo-line)" strokeWidth="6" />
    <rect x="100" y="110" width="150" height="108" rx="12" fill="var(--logo-fg)" />
    <path d="M100 122a12 12 0 0 1 12-12h126a12 12 0 0 1 12 12v22H100z" fill="var(--logo-accent)" />
    <rect x="262" y="292" width="150" height="108" rx="12" fill="var(--logo-fg)" />
    <path d="M262 304a12 12 0 0 1 12-12h126a12 12 0 0 1 12 12v22H262z" fill="var(--logo-accent)" />
    <path d="M175 218v128h60" fill="none" stroke="var(--logo-fg)" strokeWidth="16" />
    <path d="M232 330l30 16-30 16z" fill="var(--logo-fg)" />
  </svg>
);
