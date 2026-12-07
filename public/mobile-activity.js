function readBridge(browser) {
  const bridge = browser.comidaActivityBridge;
  if (!['apple-health', 'health-connect'].includes(bridge?.provider)
    || typeof browser.ReactNativeWebView?.postMessage !== 'function') return null;
  return { provider: bridge.provider, supported: bridge.supported === true };
}

function positiveOrZero(value) {
  return Number.isFinite(value) && value >= 0 ? value : null;
}

function readResult(result) {
  if (result?.status === 'ready' && typeof result.readAt === 'string'
    && Number.isFinite(Date.parse(result.readAt))) {
    return {
      status: 'ready',
      steps: positiveOrZero(result.steps),
      activeKcal: positiveOrZero(result.activeKcal),
      readAt: result.readAt,
    };
  }
  if (result?.status === 'access-needed') return { status: 'access-needed' };
  if (result?.status === 'unavailable') {
    return { status: 'unavailable', message: typeof result.message === 'string' ? result.message : '' };
  }
  return { status: 'error' };
}

export function createMobileActivity(browser, onChange) {
  let bridge = readBridge(browser);
  let userId = null, connected = false, result = null, pending = null, nextId = 0;
  const storageKey = () => `foodtrack:activity:${bridge.provider}:${userId}`;

  function state() {
    const stale = result?.status === 'ready'
      && new Date(result.readAt).toDateString() !== new Date().toDateString();
    return { bridge, connected, loading: pending !== null, result: stale ? null : result };
  }

  function publish() { onChange(state()); }

  function clearRequest() {
    if (pending) browser.clearTimeout(pending.timer);
    pending = null;
  }

  function storeConnection(enabled) {
    connected = enabled;
    try {
      if (enabled) browser.localStorage.setItem(storageKey(), '1');
      else browser.localStorage.removeItem(storageKey());
    } catch {
      // A WebView can block storage. Keep the choice for this session.
    }
  }

  function restoreConnection() {
    clearRequest();
    result = null;
    connected = false;
    if (!userId || !bridge?.supported) return;
    try { connected = browser.localStorage.getItem(storageKey()) === '1'; }
    catch { /* The connection can still be enabled for this session. */ }
  }

  function finish(id, response) {
    if (pending?.id !== id) return;
    const { action } = pending;
    clearRequest();
    result = readResult(response);
    if (action === 'connect' && result.status === 'ready') storeConnection(true);
    publish();
  }

  function send(action) {
    if (!userId || !bridge?.supported || pending || (action === 'read' && !connected)) return;
    const id = ++nextId;
    const timer = browser.setTimeout(() => finish(id, null), action === 'connect' ? 120000 : 30000);
    pending = { id, action, timer };
    publish();
    try {
      browser.ReactNativeWebView.postMessage(JSON.stringify({ type: 'comida:activity-request', id, action }));
    } catch {
      finish(id, null);
    }
  }

  const refresh = () => send('read');

  browser.addEventListener('comida:activity-ready', () => {
    const nextBridge = readBridge(browser);
    if (nextBridge?.provider !== bridge?.provider || nextBridge?.supported !== bridge?.supported) {
      bridge = nextBridge;
      restoreConnection();
      publish();
    }
    refresh();
  });
  browser.addEventListener('comida:activity-result', event => {
    if (event.detail) finish(event.detail.id, event.detail.result);
  });

  return {
    state,
    setUser(id) {
      if (userId === id) return;
      userId = id;
      restoreConnection();
      refresh();
    },
    connect: () => send('connect'),
    refresh,
    disconnect() {
      if (!connected) return;
      clearRequest();
      storeConnection(false);
      result = null;
      publish();
    },
  };
}
