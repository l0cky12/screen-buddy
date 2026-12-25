# Can the hosted web app reach a local CLI?

No. A browser page cannot start a process, so the only possible bridge is a helper the student
installs that listens on localhost. A page served from a public HTTPS origin (as on Vercel) is
blocked from reaching it.

Observed 2026-12-24 with `node spikes/web-bridge/probe.mjs` (run from the repo root in WSL):

```
chromium 161.0.8219.4 -> blocked: Failed to fetch
Access to fetch at 'http://127.0.0.1:47123/' from origin 'https://example.com' has been blocked by
CORS policy: Permission was denied for this request to access the `loopback` address space.
```

The local server sent `Access-Control-Allow-Origin: *` and `Access-Control-Allow-Private-Network: true`.
Chromium's Local Network Access check still refused the request without a user permission grant.
Even if a student granted it, a local helper would have to be installed first, and that helper is
the desktop app. So the desktop app is the product, and the web app can only be a demo.
