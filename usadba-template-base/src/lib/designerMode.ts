// A missing endpoint is compatible with older installations, which used direct saves.
// Any other failure is not treated as permission to use the legacy editor.
export async function fetchDesignerReviewMode(signal: AbortSignal): Promise<boolean> {
  const response = await fetch('/api/designer/mode', { signal, cache: 'no-store', credentials: 'omit', redirect: 'error' });
  if (response.status === 404) return false;
  if (!response.ok) throw new Error('Designer mode unavailable');
  const data: unknown = await response.json();
  if (!data || typeof data !== 'object' || Array.isArray(data) || typeof (data as { reviewOnly?: unknown }).reviewOnly !== 'boolean') throw new Error('Invalid designer mode');
  return (data as { reviewOnly: boolean }).reviewOnly;
}
