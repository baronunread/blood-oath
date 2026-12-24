import { Context, Effect, Layer, Option, Queue, Redacted, Stream } from "effect"

/** What the client needs from the page around it. Replace it in tests or outside a browser. */
export class Browser extends Context.Service<Browser, {
  /** The tab came back into view. */
  readonly shown: Stream.Stream<void>
  /** Another tab signed in or out. */
  readonly changed: Stream.Stream<void>
  /** Tell the other tabs that something changed. Carries no user data. */
  readonly announce: Effect.Effect<void>
  readonly open: (url: string) => Effect.Effect<void>
  /** Read the token of an e-mail link and remove it from the address bar. */
  readonly takeLinkToken: Effect.Effect<Option.Option<Redacted.Redacted<string>>>
}>()("blood-oath/Browser") {
  static readonly layer = Layer.effect(
    Browser,
    Effect.gen(function*() {
      const channel = yield* Effect.acquireRelease(
        Effect.sync(() => new BroadcastChannel("blood-oath")),
        (channel) => Effect.sync(() => channel.close()),
      )
      return Browser.of({
        shown: listen(document, "visibilitychange").pipe(
          Stream.filter(() => document.visibilityState === "visible"),
        ),
        changed: listen(channel, "message"),
        announce: Effect.sync(() => channel.postMessage("changed")),
        open: (url) => Effect.sync(() => window.location.assign(url)),
        takeLinkToken: Effect.sync(() => {
          const { hash, pathname, search } = window.location
          const parts = new URLSearchParams(hash.slice(1))
          const token = parts.get("token")
          if (!token) return Option.none()
          parts.delete("token")
          const rest = parts.toString()
          window.history.replaceState(window.history.state, "", pathname + search + (rest && `#${rest}`))
          return Option.some(Redacted.make(token))
        }),
      })
    }),
  )

  /** Does nothing. For servers and tests. */
  static readonly layerNone = Layer.succeed(
    Browser,
    Browser.of({
      shown: Stream.empty,
      changed: Stream.empty,
      announce: Effect.void,
      open: () => Effect.void,
      takeLinkToken: Effect.succeed(Option.none()),
    }),
  )
}

const listen = (target: EventTarget, type: string): Stream.Stream<void> =>
  Stream.callback<void>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const listener = () => Queue.offerUnsafe(queue, undefined)
        target.addEventListener(type, listener)
        return listener
      }),
      (listener) => Effect.sync(() => target.removeEventListener(type, listener)),
    )
  )
