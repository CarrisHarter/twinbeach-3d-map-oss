const { expect } = require('@playwright/test');

// Each host owns one fixed iframe for the life of the page. Resolve it after
// load so every subsequent assertion runs directly in the same map document.
async function openEmbeddedMap(page, src, { offset = false } = {}) {
  const bounds = offset
    ? 'left:48px;top:72px;width:320px;height:320px'
    : 'inset:0;width:100%;height:100%';
  await page.setContent(
    '<meta name="viewport" content="width=device-width, initial-scale=1">' +
    `<iframe ${offset ? 'id="f" ' : ''}style="position:fixed;${bounds};border:0" src="${src}"></iframe>`
  );
  const frames = page.mainFrame().childFrames();
  expect(frames.map(frame => frame.url()), 'single embedded map').toEqual([src]);
  return frames[0];
}

module.exports = { openEmbeddedMap };
