import { Context, type DateTime, Effect, Layer, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { HttpApi, HttpApiClient, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import * as Errors from "./Errors.ts"
import { type Read, tidy } from "./Request.ts"

export class Owner extends Schema.Class<Owner>("blood-oath/Owner")({
  kind: Schema.String,
  id: Schema.String,
}) {}

export class Limit extends Schema.Class<Limit>("blood-oath/Limit")({
  requests: Schema.Int,
  windowMs: Schema.Int,
}) {}

export class Key extends Schema.Class<Key>("blood-oath/Key")({
  id: Schema.String,
  owner: Owner,
  name: Schema.String,
  start: Schema.String,
  permissions: Schema.Array(Schema.String),
  endsAt: Schema.NullOr(Schema.DateTimeUtcFromMillis),
  limit: Limit,
  data: Schema.NullOr(Schema.String),
  createdBy: Schema.String,
  createdAt: Schema.DateTimeUtcFromMillis,
  updatedAt: Schema.DateTimeUtcFromMillis,
  lastUsedAt: Schema.NullOr(Schema.DateTimeUtcFromMillis),
}) {}

export class CreatedKey extends Schema.Class<CreatedKey>("blood-oath/CreatedKey")({
  key: Schema.RedactedFromValue(Schema.String),
  info: Key,
}) {}

const fields = { message: Schema.String }

export class KeyNotFound extends Schema.TaggedError<KeyNotFound>()("KeyNotFound", fields, { httpApiStatus: 404 }) {}
export class TooManyKeys extends Schema.TaggedError<TooManyKeys>()("TooManyKeys", fields, { httpApiStatus: 409 }) {}
export class KeyExpired extends Schema.TaggedError<KeyExpired>()("KeyExpired", fields, { httpApiStatus: 409 }) {}

const OwnerInput = Schema.Struct({ kind: Schema.String, id: Schema.String })
const ListQuery = Schema.Struct({
  kind: Schema.optionalKey(Schema.String),
  owner: Schema.optionalKey(Schema.String),
})
const CreateBody = Schema.Struct({
  owner: Schema.optionalKey(Schema.NullOr(OwnerInput)),
  name: Schema.String,
  permissions: Schema.Array(Schema.String),
  endsAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromMillis)),
})
const UpdateBody = Schema.Struct({
  owner: Schema.optionalKey(Schema.NullOr(OwnerInput)),
  id: Schema.String,
  name: Schema.optionalKey(Schema.NullOr(Schema.String)),
  permissions: Schema.optionalKey(Schema.NullOr(Schema.Array(Schema.String))),
  endsAt: Schema.optionalKey(Schema.NullOr(Schema.DateTimeUtcFromMillis)),
})
const DeleteBody = Schema.Struct({
  owner: Schema.optionalKey(Schema.NullOr(OwnerInput)),
  id: Schema.String,
})

const Done = HttpApiSchema.NoContent

const post = [Errors.InvalidRequest, Errors.Unauthorized, Errors.OriginNotAllowed, Errors.ServerError] as const
const listed = [Errors.InvalidRequest, Errors.Unauthorized, KeyNotFound, Errors.ServerError] as const

class KeysApiGroup extends HttpApiGroup.make("keys")
  .add(
    HttpApiEndpoint.get("list", "/api-key/list", {
      query: ListQuery,
      success: Schema.Array(Key),
      error: [...listed, Errors.RateLimited],
    }),
    HttpApiEndpoint.post("create", "/api-key/create", {
      payload: CreateBody,
      success: CreatedKey,
      error: [
        ...post,
        Errors.FreshSignInRequired,
        Errors.SecondStepRequired,
        Errors.NotAllowed,
        KeyNotFound,
        TooManyKeys,
        Errors.RateLimited,
      ],
    }),
    HttpApiEndpoint.post("update", "/api-key/update", {
      payload: UpdateBody,
      success: Key,
      error: [
        ...post,
        Errors.FreshSignInRequired,
        Errors.SecondStepRequired,
        Errors.NotAllowed,
        KeyNotFound,
        KeyExpired,
        Errors.RateLimited,
      ],
    }),
    HttpApiEndpoint.post("delete", "/api-key/delete", {
      payload: DeleteBody,
      success: Done,
      error: [...post, KeyNotFound, Errors.RateLimited],
    }),
  )
{}

class KeysApi extends HttpApi.make("blood-oath-keys").add(KeysApiGroup) {}

type Groups = typeof KeysApiGroup["endpoints"]

export class ApiKeys extends Context.Service<ApiKeys, {
  /** Lists the keys of an owner, or the caller's own when no owner is given. */
  readonly list: (owner?: Owner) => Read<Groups["list"]>
  /** Makes a key. The full key is shown only in this answer. */
  readonly create: (input: {
    readonly owner?: Owner | null
    readonly name: string
    readonly permissions: ReadonlyArray<string>
    readonly endsAt?: DateTime.Utc | null
  }) => Read<Groups["create"]>
  /** Changes a key. A field left out stays; `null` for `endsAt` removes it. Changing `permissions`
   * or `endsAt` needs a sign-in and second step from the last 15 minutes, as `create` does. */
  readonly update: (input: {
    readonly owner?: Owner | null
    readonly id: string
    readonly name?: string | null
    readonly permissions?: ReadonlyArray<string> | null
    readonly endsAt?: DateTime.Utc | null
  }) => Read<Groups["update"]>
  /** Deletes a key. */
  readonly delete: (input: { readonly owner?: Owner | null; readonly id: string }) => Read<Groups["delete"]>
}>()("blood-oath/ApiKeys") {
  static readonly make = Effect.fnUntraced(function*(options?: { readonly basePath?: string | undefined }) {
    const api = yield* HttpApiClient.make(KeysApi, {
      transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(options?.basePath ?? "/api/auth")),
    })

    return ApiKeys.of({
      list: (owner) =>
        tidy(api.keys.list({ query: owner === undefined ? {} : { kind: owner.kind, owner: owner.id } })),
      create: (input) => tidy(api.keys.create({ payload: input })),
      update: (input) => tidy(api.keys.update({ payload: input })),
      delete: (input) => tidy(api.keys.delete({ payload: input })),
    })
  })

  /** Needs an `HttpClient`. Most pages want `ApiKeys.layer`. */
  static readonly layerWith = (options?: { readonly basePath?: string | undefined }) =>
    Layer.effect(ApiKeys, ApiKeys.make(options))

  /** For a web page: `fetch`. */
  static readonly layer = (options?: { readonly basePath?: string | undefined }) =>
    ApiKeys.layerWith(options).pipe(Layer.provide(FetchHttpClient.layer))
}
