// Paint helpers for SVG drawn from the theme tokens: as CSS variables on the page, as their
// values in an exported file.

/** Reads the tokens of styles.css (colours, font stacks) by name. */
export type Tokens = (name: string) => string;

/** The tokens as CSS variables: for SVG drawn in the page, which follows the theme. */
export const cssTokens: Tokens = (name) => `var(--${name})`;

/** SVG paint for a CSS colour: `rgba()` split into colour and opacity, which every SVG reader
 *  understands. */
export function paint(color: string, opacity = 1): [string, number | undefined] {
  const m = color.match(/^rgba\(\s*([\d.]+)[\s,]+([\d.]+)[\s,]+([\d.]+)[\s,/]+([\d.]+)\s*\)$/);
  const [c, a] = m ? [`rgb(${m[1]}, ${m[2]}, ${m[3]})`, Number(m[4])] : [color, 1];
  return [c, a * opacity === 1 ? undefined : +(a * opacity).toFixed(3)];
}
export const fill = (color: string, opacity?: number) => {
  const [c, o] = paint(color, opacity);
  return { fill: c, fillOpacity: o };
};
export const stroke = (color: string, opacity?: number) => {
  const [c, o] = paint(color, opacity);
  return { stroke: c, strokeOpacity: o };
};

/** Baseline of a line of `size` px text centred on `y` (the bundled fonts' metrics). */
export const baseline = (y: number, size: number) => y + size * 0.36;

/** Font attributes of text in the UI font, from the tokens `t` gives. */
export const sansFont = (t: Tokens) => (size: number, weight?: number, italic?: boolean) =>
  ({ fontFamily: t('sans'), fontSize: size, fontWeight: weight, fontStyle: italic ? 'italic' : undefined });

/** Fill tokens of frames by nesting depth (depth % 3); nested frames stack on their parents' fill. */
export const FRAME_FILLS = ['package-fill', 'package-fill-1', 'package-fill-2'];
