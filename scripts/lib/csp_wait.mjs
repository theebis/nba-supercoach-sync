// CSP-safe page.waitForFunction for the browser checks.
//
// The site has a Content-Security-Policy without 'unsafe-eval' (index.html). Playwright's own waitForFunction
// polls by evaluating a string inside the page, which that policy blocks ("EvalError ... 'unsafe-eval'"), so a
// check would fail, or (with .catch) silently carry on before the page is ready. page.evaluate goes through the
// browser's debugging protocol, which the policy doesn't apply to, so polling with it tests the real CSP
// without weakening it or using bypassCSP.
export function cspSafeWaits(page) {
  page.waitForFunction = async (fn, arg, opts = {}) => {
    const timeout = opts.timeout ?? 30000;
    const every = typeof opts.polling === "number" ? opts.polling : 100;
    const end = Date.now() + timeout;
    for (;;) {
      try {
        const v = await page.evaluate(fn, arg);
        if (v) return v;
      } catch (e) {
        // a reload/navigation mid-poll: try again on the new page
        if (!/Execution context was destroyed|navigat|Target closed|Cannot find context/i.test(e.message)) throw e;
      }
      if (Date.now() > end) throw new Error(`waitForFunction timed out after ${timeout}ms: ${String(fn).slice(0, 120)}`);
      await new Promise((r) => setTimeout(r, every));
    }
  };
  return page;
}
