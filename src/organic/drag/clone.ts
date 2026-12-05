// Visual copy of a live element (a composer bar, a title capsule) for a flight or a morph, so the moving thing
// shows exactly what was at rest: same words, same buttons, same material (U32). Every node's computed style is
// copied inline, so the copy looks the same outside its owner's CSS scope, and its content keeps its own width
// while the carrier around it changes shape (ARCHITECTURE rule 4: leaving content is clipped, never reflowed).

const SKIP = /^(transition|animation|will-change|pointer-events|cursor|user-select|-webkit-user-select|caret-color|outline)/;

function copyStyle(src: Element, dst: HTMLElement | SVGElement) {
  const cs = getComputedStyle(src);
  const parts: string[] = [];
  for (let i = 0; i < cs.length; i++) {
    const name = cs.item(i);
    if (SKIP.test(name)) continue;
    parts.push(`${name}:${cs.getPropertyValue(name)}`);
  }
  dst.setAttribute('style', parts.join(';'));
}

export interface Material {
  backgroundColor: string;
  backgroundImage: string;
  boxShadow: string;
  backdropFilter: string;
  border: string;
}

export interface Copy { node: HTMLElement; w: number; h: number; material: Material; radius: string }

const hasMaterial = (cs: CSSStyleDeclaration) => {
  const bf = cs.backdropFilter || cs.getPropertyValue('-webkit-backdrop-filter');
  return (bf && bf !== 'none') || (cs.backgroundColor !== 'rgba(0, 0, 0, 0)' && cs.backgroundColor !== 'transparent');
};

/** Copy `el` (a live element, possibly hidden by takeover) as a static visual. The material comes from the element
 *  that carries it: `el` itself, or its first descendant with a background or a backdrop filter (L1's bar keeps its
 *  glass on `.oc-bar-shape` inside `[data-bar]`). The copy keeps the words; the carrier draws the material. */
export function copyOf(el: HTMLElement): Copy {
  const r = el.getBoundingClientRect();
  const all = [el, ...Array.from(el.querySelectorAll<HTMLElement>('*'))];
  const matIndex = Math.max(0, all.findIndex(n => hasMaterial(getComputedStyle(n))));
  const matEl = all[matIndex];
  const cs = getComputedStyle(matEl);
  const material: Material = {
    backgroundColor: cs.backgroundColor,
    backgroundImage: cs.backgroundImage,
    boxShadow: cs.boxShadow,
    backdropFilter: cs.backdropFilter || cs.getPropertyValue('-webkit-backdrop-filter'),
    border: cs.border,
  };
  const node = el.cloneNode(true) as HTMLElement;
  // Pair source and copy nodes in document order and copy styles and form values.
  const srcAll = [el, ...Array.from(el.querySelectorAll('*'))];
  const dstAll = [node, ...Array.from(node.querySelectorAll('*'))] as (HTMLElement | SVGElement)[];
  for (let i = 0; i < srcAll.length && i < dstAll.length; i++) {
    const s = srcAll[i], d = dstAll[i];
    copyStyle(s, d);
    // No id and no data-* at all: a copy must never answer another lane's selector ([data-head-cap], [data-bar]...).
    d.removeAttribute('id');
    d.removeAttribute('tabindex');
    for (const attr of Array.from(d.attributes)) if (attr.name.startsWith('data-')) d.removeAttribute(attr.name);
    if (s instanceof HTMLTextAreaElement && d instanceof HTMLTextAreaElement) { d.value = s.value; d.textContent = s.value; d.scrollTop = s.scrollTop; }
    if (s instanceof HTMLInputElement && d instanceof HTMLInputElement) d.value = s.value;
  }
  // The material node keeps its shape but not its glass (the carrier draws that, once).
  const mat = dstAll[matIndex] as HTMLElement | undefined;
  if (mat && mat !== node) {
    mat.style.background = 'transparent';
    mat.style.boxShadow = 'none';
    mat.style.backdropFilter = 'none';
    mat.style.setProperty('-webkit-backdrop-filter', 'none');
    mat.style.opacity = '1';
  }
  // The root: a plain box at its own size; the carrier draws the material and the shape.
  const st = node.style;
  st.position = 'absolute';
  st.left = '0px';
  st.top = '0px';
  st.margin = '0';
  st.transform = 'none';
  st.opacity = '1';
  st.visibility = 'visible';
  st.width = `${r.width}px`;
  st.height = `${r.height}px`;
  st.background = 'transparent';
  st.boxShadow = 'none';
  st.backdropFilter = 'none';
  st.setProperty('-webkit-backdrop-filter', 'none');
  st.borderColor = 'transparent';
  st.filter = 'none';
  node.setAttribute('aria-hidden', 'true');
  node.setAttribute('data-l4-copy', '');
  node.setAttribute('inert', '');
  return { node, w: r.width, h: r.height, material, radius: getComputedStyle(matEl).borderRadius };
}

export function applyMaterial(el: HTMLElement, m: Material | null) {
  const st = el.style;
  if (!m) {
    st.backgroundColor = ''; st.backgroundImage = ''; st.boxShadow = ''; st.backdropFilter = '';
    st.setProperty('-webkit-backdrop-filter', ''); st.border = '';
    return;
  }
  st.backgroundColor = m.backgroundColor;
  st.backgroundImage = m.backgroundImage;
  st.boxShadow = m.boxShadow;
  st.backdropFilter = m.backdropFilter;
  st.setProperty('-webkit-backdrop-filter', m.backdropFilter);
  st.border = m.border;
}
