importScripts("config.js"); // APP and KEY, filled in by the app when you download the extension
chrome.runtime.onMessage.addListener((message) => {
  fetch(APP + "/api/portflow/sessie", { method: "POST", headers: { "Content-Type": "application/json", "X-Evydex": "1" }, body: JSON.stringify({ ...message, sleutel: KEY }) })
    .then((r) => badge(r.ok), () => badge(false)); // false: the app isn't running, or this extension comes from another install
});
function badge(ok) {
  chrome.action?.setBadgeText({ text: ok ? "✓" : "!" });
  chrome.action?.setBadgeBackgroundColor({ color: ok ? "#4F9A5F" : "#C6613F" });
  chrome.action?.setTitle({ title: ok ? "Evydex is connected" : "Can't reach Evydex. Start the app and refresh Portflow." });
}
