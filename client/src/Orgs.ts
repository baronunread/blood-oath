import { Context, Effect, Layer, Schema } from "effect"
import { FetchHttpClient, HttpClient, HttpClientRequest } from "effect/http"
import { HttpApi, HttpApiClient, HttpApiEndpoint, HttpApiGroup, HttpApiSchema } from "effect/http-api"
import * as Errors from "./Errors.ts"
import { type Read, tidy } from "./Request.ts"

export class Organization extends Schema.Class<Organization>("blood-oath/Organization")({
  id: Schema.String,
  slug: Schema.String,
  name: Schema.String,
  createdAt: Schema.DateTimeUtcFromMillis,
  updatedAt: Schema.DateTimeUtcFromMillis,
}) {}

export class Membership extends Schema.Class<Membership>("blood-oath/Membership")({
  organization: Organization,
  role: Schema.String,
}) {}

export class Access extends Schema.Class<Access>("blood-oath/Access")({
  role: Schema.String,
  may: Schema.Array(Schema.String),
}) {}

export class Member extends Schema.Class<Member>("blood-oath/Member")({
  userId: Schema.String,
  email: Schema.String,
  name: Schema.NullOr(Schema.String),
  image: Schema.NullOr(Schema.String),
  role: Schema.String,
  joinedAt: Schema.DateTimeUtcFromMillis,
}) {}

export class Invitation extends Schema.Class<Invitation>("blood-oath/Invitation")({
  id: Schema.String,
  organizationId: Schema.String,
  email: Schema.String,
  role: Schema.String,
  inviterId: Schema.String,
  createdAt: Schema.DateTimeUtcFromMillis,
  expiresAt: Schema.DateTimeUtcFromMillis,
}) {}

export class ReceivedInvitation extends Schema.Class<ReceivedInvitation>("blood-oath/ReceivedInvitation")({
  id: Schema.String,
  organization: Organization,
  role: Schema.String,
  inviterEmail: Schema.String,
  inviterName: Schema.NullOr(Schema.String),
  expiresAt: Schema.DateTimeUtcFromMillis,
}) {}

const fields = { message: Schema.String }

export class OrganizationNotFound extends Schema.TaggedError<OrganizationNotFound>()(
  "OrganizationNotFound",
  fields,
  { httpApiStatus: 404 },
) {}
export class MemberNotFound extends Schema.TaggedError<MemberNotFound>()("MemberNotFound", fields, { httpApiStatus: 404 }) {}
export class InvitationNotFound extends Schema.TaggedError<InvitationNotFound>()(
  "InvitationNotFound",
  fields,
  { httpApiStatus: 404 },
) {}
export class SlugTaken extends Schema.TaggedError<SlugTaken>()("SlugTaken", fields, { httpApiStatus: 409 }) {}
export class LastOwner extends Schema.TaggedError<LastOwner>()("LastOwner", fields, { httpApiStatus: 409 }) {}
export class AlreadyMember extends Schema.TaggedError<AlreadyMember>()("AlreadyMember", fields, { httpApiStatus: 409 }) {}
export class TooManyOrganizations extends Schema.TaggedError<TooManyOrganizations>()(
  "TooManyOrganizations",
  fields,
  { httpApiStatus: 409 },
) {}
export class TooManyMembers extends Schema.TaggedError<TooManyMembers>()("TooManyMembers", fields, { httpApiStatus: 409 }) {}
export class TooManyInvitations extends Schema.TaggedError<TooManyInvitations>()(
  "TooManyInvitations",
  fields,
  { httpApiStatus: 409 },
) {}

const IdOrSlug = Schema.Union([
  Schema.Struct({ id: Schema.String }),
  Schema.Struct({ slug: Schema.String }),
])
const OrganizationId = Schema.Struct({ organization: Schema.String })
const ActiveChoice = Schema.Struct({ organization: Schema.optionalKey(Schema.NullOr(Schema.String)) })
const NewOrganization = Schema.Struct({ name: Schema.String, slug: Schema.String })
const Rename = Schema.Struct({ organization: Schema.String, name: Schema.String })
const MemberRole = Schema.Struct({ organization: Schema.String, user: Schema.String, role: Schema.String })
const MemberId = Schema.Struct({ organization: Schema.String, user: Schema.String })
const NewInvitation = Schema.Struct({ organization: Schema.String, email: Schema.String, role: Schema.String })
const InvitationInOrganization = Schema.Struct({ organization: Schema.String, invitation: Schema.String })
const InvitationId = Schema.Struct({ invitation: Schema.String })
const InvitationQuery = Schema.Struct({ id: Schema.String })

const Done = HttpApiSchema.NoContent

