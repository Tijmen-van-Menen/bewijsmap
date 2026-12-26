// Test only: sends "S3" uploads and Portflow requests to the mock server.
const MOCK = new URL(import.meta.url).searchParams.get("mock");
const real = globalThis.fetch;
globalThis.fetch = (u, o) => { const x = new URL(String(u)); return real(x.hostname === "test.s3.amazonaws.com" ? MOCK + "/s3" + x.pathname : x.hostname.endsWith(".drieam.app") ? MOCK + x.pathname + x.search : u, o); };
