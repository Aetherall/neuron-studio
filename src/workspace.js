import { clamp } from "./math.js";

export function fitSideWidths(width, left, right) {
  const available = width - 280 - (left ? 6 : 0) - (right ? 6 : 0);
  if (!left) return { left: 0, right: Math.min(right, available) };
  if (!right) return { left: Math.min(left, available), right: 0 };
  const fittedLeft = clamp(left, 260, available - 300);
  return { left: fittedLeft, right: clamp(right, 300, available - fittedLeft) };
}

export function bindWorkspaceResize() {
  const app = document.querySelector(".app");
  const workspace = document.querySelector(".workspace");
  const header = document.querySelector(".header");
  const mobileContext = document.querySelector("#mobile-context");
  const resultsLimit = () =>
    Math.max(140, app.clientHeight - header.offsetHeight - mobileContext.offsetHeight - 140);
  const left = {
    handle: document.querySelector("#explore-resize"),
    pane: document.querySelector("#explore-panel"),
    property: "--explore-width",
    dimension: "width",
    coordinate: "clientX",
    direction: 1,
    increase: "ArrowRight",
    decrease: "ArrowLeft",
    minimum: 260,
    requested: 320,
    initial: () => 320,
  };
  const right = {
    handle: document.querySelector("#inspector-resize"),
    pane: document.querySelector("#inspector"),
    property: "--inspector-width",
    dimension: "width",
    coordinate: "clientX",
    direction: -1,
    increase: "ArrowLeft",
    decrease: "ArrowRight",
    minimum: 300,
    requested: 400,
    initial: () => 400,
  };
  const sideLimit = (other) =>
    Math.min(560, workspace.clientWidth - 286 - (other.hidden ? 0 : other.offsetWidth + 6));
  left.maximum = () => Math.max(left.minimum, sideLimit(right.pane));
  right.maximum = () => Math.max(right.minimum, sideLimit(left.pane));
  const panes = [
    left,
    right,
    {
      handle: document.querySelector("#results-resize"),
      pane: document.querySelector("#results-pane"),
      property: "--results-height",
      dimension: "height",
      coordinate: "clientY",
      direction: -1,
      increase: "ArrowUp",
      decrease: "ArrowDown",
      minimum: 220,
      maximum: resultsLimit,
      initial: () => app.clientHeight * 0.38,
    },
  ];
  const fitColumns = () => {
    if (matchMedia("(max-width: 900px)").matches) return;
    const fitted = fitSideWidths(
      workspace.clientWidth,
      left.pane.hidden ? 0 : left.requested,
      right.pane.hidden ? 0 : right.requested,
    );
    if (!left.pane.hidden) app.style.setProperty(left.property, `${fitted.left}px`);
    if (!right.pane.hidden) app.style.setProperty(right.property, `${fitted.right}px`);
  };

  for (const spec of panes) {
    const { handle, pane } = spec;
    let drag = null;
    const size = () => pane.getBoundingClientRect()[spec.dimension];
    const setSize = (value) => {
      const maximum = spec.maximum();
      const next = clamp(value, Math.min(spec.minimum, maximum), maximum);
      if (spec.dimension === "width") {
        spec.requested = next;
        fitColumns();
      } else {
        app.style.setProperty(spec.property, `${next}px`);
      }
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
      setSize(drag.size + (event[spec.coordinate] - drag.coordinate) * spec.direction);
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

  let resizeFrame = null;
  const updateLayout = () => {
    resizeFrame = null;
    fitColumns();
    app.style.setProperty("--results-max-height", `${resultsLimit()}px`);
    app.style.setProperty("--workspace-height", `${workspace.clientHeight}px`);
    app.style.setProperty("--header-bottom", `${header.offsetTop + header.offsetHeight}px`);
    for (const spec of panes) {
      const maximum = spec.maximum();
      spec.handle.setAttribute("aria-valuemin", String(Math.min(spec.minimum, maximum)));
      spec.handle.setAttribute("aria-valuemax", String(Math.round(maximum)));
      spec.handle.setAttribute(
        "aria-valuenow",
        String(Math.round(spec.pane.getBoundingClientRect()[spec.dimension])),
      );
    }
  };
  const observer = new ResizeObserver(() => {
    if (resizeFrame === null) resizeFrame = requestAnimationFrame(updateLayout);
  });
  for (const element of [app, workspace, header, mobileContext, ...panes.map(({ pane }) => pane)])
    observer.observe(element);
}