// Every route of a package, reads too, counts against the limit of the client's address.
const signedIn = [Errors.Unauthorized, Errors.RateLimited, Errors.ServerError] as const
const memberRead = [...signedIn, Errors.InvalidRequest, OrganizationNotFound] as const
const post = [...signedIn, Errors.InvalidRequest, Errors.OriginNotAllowed] as const

class OrgsApiGroup extends HttpApiGroup.make("orgs")
  .add(
    HttpApiEndpoint.get("list", "/org/list", {
      success: Schema.Array(Membership),
      error: signedIn,
    }),
    HttpApiEndpoint.get("get", "/org", {
      query: IdOrSlug,
      success: Organization,
      error: [...memberRead],
    }),
    HttpApiEndpoint.get("access", "/org/access", {
      query: OrganizationId,
      success: Access,
      error: [...memberRead],
    }),
    HttpApiEndpoint.get("activeGet", "/org/active", {
      success: Schema.NullOr(Membership),
      error: signedIn,
    }),
    HttpApiEndpoint.post("activeSet", "/org/active", {
      payload: ActiveChoice,
      success: [Membership, Done],
      error: [...post, OrganizationNotFound],
    }),
    HttpApiEndpoint.post("create", "/org/create", {
      payload: NewOrganization,
      success: Organization,
      error: [
        ...post,
        Errors.NotAllowed,
        SlugTaken,
        TooManyOrganizations,
      ],
    }),
    HttpApiEndpoint.post("update", "/org/update", {
      payload: Rename,
      success: Organization,
      error: [...post, Errors.NotAllowed, OrganizationNotFound],
    }),
    HttpApiEndpoint.post("delete", "/org/delete", {
      payload: OrganizationId,
      success: Done,
      error: [
        ...post,
        Errors.FreshSignInRequired,
        Errors.SecondStepRequired,
        Errors.NotAllowed,
        OrganizationNotFound,
      ],
    }),
    HttpApiEndpoint.post("leave", "/org/leave", {
      payload: OrganizationId,
      success: Done,
      error: [...post, Errors.NotAllowed, OrganizationNotFound, LastOwner],
    }),
    HttpApiEndpoint.get("membersList", "/org/members", {
      query: OrganizationId,
      success: Schema.Array(Member),
      error: [...memberRead],
    }),
    HttpApiEndpoint.post("changeRole", "/org/members/role", {
      payload: MemberRole,
      success: Done,
      error: [
        ...post,
        Errors.FreshSignInRequired,
        Errors.SecondStepRequired,
        Errors.NotAllowed,
        OrganizationNotFound,
        MemberNotFound,
        LastOwner,
        TooManyOrganizations,
      ],
    }),
    HttpApiEndpoint.post("remove", "/org/members/remove", {
      payload: MemberId,
      success: Done,
      error: [
        ...post,
        Errors.FreshSignInRequired,
        Errors.SecondStepRequired,
        Errors.NotAllowed,
        OrganizationNotFound,
        MemberNotFound,
        LastOwner,
      ],
    }),
    HttpApiEndpoint.get("invitationsList", "/org/invitations", {
      query: OrganizationId,
      success: Schema.Array(Invitation),
      error: [...signedIn, Errors.InvalidRequest, Errors.NotAllowed, OrganizationNotFound],
    }),
    HttpApiEndpoint.post("invite", "/org/invitations/create", {
      payload: NewInvitation,
      success: Invitation,
      error: [
        ...post,
        Errors.FreshSignInRequired,
        Errors.SecondStepRequired,
        Errors.NotAllowed,
        OrganizationNotFound,
        AlreadyMember,
        TooManyMembers,
        TooManyInvitations,
      ],
    }),
    HttpApiEndpoint.post("cancel", "/org/invitations/cancel", {
      payload: InvitationInOrganization,
      success: Done,
      error: [
        ...post,
        Errors.NotAllowed,
        OrganizationNotFound,
        InvitationNotFound,
      ],
    }),
    HttpApiEndpoint.get("received", "/org/invitations/received", {
      success: Schema.Array(ReceivedInvitation),
      error: signedIn,
    }),
    HttpApiEndpoint.get("invitation", "/org/invitation", {
      query: InvitationQuery,
      success: ReceivedInvitation,
      error: [...signedIn, Errors.InvalidRequest, InvitationNotFound],
    }),
    HttpApiEndpoint.post("accept", "/org/invitations/accept", {
      payload: InvitationId,
      success: Membership,
      error: [
        ...post,
        Errors.NotAllowed,
        InvitationNotFound,
        TooManyMembers,
        TooManyOrganizations,
      ],
    }),
    HttpApiEndpoint.post("reject", "/org/invitations/reject", {
      payload: InvitationId,
      success: Done,
      error: [...post, InvitationNotFound],
    }),
  )
{}

class OrgsApi extends HttpApi.make("blood-oath-orgs").add(OrgsApiGroup) {}

type Groups = typeof OrgsApiGroup["endpoints"]

