// Making elements. Text only ever becomes text: there is no innerHTML in here,
// so a page's title can't become part of the panel.

type Child = Node | string | null | undefined | false;
type Props<K extends keyof HTMLElementTagNameMap> = Partial<
  Omit<HTMLElementTagNameMap[K], 'style' | 'children' | 'dataset' | 'innerHTML' | 'outerHTML'>
> & { aria?: Record<string, string>; data?: Record<string, string> };

export function el<K extends keyof HTMLElementTagNameMap>(
  name: K,
  props: Props<K> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const { aria, data, ...rest } = props;
  const made = document.createElement(name);
  Object.assign(made, rest);
  for (const [key, value] of Object.entries(aria ?? {})) made.setAttribute(key === 'role' ? key : `aria-${key}`, value);
  Object.assign(made.dataset, data);
  made.append(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return made;
}

/** Replace what is in an element, and keep the focus on what has the same data-key. */
export function fill(parent: HTMLElement, ...children: Child[]) {
  const active = document.activeElement;
  const key = active instanceof HTMLElement && parent.contains(active) ? active.dataset.key : undefined;
  parent.replaceChildren(...children.filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  if (!key) return;
  for (const found of parent.querySelectorAll<HTMLElement>('[data-key]')) {
    if (found.dataset.key === key) return found.focus({ preventScroll: true });
  }
}

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (Math.round(kb) < 1024) return `${Math.round(kb)} KB`;
  const mb = kb / 1024;
  return mb < 1023.95 ? `${mb.toFixed(1)} MB` : `${(mb / 1024).toFixed(1)} GB`;
}
