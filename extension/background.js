importScripts("config.js"); // APP and KEY, filled in by the app when you download the extension
const settings = async () => { const s = await chrome.storage.local.get(["app", "key"]); return { app: s.app || APP, key: s.app && s.app !== APP ? null : KEY }; };

// A login from Portflow: try to hand it to the app directly. If that fails, the popup explains why and offers another way.
async function deliver(session) {
  const { app, key } = await settings(); let error = "";
  if (!key) error = "other-address";
  else try {
    const r = await fetch(app + "/api/portflow/sessie", { method: "POST", headers: { "Content-Type": "application/json", "X-Evydex": "1" }, body: JSON.stringify({ ...session, sleutel: key }) });
    if (!r.ok) error = r.status === 403 ? "refused" : "error";
  } catch { error = "unreachable"; }
  await chrome.storage.session.set({ session, error, at: Date.now() });
  badge(!error); return error;
}
chrome.runtime.onMessage.addListener((m, _from, reply) => {
  if (m.retry) { chrome.storage.session.get("session").then(({ session }) => (session ? deliver(session) : "none")).then(reply); return true; }
  if (m.token) deliver({ token: m.token, portfolioId: m.portfolioId, base: m.base });
});
function badge(ok) {
  chrome.action.setBadgeText({ text: ok ? "✓" : "!" });
  chrome.action.setBadgeBackgroundColor({ color: ok ? "#4F9A5F" : "#C6613F" });
  chrome.action.setTitle({ title: ok ? "Evydex is connected" : "Evydex isn't connected yet. Click for help." });
}
