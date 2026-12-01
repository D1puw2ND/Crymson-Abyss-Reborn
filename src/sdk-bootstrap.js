/** Run as the first entry import: even synchronous skin/course/GPU startup errors
 * must reach the host. The SDK starts in loading state; ready/error finalize it. */
export function createSDKBootstrap(win = globalThis.window, doc = globalThis.document, loc = globalThis.location) {
  const hosted = !!win && (win.parent !== win || new URLSearchParams(loc?.search || '').has('playdrop_channel'));
  let sdk, failure, finalized = false, disposed = false, script;
  const message = error => error?.message || String(error || 'The game could not start.');
  const showError = error => {
    const node = doc?.getElementById?.('host-status');
    if (node) { node.hidden = false; node.textContent = message(error); }
  };
  const flushError = () => {
    if (!sdk || !failure || finalized || disposed) return;
    finalized = true;
    sdk.host.error?.(message(failure));
  };
  function reportStartupError(error) {
    if (disposed) return;
    failure ||= error || new Error('The game could not start.');
    showError(failure);
    try { flushError(); } catch (reportError) { win?.console?.warn?.('PlayDrop error reporting failed.', reportError); }
  }
  const onError = event => reportStartupError(event.error || event.message || 'The game could not start.');
  const onRejection = event => reportStartupError(event.reason || 'The game could not start.');
  function disposeBootstrap() {
    if (disposed) return;
    disposed = true;
    win?.removeEventListener?.('error', onError);
    win?.removeEventListener?.('unhandledrejection', onRejection);
    win?.removeEventListener?.('pagehide', disposeBootstrap);
    if (script) { script.onload = null; script.onerror = null; }
  }
  if (win) {
    win.addEventListener?.('error', onError);
    win.addEventListener?.('unhandledrejection', onRejection);
    win.addEventListener?.('pagehide', disposeBootstrap);
  }
  // Attach a rejection handler immediately: main may itself throw before awaiting.
  const sdkReady = !hosted ? Promise.resolve(null) : (async () => {
    if (!win.playdrop?.init) await new Promise((resolve, reject) => {
      script = doc.createElement('script');
      script.src = 'https://assets.playdrop.ai/sdk/playdrop.js';
      script.onload = resolve;
      script.onerror = () => reject(new Error('PlayDrop could not connect. Reload to try again.'));
      doc.head.append(script);
    });
    if (disposed) return null;
    sdk = await win.playdrop.init();
    if (disposed) return null;
    flushError();
    return sdk;
  })();
  sdkReady.catch(reportStartupError);
  function markHostReady() {
    if (!sdk || disposed || finalized || failure || sdk.host.phase === 'editor') return false;
    sdk.host.ready();
    finalized = true;
    return true;
  }
  return { hosted, sdkReady, reportStartupError, markHostReady, disposeBootstrap };
}

export const { hosted, sdkReady, reportStartupError, markHostReady, disposeBootstrap } = createSDKBootstrap();
