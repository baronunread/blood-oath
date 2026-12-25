import { Context, Effect, Layer, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { HttpApi, HttpApiClient, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import * as Errors from "./Errors.ts"
import { type Read, tidy } from "./Request.ts"

/** Who is asking to sign in, before anybody approves. */
export class Asking extends Schema.Class<Asking>("blood-oath/Asking")({
  clientId: Schema.String,
  clientName: Schema.String,
  deviceName: Schema.NullOr(Schema.String),
  askedAt: Schema.DateTimeUtcFromMillis,
  expiresAt: Schema.DateTimeUtcFromMillis,
}) {}

const fields = { message: Schema.String }

export class InvalidData extends Schema.TaggedError<InvalidData>()("InvalidData", fields, { httpApiStatus: 400 }) {}
export class UnknownCode extends Schema.TaggedError<UnknownCode>()("UnknownCode", fields, { httpApiStatus: 404 }) {}

const LookBody = Schema.Struct({ userCode: Schema.String })
const ApproveBody = Schema.Struct({ userCode: Schema.String, data: Schema.optionalKey(Schema.String) })
const DenyBody = Schema.Struct({ userCode: Schema.String })

const Done = HttpApiSchema.NoContent

const post = [Errors.InvalidRequest, Errors.Unauthorized, Errors.OriginNotAllowed, Errors.ServerError] as const

class DeviceApiGroup extends HttpApiGroup.make("device")
  .add(
    HttpApiEndpoint.post("look", "/device/look", {
      payload: LookBody,
      success: Asking,
      error: [...post, UnknownCode, Errors.RateLimited],
    }),
    HttpApiEndpoint.post("approve", "/device/approve", {
      payload: ApproveBody,
      success: Done,
      error: [
        ...post,
        Errors.FreshSignInRequired,
        Errors.SecondStepRequired,
        InvalidData,
        UnknownCode,
        Errors.RateLimited,
      ],
    }),
    HttpApiEndpoint.post("deny", "/device/deny", {
      payload: DenyBody,
      success: Done,
      error: [...post, Errors.FreshSignInRequired, UnknownCode, Errors.RateLimited],
    }),
  )
{}

class DeviceApi extends HttpApi.make("blood-oath-device").add(DeviceApiGroup) {}

type Groups = typeof DeviceApiGroup["endpoints"]

export class DeviceLogin extends Context.Service<DeviceLogin, {
  /** Shows who is asking for a code. Show this before anybody approves. */
  readonly look: (input: { readonly userCode: string }) => Read<Groups["look"]>
  /** Approves the device that asked with this code. */
  readonly approve: (input: { readonly userCode: string; readonly data?: string }) => Read<Groups["approve"]>
  /** Denies the device that asked with this code. */
  readonly deny: (input: { readonly userCode: string }) => Read<Groups["deny"]>
}>()("blood-oath/DeviceLogin") {
  static readonly make = Effect.fnUntraced(function*(options?: { readonly basePath?: string | undefined }) {
    const api = yield* HttpApiClient.make(DeviceApi, {
      transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(options?.basePath ?? "/api/auth")),
    })

    return DeviceLogin.of({
      look: (input) => tidy(api.device.look({ payload: input })),
      approve: (input) => tidy(api.device.approve({ payload: input })),
      deny: (input) => tidy(api.device.deny({ payload: input })),
    })
  })

  /** Needs an `HttpClient`. Most pages want `DeviceLogin.layer`. */
  static readonly layerWith = (options?: { readonly basePath?: string | undefined }) =>
    Layer.effect(DeviceLogin, DeviceLogin.make(options))

  /** For a web page: `fetch`. */
  static readonly layer = (options?: { readonly basePath?: string | undefined }) =>
    DeviceLogin.layerWith(options).pipe(Layer.provide(FetchHttpClient.layer))
}
