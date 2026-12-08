// The Export dialog: what to export on top (the whole diagram, or the part selected); the format
// on the left, its settings in the middle, and on the right a live preview with the output's size
// in pixels and in bytes. Copy and Export in the footer. The settings are kept across visits as
// they change; nothing is copied or written until a footer button is pressed.
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { scopeSubject, type ExportFormat, type ExportScope } from './actions';
import { BACKGROUNDS, MARGIN, SCALES, pngScale, rasterize, renderSvg, sceneView, type Background, type ExportOptions, type Scene } from './exportImage';
import { CloseIcon } from './icons';
import { useStoredObject } from './stored';
import { errorMessage } from './textEdits';
import { Checkbox } from './ui/Check';
import { Dialog, DialogTitle } from './ui/Dialog';
import { Radio, RadioGroup } from './ui/RadioGroup';
import { Tip } from './ui/Tooltip';

/** A file format the dialog offers. */
type Format = Extract<ExportFormat, 'svg' | 'png' | SourceFormat>;
/** A format that writes text, not a picture. */
export type SourceFormat = Extract<ExportFormat, 'puml' | 'mmd'>;

const IMAGES: { id: Format; label: string }[] = [{ id: 'svg', label: 'SVG' }, { id: 'png', label: 'PNG' }];
const SOURCES: { id: SourceFormat; label: string; note: string }[] = [
  { id: 'puml', label: 'PlantUML', note: 'The diagram’s text, exactly as written: comments and formatting included.' },
  {
    id: 'mmd', label: 'Mermaid',
    note: 'The diagram in Mermaid’s language. What Mermaid cannot draw stays as %% comments; layout and colours are left out.',
  },
];
const GROUPS = [{ group: 'Image', formats: IMAGES }, { group: 'Source', formats: SOURCES }];
const FORMATS = GROUPS.flatMap((g) => g.formats);

/** What the dialog remembers: the format last picked and the picture settings. */
export type ExportSettings = ExportOptions & { format: Format };

const KEY = 'umlaut.export';
const MARGINS = { min: 0, max: 96, step: 8 };

/** The settings stored, each one checked, else the defaults (the background: the app's theme). */
function parse(s: Partial<Record<keyof ExportSettings, unknown>>, theme: Background): ExportSettings {
  const one = <T,>(v: unknown, allowed: readonly T[], fallback: T) => (allowed.includes(v as T) ? (v as T) : fallback);
  const margin = typeof s.margin === 'number' && s.margin >= MARGINS.min && s.margin <= MARGINS.max ? s.margin : MARGIN;
  return {
    format: one(s.format, FORMATS.map((f) => f.id), 'svg'),
    background: one(s.background, BACKGROUNDS.map(([b]) => b), theme),
    scale: one(s.scale, SCALES, 2),
    embedFonts: s.embedFonts === true,
    margin,
  };
}

/** The export settings, kept across visits when the browser allows it. */
export const useExportSettings = (theme: Background) => useStoredObject<ExportSettings>(KEY, (s) => parse(s, theme));

/** A scope's name in the dialog's scope switch. */
const scopeLabel = (s: ExportScope) => {
  const subject = scopeSubject(s) ?? 'whole diagram';
  return subject[0].toUpperCase() + subject.slice(1);
};

const formatBytes = (n: number) =>
  n < 1024 ? `${n} B` : n < 1024 * 1024 ? `${(n / 1024).toFixed(1)} KB` : `${(n / 1024 / 1024).toFixed(1)} MB`;

/** The preview's picture: its SVG, fonts inside (so it draws them as an image, and a PNG is
 *  drawn from it), and that as a URL. */
type Picture = { svg: string; url: string } | { error: string };

interface Props {
  /** The part the selection names, if any: offered beside the whole diagram, and picked first. */
  part: ExportScope | null;
  /** What a picture of `scope` draws. */
  scene(scope: ExportScope): Scene;
  /** The text a source format writes. */
  source(format: SourceFormat): string;
  /** The file's name for `scope`, without its extension. */
  fileName(scope: ExportScope): string;
  settings: ExportSettings;
  onSettings(change: Partial<ExportSettings>): void;
  /** Copies or saves; true when done (the dialog then closes). */
  onExport(format: ExportFormat, scope: ExportScope): Promise<boolean>;
  onClose(): void;
}

