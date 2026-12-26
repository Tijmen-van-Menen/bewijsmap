// Portflow zet je login (8 uur geldig) in <body data-session="…">. Meer dan dat en je portfolio-nummer lezen we niet.
let klaar = false;
function kijk() {
  const token = document.body?.dataset.session;
  if (klaar || !token) return;
  const props = document.querySelector("[data-react-props]");
  if (!props && document.readyState === "loading") return; // even wachten tot de rest van de pagina er is
  klaar = true; wacht.disconnect();
  let portfolioId = null;
  try { portfolioId = JSON.parse(props.getAttribute("data-react-props"))?.portfolio?.id ?? null; } catch {}
  chrome.runtime.sendMessage({ token, portfolioId, base: location.origin });
}
const wacht = new MutationObserver(kijk);
wacht.observe(document, { childList: true, subtree: true });
document.addEventListener("DOMContentLoaded", kijk);
