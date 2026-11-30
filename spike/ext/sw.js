// Reads only the Location header of this extension's own requests.
const hops = new Map();
chrome.webRequest.onHeadersReceived.addListener((d) => {
  if (d.initiator !== `chrome-extension://${chrome.runtime.id}`) return;
  const h = d.responseHeaders?.find((x) => x.name.toLowerCase() === 'location');
  if (h && d.statusCode >= 300 && d.statusCode < 400) hops.set(d.url, { status: d.statusCode, to: new URL(h.value, d.url).href });
}, { urls: ['http://localhost/*'] }, ['responseHeaders']);
globalThis.get = async (url) => {
  hops.delete(url);
  const r = await fetch(url, { credentials: 'include', redirect: 'manual' });
  await new Promise((f) => setTimeout(f, 50));
  return { type: r.type, status: r.status, text: r.type === 'opaqueredirect' ? null : await r.text(), hop: hops.get(url) ?? null };
};
// Not openPanelOnActionClick: in the spike, that click did not give activeTab.
chrome.sidePanel.setPanelBehavior({ openPanelOnActionClick: false });
chrome.action.onClicked.addListener((tab) => { chrome.sidePanel.open({ windowId: tab.windowId }).catch((e) => { globalThis.openError = e.message; }); });
