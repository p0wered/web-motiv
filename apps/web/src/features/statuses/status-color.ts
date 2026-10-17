import { isPaletteColor, type StatusColor } from '@webmotiv/shared';
import type { CSSProperties } from 'react';

/**
 * Атрибуты цвета статуса для элемента с bg-(--st-bg), text-(--st-fg), bg-(--st-dot): цвет
 * палитры – через data-status, свой – через переменную --st-custom (index.css).
 */
export function statusColorProps(color: StatusColor): {
  'data-status': string;
  style?: CSSProperties;
} {
  if (isPaletteColor(color)) return { 'data-status': color };
  return { 'data-status': 'custom', style: { '--st-custom': color } as CSSProperties };
}
