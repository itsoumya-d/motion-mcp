/** Small DOM helpers. Text always goes in as text, never as markup. */

export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`#${id} is missing from index.html`);
  return element as T;
}

/** Reads one line out to screen readers. */
export function announce(text: string): void {
  byId("announcer").textContent = text;
}

type Child = Node | string | null | undefined | false;

export function el<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string> = {},
  ...children: Child[]
): HTMLElementTagNameMap[K] {
  const element = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
  element.append(...children.filter((child): child is Node | string => Boolean(child)));
  return element;
}

export function svgEl(tag: string, attributes: Record<string, string | number> = {}, text?: string): SVGElement {
  const element = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, String(value));
  if (text !== undefined) element.textContent = text;
  return element;
}

/**
 * Copies text and reports the result on the button. Without clipboard access
 * the text gets selected instead, so the usual shortcut still works.
 */
export async function copyFrom(button: HTMLButtonElement, text: string, source: HTMLElement): Promise<void> {
  const label = (button.dataset.label ??= button.textContent ?? "Copy");
  let done = "Copied";
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const selection = window.getSelection();
    selection?.selectAllChildren(source);
    done = "Selected, now copy it";
  }
  button.textContent = done;
  announce(done);
  window.setTimeout(() => {
    button.textContent = label;
  }, 2000);
}
