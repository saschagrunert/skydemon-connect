/**
 * The page's elements: made here, never by a text of HTML, so that a name
 * of a pilot's file is only ever a text.
 */

/**
 * What an element is made with: a class, attributes by their names, true
 * for one without a value, handlers as onclick and the like, and what is
 * left out with undefined, null or false. style is an object of CSS's
 * names, custom ones too, as the page's policy refuses the attribute.
 *
 * @typedef {Record<string, unknown> & { style?: Record<string, string> }} Attributes
 */

/** @typedef {Node | string | number | null | undefined | false} Part */

/**
 * What an element holds: nodes and texts, also in lists. What is missing
 * is left out.
 *
 * @typedef {Part | Child[]} Child
 */

/**
 * An element of HTML, e.g. h("p", { class: "facts" }, "74 NM").
 *
 * @template {keyof HTMLElementTagNameMap} T
 * @param {T} tag
 * @param {Attributes | null} [attributes]
 * @param {Child[]} children
 * @returns {HTMLElementTagNameMap[T]}
 */
export function h(tag, attributes, ...children) {
  return filled(document.createElement(tag), attributes, children);
}

/**
 * An element of SVG, alike.
 *
 * @template {keyof SVGElementTagNameMap} T
 * @param {T} tag
 * @param {Attributes | null} [attributes]
 * @param {Child[]} children
 * @returns {SVGElementTagNameMap[T]}
 */
export function s(tag, attributes, ...children) {
  return filled(
    document.createElementNS("http://www.w3.org/2000/svg", tag),
    attributes,
    children,
  );
}

/**
 * Puts children into an element, instead of all it holds.
 *
 * @template {Element} E
 * @param {E} element
 * @param {Child[]} children
 */
export function fill(element, ...children) {
  element.replaceChildren(...nodes(children));
  return element;
}

/**
 * As fill, but for an element that holds the same already: that stays as
 * it is. For what a screen reader reads out as it changes, so not for what
 * can be tapped, as only what is seen is compared.
 *
 * @param {Element} element
 * @param {Child[]} children
 */
export function refill(element, ...children) {
  const next = document.createDocumentFragment();
  next.append(...nodes(children));
  const { childNodes: now } = element;
  const isSame =
    now.length === next.childNodes.length &&
    [...next.childNodes].every((node, i) => node.isEqualNode(now[i]));
  if (!isSame) {
    element.replaceChildren(next);
  }
}

/**
 * As fill, but what the element holds of the parts already isn't taken out in
 * between.
 *
 * @param {Element} element
 * @param {Child[]} parts
 */
export function hold(element, parts) {
  const wanted = nodes(parts).map((part) =>
    typeof part === "string" ? document.createTextNode(part) : part,
  );
  for (const old of [...element.childNodes]) {
    if (!wanted.some((part) => part === old)) {
      old.remove();
    }
  }
  wanted.forEach((part, i) => {
    if (element.childNodes[i] !== part) {
      element.insertBefore(part, element.childNodes[i] ?? null);
    }
  });
}

/**
 * The element a selector finds in root, which must be there.
 *
 * @param {string} selector
 * @param {ParentNode} [root]
 * @returns {HTMLElement}
 */
export function find(selector, root = document) {
  const found = root.querySelector(selector);
  if (!(found instanceof HTMLElement)) {
    throw new Error("no " + selector);
  }
  return found;
}

/**
 * @template {Element} E
 * @param {E} element
 * @param {Attributes | null | undefined} attributes
 * @param {Child[]} children
 */
function filled(element, attributes, children) {
  for (const [name, value] of Object.entries(attributes ?? {})) {
    set(element, name, value);
  }
  element.append(...nodes(children));
  return element;
}

/**
 * @param {Element} element
 * @param {string} name
 * @param {unknown} value
 */
function set(element, name, value) {
  if (value === undefined || value === null || value === false) {
    return;
  }
  if (typeof value === "function") {
    element.addEventListener(
      name.replace(/^on/, ""),
      /** @type {EventListener} */ (value),
    );
  } else if (name === "style") {
    const { style } = /** @type {HTMLElement} */ (element);
    for (const [property, text] of Object.entries(value)) {
      style.setProperty(property, text);
    }
  } else {
    element.setAttribute(name, value === true ? "" : String(value));
  }
}

/**
 * @param {Child[]} children
 * @returns {(Node | string)[]}
 */
function nodes(children) {
  return children.flatMap((child) => {
    if (Array.isArray(child)) {
      return nodes(child);
    }
    if (child === null || child === undefined || child === false) {
      return [];
    }
    return [typeof child === "number" ? String(child) : child];
  });
}
