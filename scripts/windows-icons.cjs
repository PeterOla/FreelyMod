// Package the approved PNG at Windows shell icon resolutions.
const fs = require("node:fs");
const path = require("node:path");
const { app, nativeImage } = require("electron");
const assets = path.resolve(__dirname, "../app/assets");
app.setPath("userData", fs.mkdtempSync(path.join(app.getPath("temp"), "saykite-icon-")));
app.whenReady().then(() => {
  const image = nativeImage.createFromPath(path.join(assets, "saykite.png"));
  if (image.isEmpty()) throw new Error("Missing Saykite artwork");
  const sizes = [16, 20, 24, 32, 40, 48, 64, 128, 256];
  const directory = Buffer.alloc(6 + 16 * sizes.length);
  directory.writeUInt16LE(1, 2);
  directory.writeUInt16LE(sizes.length, 4);
  let offset = directory.length;
  const frames = sizes.map((width, i) => {
    const png = image.resize({ width, height: width, quality: "best" }).toPNG();
    const pos = 6 + 16 * i;
    directory[pos] = directory[pos + 1] = width % 256;
    directory.writeUInt16LE(1, pos + 4);
    directory.writeUInt16LE(32, pos + 6);
    directory.writeUInt32LE(png.length, pos + 8);
    directory.writeUInt32LE(offset, pos + 12);
    offset += png.length;
    if (width === 32) fs.writeFileSync(path.join(assets, "tray.png"), png);
    return png;
  });
  fs.writeFileSync(path.join(assets, "icon.ico"), Buffer.concat([directory, ...frames]));
  app.quit();
});
