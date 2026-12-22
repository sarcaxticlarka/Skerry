type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

/** Tiny element builder: h("button", { class: "x", onclick }, "Text") */
export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props | null, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(props ?? {})) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith("on")) el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "value" || k === "checked") (el as unknown as Props)[k] = v;
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const c of children.flat()) if (c) el.append(c);
  return el;
}

/** SVG from trusted, in-code markup */
export function svg(viewBox: string, body: string, cls = ""): SVGSVGElement {
  const t = document.createElement("template");
  t.innerHTML = `<svg viewBox="${viewBox}" class="${cls}" aria-hidden="true">${body}</svg>`;
  return t.content.firstChild as SVGSVGElement;
}

/** Text that only touches the page when it changes: safe to call every frame */
export class Live {
  readonly el: HTMLElement;
  private was = "";
  constructor(cls: string, tag: "div" | "span" = "span") {
    this.el = h(tag, { class: cls });
  }
  set(text: string): void {
    if (text === this.was) return;
    this.was = text;
    this.el.textContent = text;
  }
}

/** A clock whose digits sit in fixed slots, so it doesn't jitter: the display face has no tabular figures */
export class Clock {
  readonly el: HTMLElement;
  private readonly slots: Live[] = [];
  constructor(cls = "") {
    this.el = h("span", { class: `clock ${cls}`, role: "timer" });
  }
  set(seconds: number): void {
    const text = formatTime(seconds);
    while (this.slots.length < text.length) {
      const l = new Live("");
      this.slots.push(l);
      this.el.append(l.el);
    }
    this.slots.forEach((l, i) => {
      const ch = text[i] ?? "";
      l.set(ch);
      l.el.className = ch === ":" || ch === "." ? "p" : "";
    });
  }
}

export function formatTime(s: number): string {
  const c = Math.floor(s * 100 + 1e-6), m = Math.floor(c / 6000);
  return `${m}:${String(Math.floor(c / 100) % 60).padStart(2, "0")}.${String(c % 100).padStart(2, "0")}`;
}
