// Shared real-Chrome setup for the browser suites (test-layout, test-built-app).
// Uses the installed Chrome (GitHub's ubuntu runners ship it); CHROME_PATH points it
// at another binary. Not a test itself.
import { chromium } from 'playwright-core';

export const launchChrome = () => chromium.launch(process.env.CHROME_PATH
  ? { executablePath: process.env.CHROME_PATH } : { channel: 'chrome' });

/** A fresh context that reaches only `origin`: no analytics events from a test run. */
export async function localContext(browser, origin, options = {}) {
  const context = await browser.newContext(options);
  await context.route((url) => url.origin !== origin, (route) => route.abort());
  context.setDefaultTimeout(10000);
  return context;
}