type OrganizationLookup =
  | { readonly id: string }
  | { readonly slug: string }

export class Orgs extends Context.Service<Orgs, {
  /** The caller's memberships, oldest first. */
  readonly list: Read<Groups["list"]>
  /** One organization, by id or by its URL name. */
  readonly get: (where: OrganizationLookup) => Read<Groups["get"]>
  /** The caller's role and what it may do in an organization. */
  readonly access: (input: { readonly organization: string }) => Read<Groups["access"]>
  /** Makes an organization. The caller becomes its owner. */
  readonly create: (input: { readonly name: string; readonly slug: string }) => Read<Groups["create"]>
  /** Renames an organization. Its URL name never changes. */
  readonly update: (input: { readonly organization: string; readonly name: string }) => Read<Groups["update"]>
  /** Deletes an organization and everything in it. */
  readonly delete: (input: { readonly organization: string }) => Read<Groups["delete"]>
  /** Leaves an organization. The last owner cannot leave. */
  readonly leave: (input: { readonly organization: string }) => Read<Groups["leave"]>
  readonly active: {
    /** The active organization of this session, or `null` when there is none. */
    readonly get: Read<Groups["activeGet"]>
    /** Sets or clears the active organization of this session. */
    readonly set: (input: { readonly organization?: string | null }) => Read<Groups["activeSet"], Membership | null>
  }
  readonly members: {
    readonly list: (input: { readonly organization: string }) => Read<Groups["membersList"]>
    readonly changeRole: (input: {
      readonly organization: string
      readonly user: string
      readonly role: string
    }) => Read<Groups["changeRole"]>
    readonly remove: (input: { readonly organization: string; readonly user: string }) => Read<Groups["remove"]>
  }
  readonly invitations: {
    /** Open invitations of an organization, latest first. */
    readonly list: (input: { readonly organization: string }) => Read<Groups["invitationsList"]>
    readonly create: (input: {
      readonly organization: string
      readonly email: string
      readonly role: string
    }) => Read<Groups["invite"]>
    readonly cancel: (input: {
      readonly organization: string
      readonly invitation: string
    }) => Read<Groups["cancel"]>
    /** Invitations to the caller's address that still stand. */
    readonly received: Read<Groups["received"]>
    /** One invitation to the caller's address. */
    readonly get: (input: { readonly id: string }) => Read<Groups["invitation"]>
    readonly accept: (input: { readonly invitation: string }) => Read<Groups["accept"]>
    readonly reject: (input: { readonly invitation: string }) => Read<Groups["reject"]>
  }
}>()("blood-oath/Orgs") {
  static readonly make = Effect.fnUntraced(function*(options?: { readonly basePath?: string | undefined }) {
    const api = yield* HttpApiClient.make(OrgsApi, {
      transformClient: HttpClient.mapRequest(HttpClientRequest.prependUrl(options?.basePath ?? "/api/auth")),
    })

    return Orgs.of({
      list: tidy(api.orgs.list({})),
      get: (where) => tidy(api.orgs.get({ query: where })),
      access: (input) => tidy(api.orgs.access({ query: input })),
      create: (input) => tidy(api.orgs.create({ payload: input })),
      update: (input) => tidy(api.orgs.update({ payload: input })),
      delete: (input) => tidy(api.orgs.delete({ payload: input })),
      leave: (input) => tidy(api.orgs.leave({ payload: input })),
      active: {
        get: tidy(api.orgs.activeGet({})),
        set: (input) =>
          tidy(api.orgs.activeSet({ payload: input })).pipe(
            Effect.map((value) => value ?? null),
          ),
      },
      members: {
        list: (input) => tidy(api.orgs.membersList({ query: input })),
        changeRole: (input) => tidy(api.orgs.changeRole({ payload: input })),
        remove: (input) => tidy(api.orgs.remove({ payload: input })),
      },
      invitations: {
        list: (input) => tidy(api.orgs.invitationsList({ query: input })),
        create: (input) => tidy(api.orgs.invite({ payload: input })),
        cancel: (input) => tidy(api.orgs.cancel({ payload: input })),
        received: tidy(api.orgs.received({})),
        get: (input) => tidy(api.orgs.invitation({ query: input })),
        accept: (input) => tidy(api.orgs.accept({ payload: input })),
        reject: (input) => tidy(api.orgs.reject({ payload: input })),
      },
    })
  })

  /** Needs an `HttpClient`. Most pages want `Orgs.layer`. */
  static readonly layerWith = (options?: { readonly basePath?: string | undefined }) =>
    Layer.effect(Orgs, Orgs.make(options))

  /** For a web page: `fetch`. */
  static readonly layer = (options?: { readonly basePath?: string | undefined }) =>
    Orgs.layerWith(options).pipe(Layer.provide(FetchHttpClient.layer))
}
