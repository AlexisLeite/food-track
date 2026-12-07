import { isRunningInExpoGo } from 'expo';
import { useCallback, useEffect, useRef } from 'react';
import type { RefObject } from 'react';
import { AppState, Platform } from 'react-native';
import type { WebView, WebViewMessageEvent } from 'react-native-webview';
import { readTodayActivity } from './activity';
import type { ActivityResult } from './activity';

const settings = {
  provider: Platform.OS === 'ios' ? 'apple-health' : 'health-connect',
  supported: (Platform.OS === 'ios' || Platform.OS === 'android') && !isRunningInExpoGo(),
};

function isSameOrigin(url: string, origin: string | undefined) {
  try {
    return new URL(url).origin === origin;
  } catch {
    return false;
  }
}

function activityRequest(data: string) {
  if (data.length > 256) return null;
  try {
    const request: unknown = JSON.parse(data);
    if (
      request && typeof request === 'object'
      && 'type' in request && request.type === 'comida:activity-request'
      && 'id' in request && typeof request.id === 'number' && Number.isSafeInteger(request.id)
      && 'action' in request && (request.action === 'connect' || request.action === 'read')
    ) return { id: request.id, action: request.action };
  } catch {
    return null;
  }
  return null;
}

export function useActivityBridge(
  webView: RefObject<WebView<object> | null>,
  origin: string | undefined,
) {
  const documentVersion = useRef(0);
  const pageReady = useRef(false);
  const inFlight = useRef(false);

  const inject = useCallback((script: string) => {
    if (origin && pageReady.current) {
      webView.current?.injectJavaScript(
        `if (window.location.origin === ${JSON.stringify(origin)}) { ${script} } true;`,
      );
    }
  }, [origin, webView]);

  const announce = useCallback(() => {
    inject(`window.comidaActivityBridge = ${JSON.stringify(settings)};
      window.dispatchEvent(new Event('comida:activity-ready'));`);
  }, [inject]);

  useEffect(() => {
    const subscription = AppState.addEventListener('change', state => {
      if (state === 'active') announce();
    });
    return () => subscription.remove();
  }, [announce]);

  function loadStarted() {
    documentVersion.current++;
    pageReady.current = false;
  }

  function pageLoaded(url: string) {
    pageReady.current = isSameOrigin(url, origin);
    announce();
  }

  async function onMessage({ nativeEvent }: WebViewMessageEvent) {
    if (!pageReady.current || !isSameOrigin(nativeEvent.url, origin)) return;
    const request = activityRequest(nativeEvent.data);
    if (!request) return;
    const version = documentVersion.current;
    let result: ActivityResult | { status: 'error' } = { status: 'error' };

    if (!inFlight.current) {
      inFlight.current = true;
      try {
        result = await readTodayActivity(request.action === 'connect');
      } catch {
        // The page can offer a retry without exposing native errors.
      } finally {
        inFlight.current = false;
      }
    }

    if (version === documentVersion.current) {
      inject(`window.dispatchEvent(new CustomEvent('comida:activity-result', {
        detail: ${JSON.stringify({ id: request.id, result })}
      }));`);
    }
  }

  return { loadStarted, pageLoaded, onMessage };
}