export function ExportDialog({ part, scene: sceneOf, source: sourceOf, fileName, settings, onSettings, onExport, onClose }: Props) {
  const [scope, setScope] = useState<ExportScope>(part ?? { kind: 'all' });
  const { format, background, scale, embedFonts, margin } = settings;
  const sourceFormat = SOURCES.find((f) => f.id === format);
  const picture = !sourceFormat;
  // The dialog is modal: the text does not change under it.
  const source = useMemo(() => (sourceFormat ? sourceOf(sourceFormat.id) : ''), [sourceFormat]);
  // The dialog is modal: the diagram does not change under it.
  const scene = useMemo(() => sceneOf(scope), [scope]);
  const view = useMemo(() => sceneView(scene, null, margin), [scene, margin]);
  const [shown, setShown] = useState<Picture | null>(null);
  const [bytes, setBytes] = useState<number | null>(null);
  const [busy, setBusy] = useState(false);
  const go = useRef<HTMLButtonElement>(null);

  // The preview follows what changes the drawing, after a pause in dragging the margin.
  useEffect(() => {
    if (!picture) return;
    let live = true;
    let url: string | null = null;
    const timer = setTimeout(async () => {
      try {
        const svg = await renderSvg(scene, { background, margin, embedFonts: true });
        if (!live) return;
        url = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml' }));
        setShown({ svg, url });
      } catch (e) {
        if (live) setShown({ error: errorMessage(e) });
      }
    }, 100);
    return () => {
      live = false;
      clearTimeout(timer);
      // After the next picture replaces it.
      if (url) setTimeout(() => URL.revokeObjectURL(url!), 1000);
    };
  }, [picture, scene, background, margin]);

  // The file's size: what Export writes, measured from the preview's picture.
  const svg = shown && 'svg' in shown ? shown.svg : null;
  useEffect(() => {
    setBytes(null);
    if (!picture) return setBytes(new Blob([source]).size);
    if (!svg) return;
    let live = true;
    // Out of the effect: renderSvg renders with flushSync, which React refuses during one.
    const timer = setTimeout(async () => {
      try {
        const size = format === 'png' ? (await rasterize(svg, view, scale)).size
          : new Blob([embedFonts ? svg : await renderSvg(scene, { background, margin, embedFonts })]).size;
        if (live) setBytes(size);
      } catch { /* Export says why */ }
    });
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [svg, format, source, embedFonts, scale]);

  const s = format === 'png' ? pngScale(view, scale) : 1;
  const size = { width: Math.round(view.width * s), height: Math.round(view.height * s) };
  // The source is always the whole diagram.
  const target: ExportScope = picture ? scope : { kind: 'all' };
  const name = `${fileName(target)}.${format}`;
  const run = async (copy: boolean) => {
    setBusy(true);
    const done = await onExport(copy ? `copy-${format}` : format, target);
    setBusy(false);
    if (done) onClose();
  };

  return (
    <Dialog className="export-dialog" onClose={onClose} initialFocus={go}>
      <div className="dialog-head export-head">
        <DialogTitle render={<h1 />}>Export</DialogTitle>
        {/* The source is always the whole diagram. */}
        {part && picture && (
          <RadioGroup className="segmented export-scope" aria-label="What to export" value={scope} onChange={setScope}>
            {[{ kind: 'all' } as const, part].map((s) => <Radio key={s.kind} value={s}>{scopeLabel(s)}</Radio>)}
          </RadioGroup>
        )}
        <Tip label="Close"><button type="button" className="icon-btn" aria-label="Close export" onClick={onClose}><CloseIcon /></button></Tip>
      </div>
      <div className="export-body">
        <RadioGroup className="export-formats" aria-label="Format" value={format} onChange={(f) => onSettings({ format: f })}>
          {GROUPS.map(({ group, formats }) => (
            <div key={group} className="export-group">
              <div className="palette-heading" aria-hidden="true">{group}</div>
              {formats.map((f) => (
                <Radio key={f.id} value={f.id} className="export-format">{f.label}<small>.{f.id}</small></Radio>
              ))}
            </div>
          ))}
        </RadioGroup>
        <div className="export-settings" role="group" aria-label={`${FORMATS.find((f) => f.id === format)!.label} settings`}>
          {picture ? (
            <>
              <Row label="Background">
                <RadioGroup className="segmented" aria-label="Background" value={background} onChange={(b) => onSettings({ background: b })}>
                  {BACKGROUNDS.map(([b, label]) => <Radio key={b} value={b}>{label}</Radio>)}
                </RadioGroup>
              </Row>
              {format === 'png' && (
                <Row label="Scale" hint="2× stays sharp on high-density screens and in slides.">
                  <RadioGroup className="segmented" aria-label="Scale" value={scale} onChange={(v) => onSettings({ scale: v })}>
                    {SCALES.map((v) => <Radio key={v} value={v}>{v}×</Radio>)}
                  </RadioGroup>
                </Row>
              )}
              <label className="export-row">
                <span>Margin</span>
                <span className="export-range">
                  <input type="range" {...MARGINS} value={margin} onChange={(e) => onSettings({ margin: Number(e.target.value) })} />
                  <output>{margin} px</output>
                </span>
              </label>
              {format === 'svg' && (
                <label className="export-check">
                  <Checkbox checked={embedFonts} onChange={(v) => onSettings({ embedFonts: v })} />
                  <span>Embed fonts<small>Puts the fonts in the file, so the text looks the same where they are not installed.</small></span>
                </label>
              )}
            </>
          ) : (
            <p className="export-note">{sourceFormat?.note}</p>
          )}
        </div>
        <div className="export-preview">
          <div className="export-preview-info" aria-live="polite">
            <b data-testid="export-size">{picture ? `${size.width} × ${size.height} px` : `${source.split('\n').length - (source.endsWith('\n') ? 1 : 0)} lines`}</b>
            <span data-testid="export-bytes">{bytes === null ? 'measuring…' : formatBytes(bytes)}</span>
          </div>
          <div className="export-stage">
            {!picture ? (
              <pre className="export-source">{source}</pre>
            ) : shown && 'error' in shown ? (
              <p className="export-empty">{shown.error}</p>
            ) : shown && (
              <img src={shown.url} alt={`Preview of ${scope.kind === 'all' ? 'the diagram' : scopeLabel(scope)}`} className={`export-paper${background === 'transparent' ? ' clear' : ''}`} />
            )}
          </div>
        </div>
      </div>
      <div className="dialog-foot export-foot">
        <div className="export-dest">File <code>{name}</code></div>
        <button type="button" onClick={onClose}>Cancel</button>
        <button type="button" disabled={busy} onClick={() => void run(true)}>Copy</button>
        <button type="button" ref={go} className="primary" disabled={busy} onClick={() => void run(false)}>Export</button>
      </div>
    </Dialog>
  );
}

function Row({ label, hint, children }: { label: string; hint?: ReactNode; children: ReactNode }) {
  return (
    <div className="export-row">
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </div>
  );
}
