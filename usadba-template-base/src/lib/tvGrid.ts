/** D-pad movement stays within its row and never wraps to an unrelated item. */
export function moveGrid(index: number, count: number, columns: number, direction: 'left' | 'right' | 'up' | 'down'): number {
  if (count <= 0 || columns <= 0) return 0;
  const current = Math.max(0, Math.min(index, count - 1));
  if (direction === 'left') return current % columns > 0 ? current - 1 : current;
  if (direction === 'right') return current % columns < columns - 1 && current + 1 < count ? current + 1 : current;
  if (direction === 'up') return current >= columns ? current - columns : current;
  const nextRowStart = (Math.floor(current / columns) + 1) * columns;
  return nextRowStart < count ? Math.min(current + columns, count - 1) : current;
}
