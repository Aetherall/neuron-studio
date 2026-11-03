import { clamp } from "./math.js";

export function bindWorkspaceResize() {
  const app = document.querySelector(".app");
  const workspace = document.querySelector(".workspace");
  const header = document.querySelector(".header");
  const toolbar = document.querySelector(".workspace-toolbar");
  const resultsLimit = () =>
    Math.max(140, app.clientHeight - header.offsetHeight - toolbar.offsetHeight - 140);
  const panes = [
    {
      handle: document.querySelector("#inspector-resize"),
      pane: document.querySelector("#inspector"),
      property: "--inspector-width",
      dimension: "width",
      coordinate: "clientX",
      increase: "ArrowLeft",
      decrease: "ArrowRight",
      minimum: 300,
      maximum: () => Math.max(300, Math.min(560, workspace.clientWidth - 320)),
      initial: () => 350,
    },
    {
      handle: document.querySelector("#results-resize"),
      pane: document.querySelector("#results-pane"),
      property: "--results-height",
      dimension: "height",
      coordinate: "clientY",
      increase: "ArrowUp",
      decrease: "ArrowDown",
      minimum: 220,
      maximum: resultsLimit,
      initial: () => app.clientHeight * 0.38,
    },
  ];

  for (const spec of panes) {
    const { handle, pane } = spec;
    let drag = null;
    const size = () => pane.getBoundingClientRect()[spec.dimension];
    const setSize = (value) => {
      const maximum = spec.maximum();
      const next = clamp(value, Math.min(spec.minimum, maximum), maximum);
      app.style.setProperty(spec.property, `${next}px`);
      handle.setAttribute("aria-valuenow", String(Math.round(next)));
    };
    handle.addEventListener("pointerdown", (event) => {
      if (!event.isPrimary || event.button !== 0) return;
      event.preventDefault();
      drag = { pointer: event.pointerId, coordinate: event[spec.coordinate], size: size() };
      handle.setPointerCapture(event.pointerId);
      handle.classList.add("resizing");
      handle.focus();
    });
    handle.addEventListener("pointermove", (event) => {
      if (!drag || drag.pointer !== event.pointerId) return;
      setSize(drag.size + drag.coordinate - event[spec.coordinate]);
    });
    const finish = () => {
      drag = null;
      handle.classList.remove("resizing");
    };
    handle.addEventListener("pointerup", finish);
    handle.addEventListener("pointercancel", finish);
    handle.addEventListener("lostpointercapture", finish);
    handle.addEventListener("dblclick", () => setSize(spec.initial()));
    handle.addEventListener("keydown", (event) => {
      let next;
      switch (event.key) {
        case spec.increase:
          next = size() + 24;
          break;
        case spec.decrease:
          next = size() - 24;
          break;
        case "Home":
          next = spec.minimum;
          break;
        case "End":
          next = spec.maximum();
          break;
        default:
          return;
      }
      event.preventDefault();
      event.stopPropagation();
      setSize(next);
    });
  }

  const observer = new ResizeObserver(() => {
    app.style.setProperty("--results-max-height", `${resultsLimit()}px`);
    for (const spec of panes) {
      const maximum = spec.maximum();
      spec.handle.setAttribute("aria-valuemin", String(Math.min(spec.minimum, maximum)));
      spec.handle.setAttribute("aria-valuemax", String(Math.round(maximum)));
      spec.handle.setAttribute(
        "aria-valuenow",
        String(Math.round(spec.pane.getBoundingClientRect()[spec.dimension])),
      );
    }
  });
  for (const element of [app, header, toolbar, ...panes.map(({ pane }) => pane)]) observer.observe(element);
}
