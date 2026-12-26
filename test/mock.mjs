// Nagebootste Canvas + Portflow + bestandsopslag voor de tests.
import { createServer } from "node:http";
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString("base64url");
export const CANVAS = "1234~" + "a".repeat(40);
export const JWT = `${b64({ alg: "x" })}.${b64({ exp: Math.floor(Date.now() / 1000) + 8 * 3600 })}.sig`;
export async function startMock() {
  const log = { collections: [{ id: 10, name: "Evaluatie", section_id: 1, evidence_count: 0 }], evidence: [], versions: [], blobs: {}, failNext: false }; let mock, base;
  mock = createServer(async (q, r) => {
    const parts = []; for await (const c of q) parts.push(c); const raw = Buffer.concat(parts), p = new URL(q.url, base).pathname;
    const j = (v, c = 200) => { r.writeHead(c, { "Content-Type": "application/json" }); r.end(JSON.stringify(v)); }, h = (v) => { r.writeHead(200, { "Content-Type": "text/html" }); r.end(v); };
    const cookie = (q.headers.cookie || "").includes("sess=1"), auth = q.headers.authorization;
    if (p === "/login/session_token") return auth === `Bearer ${CANVAS}` ? j({ session_url: base + "/welkom" }) : j({}, 401);
    if (p === "/welkom") { r.writeHead(302, { Location: "/", "Set-Cookie": "sess=1; Path=/" }); return r.end(); }
    if (p === "/" && cookie) return h(`<a href="/accounts/1/external_tools/7?launch_type=global_navigation"><span>Studio</span></a><a class="x" href="/accounts/1/external_tools/99?launch_type=global_navigation&amp;x=1"><div>Portflow</div></a>`);
    if (p === "/api/v1/users/self") return auth === `Bearer ${CANVAS}` ? j({ name: "Test" }) : j({}, 401);
    if (p === "/accounts/1/external_tools/99" && cookie) return h(`<form action="${base}/drieam/lti/open_id" method="POST"><input name="iss" value="c"></form>`);
    if (p === "/drieam/lti/open_id") return h(`<form action="${base}/drieam/lti/launches" method="POST"><input name="id_token" value="t"><input name="state" value="s"></form>`);
    if (p === "/drieam/lti/launches") return h(`<body data-session="${JWT}"><div data-react-props="{&quot;portfolio&quot;:{&quot;id&quot;:55}}"></div></body>`);
    if (p.startsWith("/s3/")) { log.blobs[p.slice(4)] = raw; return r.end(); }
    if (auth !== `Bearer ${JWT}`) return j({}, 401);
    const P = "/api/v1/portfolios/55", body = raw.length ? JSON.parse(raw) : null;
    if (p === "/api/v1/users/current") return j({ name: "Test Student" });
    if (p === P + "/sections") return j([{ id: 1, name: "Semester 5" }]);
    if (p === P + "/collections" && q.method === "POST") { if (body.name === "Weiger") return j({ error: "nee" }, 422); const c = { id: 40 + log.collections.length, evidence_count: 0, ...body }; log.collections.push(c); return j(c, 201); }
    if (p === P + "/collections") return j(log.collections);
    if (p === P + "/goals") return j([{ id: 20, name: "Reflecteren" }, { id: 21, name: "Plannen" }]);
    if (p === P + "/goal-sets") return j([]);
    if (p === "/api/v1/direct-uploads") { const k = "blob" + (Object.keys(log.blobs).length + 1); return j({ signed_id: k, direct_upload: { url: "https://test.s3.amazonaws.com/" + k, headers: {} } }); }
    if (p === P + "/evidence" && q.method === "POST") { if (log.failNext) { log.failNext = false; return j({ error: "stuk" }, 500); } log.evidence.push(body); return j({ id: 300, name: body.name, goals_count: body.goal_ids.length }, 201); }
    if (p === P + "/evidence/300/versions" && q.method === "POST") { log.versions.push(body); return j({ id: 2, version_number: 2, files: [] }, 201); }
    j({ onbekend: p }, 404);
  });
  await new Promise((r) => mock.listen(0, "127.0.0.1", r)); base = `http://127.0.0.1:${mock.address().port}`;
  return { mock, base, log };
}
