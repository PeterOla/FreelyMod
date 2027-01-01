const paths = {
  plus: "M12 5v14M5 12h14",
  history: "M3 4v6h6 M3 10a9 9 0 1 1 2 8M12 7v5l3 2",
  back: "M19 12H5m6-6-6 6 6 6",
  refresh: "M20 4v6h-6 M20 10a8 8 0 1 0 .2 5",
  minus: "M5 12h14",
  expand: "M5 6h14v12H5z",
  close: "m6 6 12 12M6 18 18 6",
  settings: "M10 2h4l.7 2.5 2 .9 2.4-1.1 2 3.5-1.8 1.8.2 2.4-.2 2.4 1.8 1.8-2 3.5-2.4-1.1-2 .9L14 22h-4l-.7-2.5-2-.9-2.4 1.1-2-3.5 1.8-1.8L4.5 12l.2-2.4-1.8-1.8 2-3.5 2.4 1.1 2-.9z M15.5 12a3.5 3.5 0 1 1-7 0 3.5 3.5 0 1 1 7 0",
  play: "M7 5v14l11-7z",
  pause: "M8 5v14m8-14v14",
  lines: "M4 5h16M4 10h11M4 15h16M4 20h9",
  chevron: "m6 9 6 6 6-6",
  spark: "M10 5Q10.7 13.3 19 14 10.7 14.7 10 23 9.3 14.7 1 14 9.3 13.3 10 5Z M18 1Q18.3 5.7 23 6 18.3 6.3 18 11 17.7 6.3 13 6 17.7 5.7 18 1Z",
  copy: "M11 9h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2h-8a2 2 0 0 1-2-2v-8a2 2 0 0 1 2-2ZM15 5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2",
  check: "m4 12 5 5L20 6",
  monitor: "M4 4h16q2 0 2 2v9q0 2-2 2H4q-2 0-2-2V6q0-2 2-2ZM12 17v4m-4 0h8",
  crop: "M6 3v13a2 2 0 0 0 2 2h13M3 6h13a2 2 0 0 1 2 2v13",
  arrow: "M12 20V4M5 11l7-7 7 7",
  file: "M5 2h9l5 5v15H5ZM14 2v6h5M9 12h6m-6 5h4",
  folder: "M2 5h7l2 3h11v12H2Z",
};

export function icon(element: SVGElement, name: keyof typeof paths): void {
  element.dataset.icon = name;
  element.setAttribute("viewBox", "0 0 24 24");
  element.setAttribute("aria-hidden", "true");
  const path = document.createElementNS("http://www.w3.org/2000/svg", "path");
  path.setAttribute("d", paths[name]);
  element.replaceChildren(path);
}

export function loadIcons(): void {
  for (const node of document.querySelectorAll<SVGElement>("svg[data-icon]")) {
    icon(node, node.dataset.icon as keyof typeof paths);
  }
}
