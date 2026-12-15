import type { TvKey } from './tvKeys';

/** Home-screen keys when the sidebar is not selected. */
export function homeScreenAction(key: TvKey | null, storyOpen: boolean): 'story' | 'home' | 'sidebar' | null {
  if (storyOpen && (key === 'up' || key === 'back')) return 'home';
  if (key === 'left') return 'sidebar';
  if (!storyOpen && (key === 'down' || key === 'ok')) return 'story';
  return null;
}
