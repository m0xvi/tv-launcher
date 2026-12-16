import type { CustomGuideNode } from '../../server/types';

/** Real child indexes are used in path; an optional synthetic card exposes the full section text. */
export function customGuideLevel(roots: CustomGuideNode[], path: number[]): {
  parent: CustomGuideNode | null; items: CustomGuideNode[]; offset: number;
} {
  let parent: CustomGuideNode | null = null;
  let children = roots;
  for (const index of path) {
    const next: CustomGuideNode | undefined = children[index];
    if (!next) return { parent: null, items: roots, offset: 0 };
    parent = next;
    children = next.children;
  }
  if (parent?.description.trim()) {
    return {
      parent,
      offset: 1,
      items: [{ id: `overview-${parent.id}`, title: `О разделе «${parent.title}»`, description: parent.description, children: [] }, ...children],
    };
  }
  return { parent, items: children, offset: 0 };
}
