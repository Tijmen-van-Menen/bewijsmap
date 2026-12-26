importScripts("instelling.js"); // APP en SLEUTEL, ingevuld door de app bij het downloaden
chrome.runtime.onMessage.addListener((bericht) => {
  fetch(APP + "/api/portflow/sessie", { method: "POST", headers: { "Content-Type": "application/json", "X-Bewijsmap": "1" }, body: JSON.stringify({ ...bericht, sleutel: SLEUTEL }) })
    .then((r) => teken(r.ok), () => teken(false)); // false: de app draait niet, of de koppeling is van een oude download
});
function teken(ok) {
  chrome.action?.setBadgeText({ text: ok ? "✓" : "!" });
  chrome.action?.setBadgeBackgroundColor({ color: ok ? "#4F9A5F" : "#C6613F" });
  chrome.action?.setTitle({ title: ok ? "Bewijsmap is gekoppeld" : "Bewijsmap is niet bereikbaar. Start de app en ververs Portflow." });
}
