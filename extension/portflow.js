// Portflow puts your login (valid for 8 hours) in <body data-session="…">. We read nothing beyond that and your portfolio id.
let done = false;
function look() {
  const token = document.body?.dataset.session;
  if (done || !token) return;
  const props = document.querySelector("[data-react-props]");
  if (!props && document.readyState === "loading") return; // wait for the rest of the page
  done = true; observer.disconnect();
  let portfolioId = null;
  try { portfolioId = JSON.parse(props.getAttribute("data-react-props"))?.portfolio?.id ?? null; } catch {}
  chrome.runtime.sendMessage({ token, portfolioId, base: location.origin });
}
const observer = new MutationObserver(look);
observer.observe(document, { childList: true, subtree: true });
document.addEventListener("DOMContentLoaded", look);
