// Title-bar buttons and the corner resize grip shared by both overlay windows.
export function wireChrome(): void {
  const api = window.freelymod;
  document.getElementById("minBtn")?.addEventListener("click", () => api.collapse());
  document.getElementById("closeBtn")?.addEventListener("click", () => api.hide());

  const handle = document.querySelector<HTMLElement>(".resize-handle");
  if (!handle) return;
  let start: { x: number; y: number; w: number; h: number } | null = null;

  handle.addEventListener("pointerdown", async (e) => {
    handle.setPointerCapture(e.pointerId);
    const origin = { x: e.screenX, y: e.screenY };
    const [w, h] = await api.getSize();
    start = { ...origin, w, h };
  });
  handle.addEventListener("pointermove", (e) => {
    if (!start) return;
    api.setSize(start.w + e.screenX - start.x, start.h + e.screenY - start.y);
  });
  const end = () => {
    start = null;
  };
  handle.addEventListener("pointerup", end);
  handle.addEventListener("pointercancel", end);
}
