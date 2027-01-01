const $ = (id) => document.getElementById(id);
const WHY = {
  none: "Open Portflow in Canvas first. This window then shows whether it worked.",
  unreachable: "Evydex can't be reached at the address below. Is it running, and is Tailscale on? You can also send the login through a tab.",
  refused: "Evydex runs there, but this extension belongs to another copy of it. Send the login through a tab, or download the extension again in Evydex.",
  "other-address": "Your Portflow login is ready. Send it to Evydex.",
  error: "Evydex answered with an error. Try sending the login through a tab.",
};
async function show() {
  const { app } = await chrome.storage.local.get("app"), s = await chrome.storage.session.get(["session", "error"]); $("app").value = app || APP;
  const state = !s.session ? "none" : s.error; $("status").textContent = state ? WHY[state] : "Connected. You can upload from Evydex.";
  $("send").hidden = !s.session || !s.error; $("retry").hidden = !["unreachable", "error"].includes(state);
}
$("f").addEventListener("submit", async (ev) => {
  ev.preventDefault(); let u; try { u = new URL($("app").value.trim()); } catch { return; }
  if (u.protocol !== "https:" && !["localhost", "127.0.0.1"].includes(u.hostname)) { $("status").textContent = "The address must start with https://"; return; } // never send a login unencrypted
  await chrome.storage.local.set({ app: u.origin }); await chrome.runtime.sendMessage({ retry: true }); show();
});
$("retry").addEventListener("click", async () => { await chrome.runtime.sendMessage({ retry: true }); show(); });
// Through a tab: the part after # never leaves the browser; the Evydex page reads it, asks for confirmation and removes it.
$("send").addEventListener("click", async () => {
  const { session } = await chrome.storage.session.get("session");
  const data = btoa(JSON.stringify(session)).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
  await chrome.tabs.create({ url: `${$("app").value.trim().replace(/\/+$/, "")}/#/connect/${data}` }); window.close();
});
show();
