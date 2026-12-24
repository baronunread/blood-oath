import type {
  AuthResult,
  AuthSession,
  Session,
  SessionListener,
  SessionState,
  SessionStore,
  User,
} from "./types.js";

const VISIBLE_REFRESH_INTERVAL_MS = 30_000;
const CHANNEL_MESSAGE = "changed";

export interface SessionControllerOptions {
  refreshRequest: () => Promise<AuthResult<AuthSession>>;
  now: () => number;
  channelName: string;
}

export interface SessionController extends SessionStore {
  setSignedIn(user: User, session: Session): void;
  setSignedOut(): void;
}

type UnrefChannel = BroadcastChannel & { unref?: () => void };

export function createSessionController(options: SessionControllerOptions): SessionController {
  const { refreshRequest, now, channelName } = options;

  let state: SessionState = {
    status: "loading",
    user: null,
    session: null,
    error: null,
  };
  let revision = 0;
  let requestSeq = 0;
  let inFlight: { id: number; revision: number; promise: Promise<SessionState> } | null = null;
  let lastFetchStartedAt: number | null = null;
  let initialFetchStarted = false;
  let subscriberCount = 0;
  const listeners = new Set<SessionListener>();

  let visibilityDoc: Document | null = null;
  let visibilityAttached = false;

  let channel: BroadcastChannel | null = null;

  function notify(): void {
    for (const listener of [...listeners]) {
      try {
        listener(state);
      } catch {
        // A throwing listener must not break the store or other listeners.
      }
    }
  }

  function setState(next: SessionState): void {
    state = next;
    notify();
  }

  function ensureChannel(): BroadcastChannel | null {
    if (channel) return channel;
    if (typeof BroadcastChannel === "undefined") return null;
    try {
      const created = new BroadcastChannel(channelName) as UnrefChannel;
      created.onmessage = (event: MessageEvent) => {
        if (event.data !== CHANNEL_MESSAGE) return;
        revision += 1;
        void refresh();
      };
      if (typeof created.unref === "function") created.unref();
      channel = created;
      return channel;
    } catch {
      return null;
    }
  }

  function broadcastChanged(): void {
    const active = ensureChannel();
    if (!active) return;
    try {
      active.postMessage(CHANNEL_MESSAGE);
    } catch {
      // A closed or broken channel must not fail the call that changed the session.
    }
  }

  async function runRefresh(id: number, requestRevision: number): Promise<SessionState> {
    let result: AuthResult<AuthSession>;
    try {
      result = await refreshRequest();
    } catch {
      result = {
        data: null,
        error: { code: "unknown", message: "Request failed", status: 0 },
      };
    }
    if (inFlight && inFlight.id === id) inFlight = null;
    if (requestRevision !== revision) return state;

    if (result.error === null) {
      setState({
        status: "signed-in",
        user: result.data.user,
        session: result.data.session,
        error: null,
      });
    } else if (result.error.code === "unauthorized" && result.error.status === 401) {
      setState({ status: "signed-out", user: null, session: null, error: null });
    } else if (state.status === "signed-in") {
      setState({ ...state, error: result.error });
    } else {
      setState({ status: "signed-out", user: null, session: null, error: result.error });
    }
    return state;
  }

  function refresh(): Promise<SessionState> {
    if (inFlight && inFlight.revision === revision) return inFlight.promise;
    const requestRevision = revision;
    const id = ++requestSeq;
    lastFetchStartedAt = now();
    const promise = runRefresh(id, requestRevision);
    inFlight = { id, revision: requestRevision, promise };
    return promise;
  }

  function onVisibilityChange(): void {
    if (!visibilityDoc || visibilityDoc.visibilityState !== "visible") return;
    if (
      lastFetchStartedAt !== null &&
      now() - lastFetchStartedAt < VISIBLE_REFRESH_INTERVAL_MS
    ) {
      return;
    }
    void refresh();
  }

  function currentDocument(): Document | null {
    if (typeof document !== "undefined") return document;
    if (typeof window !== "undefined" && window.document) return window.document;
    return null;
  }

  function attachVisibility(): void {
    if (visibilityAttached) return;
    const doc = currentDocument();
    if (!doc) return;
    visibilityDoc = doc;
    visibilityDoc.addEventListener("visibilitychange", onVisibilityChange);
    visibilityAttached = true;
  }

  function detachVisibility(): void {
    if (!visibilityAttached || !visibilityDoc) return;
    visibilityDoc.removeEventListener("visibilitychange", onVisibilityChange);
    visibilityAttached = false;
    visibilityDoc = null;
  }

  function subscribe(listener: SessionListener): () => void {
    if (subscriberCount === 0) {
      attachVisibility();
      ensureChannel();
    }
    subscriberCount += 1;
    listeners.add(listener);
    try {
      listener(state);
    } catch (error) {
      listeners.delete(listener);
      subscriberCount -= 1;
      if (subscriberCount === 0) detachVisibility();
      throw error;
    }

    if (!initialFetchStarted) {
      initialFetchStarted = true;
      void refresh();
    } else if (
      subscriberCount === 1 &&
      lastFetchStartedAt !== null &&
      now() - lastFetchStartedAt >= VISIBLE_REFRESH_INTERVAL_MS
    ) {
      void refresh();
    }

    let unsubscribed = false;
    return () => {
      if (unsubscribed) return;
      unsubscribed = true;
      listeners.delete(listener);
      subscriberCount -= 1;
      if (subscriberCount === 0) detachVisibility();
    };
  }

  function setSignedIn(user: User, session: Session): void {
    revision += 1;
    setState({ status: "signed-in", user, session, error: null });
    broadcastChanged();
  }

  function setSignedOut(): void {
    revision += 1;
    setState({ status: "signed-out", user: null, session: null, error: null });
    broadcastChanged();
  }

  return {
    get: () => state,
    subscribe,
    refresh,
    setSignedIn,
    setSignedOut,
  };
}
