import { ACTIONS, DEFAULT_BINDINGS, keyName, type Action } from "../engine/input.ts";
import type { FrameCap, Quality, Save } from "../engine/save.ts";
import { h } from "./dom.ts";

const ACTION_NAMES: Record<Action, string> = {
  left: "Left", right: "Right", up: "Up, accelerate", down: "Down, brake", act: "Jump, hop, handbrake, boost", reset: "Recover", pause: "Pause",
  gearUp: "Gear up, sprint, or take a job", gearDown: "Gear down, sprint, or radio", wing: "Open the wing, or a door", camera: "Change view", pit: "Call a pit stop",
};

/** The settings sheet, opened from the island and from the pause menu alike */
export function settingsSheet(save: Save, o: { change(): void; close(): void; reset(): void; playing: boolean }): HTMLElement {
  const s = save.data.settings;
  const commit = () => {
    save.write();
    o.change();
  };
  const slider = (label: string, key: "master" | "music" | "effects") => {
    const out = h("output", null, `${Math.round(s[key] * 100)}`);
    return h("label", { class: "row" }, h("span", null, label), h("input", {
      type: "range", min: 0, max: 100, step: 5, value: String(Math.round(s[key] * 100)),
      oninput: (e: Event) => {
        s[key] = Number((e.target as HTMLInputElement).value) / 100;
        out.textContent = (e.target as HTMLInputElement).value;
        commit();
      },
    }), out);
  };
  const toggle = (label: string, note: string, get: () => boolean, set: (v: boolean) => void) =>
    h("label", { class: "row" }, h("span", null, label, note ? h("small", null, note) : null), h("input", {
      type: "checkbox", class: "switch", role: "switch", checked: get(),
      onchange: (e: Event) => {
        set((e.target as HTMLInputElement).checked);
        commit();
      },
    }));

  const quality = h("fieldset", { class: "row choice" }, h("legend", null, "Graphics", h("small", null, o.playing ? "Shadows and scenery change from the next level" : "Auto lowers the resolution if frames run slow")),
    (["auto", "low", "medium", "high"] as Quality[]).map((q) => h("label", null, h("input", {
      type: "radio", name: "quality", value: q, checked: s.quality === q,
      onchange: () => {
        s.quality = q;
        commit();
      },
    }), h("span", null, q[0].toUpperCase() + q.slice(1)))));

  const frames = h("fieldset", { class: "row choice" }, h("legend", null, "Frames a second", h("small", null, "Auto uses all your screen can show when there is power to spare. 30 keeps a laptop coolest")),
    ([[-1, "Auto"], [30, "30"], [60, "60"], [0, "All"]] as [FrameCap, string][]).map(([v, label]) => h("label", null, h("input", {
      type: "radio", name: "fps", value: String(v), checked: s.rate === v,
      onchange: () => {
        s.rate = v;
        commit();
      },
    }), h("span", null, label))));

  const keys = h("div", { class: "keys" });
  const drawKeys = () => {
    keys.replaceChildren(...ACTIONS.map((a) => h("div", { class: "row" }, h("span", null, ACTION_NAMES[a]), h("button", {
      class: "key", type: "button", "aria-label": `Change key for ${ACTION_NAMES[a]}`,
      onclick: (e: Event) => listen(a, e.currentTarget as HTMLElement),
    }, s.bindings[a].map(keyName).join("  or  ")))), h("button", {
      class: "link", type: "button",
      onclick: () => {
        s.bindings = structuredClone(DEFAULT_BINDINGS);
        commit();
        drawKeys();
      },
    }, "Put the keys back as they were"));
  };
  const listen = (a: Action, el: HTMLElement) => {
    el.textContent = "Press a key";
    el.classList.add("listening");
    const stop = () => {
      removeEventListener("keydown", got, true);
      removeEventListener("pointerdown", away, true);
      const at = ACTIONS.indexOf(a);
      drawKeys();
      keys.querySelectorAll<HTMLElement>(".key")[at]?.focus();
    };
    const got = (e: KeyboardEvent) => {
      e.preventDefault();
      e.stopImmediatePropagation();
      // Escape always pauses, so it can't be given away; pressing it here just cancels
      if (e.code !== "Escape") {
        const old = s.bindings[a];
        // A key does one thing: whatever had it takes this action's old key instead
        for (const other of ACTIONS) {
          if (other !== a && s.bindings[other].includes(e.code)) {
            s.bindings[other] = s.bindings[other].filter((c) => c !== e.code);
            if (!s.bindings[other].length) s.bindings[other] = [old[0]];
          }
        }
        s.bindings[a] = a === "pause" ? ["Escape", e.code] : [e.code];
        commit();
      }
      stop();
    };
    const away = () => stop();
    addEventListener("keydown", got, true);
    setTimeout(() => addEventListener("pointerdown", away, true));
  };
  drawKeys();

  const danger = h("div", { class: "row danger" });
  const ask = () => danger.replaceChildren(h("span", null, "Erase every level, mark, best time, point and purchase on this device?"), h("button", { class: "btn red", type: "button", onclick: () => {
    o.reset();
    danger.replaceChildren(h("span", null, "Progress erased. Your settings are as they were."));
  } }, "Erase"), h("button", { class: "btn plain", type: "button", onclick: calm }, "Keep it"));
  const calm = () => danger.replaceChildren(h("span", null, "Progress", h("small", null, save.persistent ? "Kept in this browser, on this device" : "This browser won't store data, so progress lasts until you close the tab")), h("button", { class: "btn plain", type: "button", onclick: ask, "data-reset": true }, "Erase progress"));
  calm();

  return h("div", { class: "sheet", role: "dialog", "aria-modal": "true", "aria-label": "Settings" },
    h("header", null, h("h2", null, "Settings"), h("button", { class: "btn ink", type: "button", "data-back": true, onclick: o.close }, "Done")),
    h("div", { class: "cols" },
      h("section", null, h("h3", null, "Sound"), toggle("Mute", "", () => s.muted, (v) => (s.muted = v)), slider("Overall", "master"), slider("Music", "music"), slider("Effects", "effects"),
        h("h3", null, "Picture"), quality, frames, toggle("Camera shake", "", () => s.shake, (v) => (s.shake = v)),
        h("h3", null, "Driving and riding"), toggle("Driving help", "Brakes that never lock, and a steadying hand on the wheel or the bars", () => s.steerHelp, (v) => (s.steerHelp = v))),
      h("section", null, h("h3", null, "Keys"), keys, h("p", { class: "fine" }, "A gamepad works too: stick or d-pad, triggers, A, Y and Start. In a race, the bumpers change gear, X opens the wing, B changes the view and Back calls a pit stop."), h("h3", null, "Save"), danger)));
}
