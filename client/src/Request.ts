import { Effect, Schema } from "effect"
import { HttpClientError } from "effect/http"
import { RequestFailed } from "./Errors.ts"

/** The parts of an endpoint that decide what a call takes, answers and can fail with. */
export type Endpoint = {
  readonly "~Payload": { readonly Type: unknown }
  readonly "~Success": { readonly Type: unknown }
  readonly "~Error": { readonly Type: unknown }
}

export type Failure<E extends Endpoint> = E["~Error"]["Type"] | RequestFailed
export type Read<E extends Endpoint, A = E["~Success"]["Type"]> = Effect.Effect<A, Failure<E>>
export type Method<E extends Endpoint, A = E["~Success"]["Type"]> = (payload: E["~Payload"]["Type"]) => Read<E, A>

const failed = (error: unknown): error is HttpClientError.HttpClientError | Schema.SchemaError =>
  HttpClientError.isHttpClientError(error) || Schema.isSchemaError(error)

export const tidy = <A, E>(
  effect: Effect.Effect<A, E>,
): Effect.Effect<A, Exclude<E, HttpClientError.HttpClientError | Schema.SchemaError> | RequestFailed> =>
  Effect.mapError(effect, (error) => failed(error) ? new RequestFailed({ cause: error }) : error) as any
