// Checked by `tsc`, never run.
import type { DateTime, Effect, Layer, Redacted } from "effect"
import type * as ApiKeysModule from "../src/ApiKeys.ts"
import type * as DeviceModule from "../src/DeviceLogin.ts"
import type * as Errors from "../src/Errors.ts"
import type { Auth, Current, Kind, SignIn } from "../src/index.ts"
import type * as OrgsModule from "../src/Orgs.ts"
import type * as PasskeysModule from "../src/Passkeys.ts"
import type * as TwoFactorModule from "../src/TwoFactor.ts"

type Same<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false
type Service = Auth["Service"]

export const signIn: Same<
  Effect.Error<ReturnType<Service["signIn"]["email"]>>,
  | Errors.InvalidRequest | Errors.OriginNotAllowed | Errors.RateLimited | Errors.ServerError
  | Errors.InvalidCredentials | Errors.Blocked | Errors.RequestFailed
> = true
export const value: Same<Effect.Success<ReturnType<Service["signIn"]["email"]>>, SignIn> = true
export const services: Same<Effect.Services<ReturnType<Service["signIn"]["email"]>>, never> = true
export const signUp: Same<
  Effect.Error<ReturnType<Service["signUp"]["email"]>>,
  | Errors.InvalidRequest | Errors.OriginNotAllowed | Errors.RateLimited | Errors.ServerError
  | Errors.WeakPassword | Errors.NotAllowed | Errors.RequestFailed
> = true
export const confirm: Same<
  Effect.Error<ReturnType<Service["signUp"]["confirm"]>>,
  | Errors.InvalidRequest | Errors.OriginNotAllowed | Errors.RateLimited | Errors.ServerError
  | Errors.WeakPassword | Errors.InvalidToken | Errors.InvalidCredentials | Errors.EmailTaken
  | Errors.NotAllowed | Errors.RequestFailed
> = true
export const deleteAccount: Same<
  Effect.Error<Service["account"]["delete"]>,
  | Errors.InvalidRequest | Errors.Unauthorized | Errors.OriginNotAllowed | Errors.FreshSignInRequired
  | Errors.SecondStepRequired | Errors.NotAllowed | Errors.RateLimited | Errors.ServerError | Errors.RequestFailed
> = true
export const deleteValue: Same<Effect.Success<Service["account"]["delete"]>, void> = true
export const githubFailure: Same<Extract<"NotAllowed", Errors.GithubFailure>, "NotAllowed"> = true

type SecondStep = Service["secondStep"]
type Post = Errors.InvalidRequest | Errors.OriginNotAllowed | Errors.RateLimited | Errors.ServerError | Errors.RequestFailed
type Risky = Errors.Unauthorized | Errors.FreshSignInRequired | Errors.SecondStepRequired

export const open: Same<
  Effect.Error<ReturnType<SecondStep["open"]>>,
  Errors.InvalidState | Errors.ServerError | Errors.RequestFailed
> = true
export const openValue: Same<
  Effect.Success<ReturnType<SecondStep["open"]>>,
  { readonly kinds: ReadonlyArray<string>; readonly redirectTo: string | null }
> = true
export const finish: Same<Effect.Error<ReturnType<SecondStep["finish"]>>, Post | Errors.InvalidState | Errors.InvalidAnswer> = true
export const finishValue: Same<Effect.Success<ReturnType<SecondStep["finish"]>>, Current> = true
export const again: Same<Effect.Error<ReturnType<SecondStep["again"]>>, Post | Errors.Unauthorized | Errors.InvalidAnswer> = true
export const againValue: Same<Effect.Success<ReturnType<SecondStep["again"]>>, Current> = true
export const kind: Same<Parameters<SecondStep["finish"]>[0]["kind"], Kind> = true
export const kinds: Same<Kind, "code" | "recovery" | "passkey"> = true
export const change: Same<
  Effect.Error<ReturnType<Service["password"]["change"]>>,
  Post | Risky | Errors.WeakPassword | Errors.InvalidCredentials
> = true
export const linkGithub: Same<
  Effect.Error<ReturnType<Service["accounts"]["linkGithub"]>>,
  Post | Risky | Errors.GithubNotConfigured
> = true
export const unlink: Same<
  Effect.Error<ReturnType<Service["accounts"]["unlink"]>>,
  Post | Risky | Errors.InvalidCredentials | Errors.AccountNotFound | Errors.LastSignInMethod
> = true

export const changeEmail: Same<
  Effect.Error<ReturnType<Service["email"]["change"]>>,
  Post | Risky | Errors.InvalidCredentials | Errors.NotAllowed | Errors.NoPassword
> = true
export const changeEmailValue: Same<Effect.Success<ReturnType<Service["email"]["change"]>>, void> = true
export const confirmEmail: Same<
  Effect.Error<ReturnType<Service["email"]["confirm"]>>,
  Post | Errors.Unauthorized | Errors.InvalidToken | Errors.EmailTaken | Errors.NotAllowed
> = true
export const confirmEmailValue: Same<Effect.Success<ReturnType<Service["email"]["confirm"]>>, Current> = true

type OrgsService = OrgsModule.Orgs["Service"]
type KeysService = ApiKeysModule.ApiKeys["Service"]
type DeviceService = DeviceModule.DeviceLogin["Service"]

type FeaturePost = Errors.InvalidRequest | Errors.Unauthorized | Errors.OriginNotAllowed | Errors.ServerError | Errors.RequestFailed

type OrgsRead = Errors.Unauthorized | Errors.RateLimited | Errors.ServerError | Errors.RequestFailed
type OrgsPost = OrgsRead | Errors.InvalidRequest | Errors.OriginNotAllowed

export const orgsList: Same<
  Effect.Error<OrgsService["list"]>,
  OrgsRead
> = true
export const orgsListValue: Same<Effect.Success<OrgsService["list"]>, ReadonlyArray<OrgsModule.Membership>> = true
export const orgsGet: Same<
  Effect.Error<ReturnType<OrgsService["get"]>>,
  OrgsRead | Errors.InvalidRequest | OrgsModule.OrganizationNotFound
> = true
export const orgsGetValue: Same<Effect.Success<ReturnType<OrgsService["get"]>>, OrgsModule.Organization> = true
export const orgsGetInput: Same<
  Parameters<OrgsService["get"]>[0],
  { readonly id: string } | { readonly slug: string }
> = true
export const orgsAccess: Same<
  Effect.Error<ReturnType<OrgsService["access"]>>,
  OrgsRead | Errors.InvalidRequest | OrgsModule.OrganizationNotFound
> = true
export const orgsAccessValue: Same<Effect.Success<ReturnType<OrgsService["access"]>>, OrgsModule.Access> = true
export const orgsCreate: Same<
  Effect.Error<ReturnType<OrgsService["create"]>>,
  OrgsPost | Errors.NotAllowed | OrgsModule.SlugTaken | OrgsModule.TooManyOrganizations
> = true
export const orgsCreateValue: Same<Effect.Success<ReturnType<OrgsService["create"]>>, OrgsModule.Organization> = true
export const orgsUpdate: Same<
  Effect.Error<ReturnType<OrgsService["update"]>>,
  OrgsPost | Errors.NotAllowed | OrgsModule.OrganizationNotFound
> = true
export const orgsDelete: Same<
  Effect.Error<ReturnType<OrgsService["delete"]>>,
  OrgsPost | Errors.FreshSignInRequired | Errors.SecondStepRequired | Errors.NotAllowed
    | OrgsModule.OrganizationNotFound
> = true
export const orgsDeleteValue: Same<Effect.Success<ReturnType<OrgsService["delete"]>>, void> = true
export const orgsUpdateValue: Same<Effect.Success<ReturnType<OrgsService["update"]>>, OrgsModule.Organization> = true
export const orgsLeaveValue: Same<Effect.Success<ReturnType<OrgsService["leave"]>>, void> = true
export const orgsChangeRoleValue: Same<Effect.Success<ReturnType<OrgsService["members"]["changeRole"]>>, void> = true
export const orgsRemoveValue: Same<Effect.Success<ReturnType<OrgsService["members"]["remove"]>>, void> = true
export const orgsCancelValue: Same<Effect.Success<ReturnType<OrgsService["invitations"]["cancel"]>>, void> = true
export const orgsRejectValue: Same<Effect.Success<ReturnType<OrgsService["invitations"]["reject"]>>, void> = true
export const orgsLeave: Same<
  Effect.Error<ReturnType<OrgsService["leave"]>>,
  Errors.NotAllowed | OrgsPost | OrgsModule.OrganizationNotFound | OrgsModule.LastOwner
> = true
export const orgsActiveGet: Same<
  Effect.Error<OrgsService["active"]["get"]>,
  OrgsRead
> = true
export const orgsActiveGetValue: Same<
  Effect.Success<OrgsService["active"]["get"]>,
  OrgsModule.Membership | null
> = true
export const orgsActiveSet: Same<
  Effect.Error<ReturnType<OrgsService["active"]["set"]>>,
  OrgsPost | OrgsModule.OrganizationNotFound
> = true
export const orgsActiveSetValue: Same<
  Effect.Success<ReturnType<OrgsService["active"]["set"]>>,
  OrgsModule.Membership | null
> = true
export const orgsActiveSetInput: Same<
  Parameters<OrgsService["active"]["set"]>[0],
  { readonly organization?: string | null }
> = true
export const orgsMembersList: Same<
  Effect.Error<ReturnType<OrgsService["members"]["list"]>>,
  OrgsRead | Errors.InvalidRequest | OrgsModule.OrganizationNotFound
> = true
export const orgsMembersListValue: Same<
  Effect.Success<ReturnType<OrgsService["members"]["list"]>>,
  ReadonlyArray<OrgsModule.Member>
> = true
export const orgsChangeRole: Same<
  Effect.Error<ReturnType<OrgsService["members"]["changeRole"]>>,
  OrgsPost | Errors.FreshSignInRequired | Errors.SecondStepRequired | Errors.NotAllowed
    | OrgsModule.OrganizationNotFound | OrgsModule.MemberNotFound | OrgsModule.LastOwner
    | OrgsModule.TooManyOrganizations
> = true
export const orgsRemoveMember: Same<
  Effect.Error<ReturnType<OrgsService["members"]["remove"]>>,
  OrgsPost | Errors.FreshSignInRequired | Errors.SecondStepRequired | Errors.NotAllowed
    | OrgsModule.OrganizationNotFound | OrgsModule.MemberNotFound | OrgsModule.LastOwner
> = true
export const orgsInvitationsList: Same<
  Effect.Error<ReturnType<OrgsService["invitations"]["list"]>>,
  OrgsRead | Errors.InvalidRequest | Errors.NotAllowed | OrgsModule.OrganizationNotFound
> = true
export const orgsInvitationsListValue: Same<
  Effect.Success<ReturnType<OrgsService["invitations"]["list"]>>,
  ReadonlyArray<OrgsModule.Invitation>
> = true
export const orgsInvite: Same<
  Effect.Error<ReturnType<OrgsService["invitations"]["create"]>>,
  OrgsPost | Errors.FreshSignInRequired | Errors.SecondStepRequired | Errors.NotAllowed
    | OrgsModule.OrganizationNotFound | OrgsModule.AlreadyMember | OrgsModule.TooManyMembers
    | OrgsModule.TooManyInvitations
> = true
export const orgsInviteValue: Same<
  Effect.Success<ReturnType<OrgsService["invitations"]["create"]>>,
  OrgsModule.Invitation
> = true
export const orgsCancel: Same<
  Effect.Error<ReturnType<OrgsService["invitations"]["cancel"]>>,
  OrgsPost | Errors.NotAllowed | OrgsModule.OrganizationNotFound | OrgsModule.InvitationNotFound
> = true
export const orgsReceived: Same<
  Effect.Error<OrgsService["invitations"]["received"]>,
  OrgsRead
> = true
export const orgsReceivedValue: Same<
  Effect.Success<OrgsService["invitations"]["received"]>,
  ReadonlyArray<OrgsModule.ReceivedInvitation>
> = true
export const orgsInvitation: Same<
  Effect.Error<ReturnType<OrgsService["invitations"]["get"]>>,
  OrgsRead | Errors.InvalidRequest | OrgsModule.InvitationNotFound
> = true
export const orgsInvitationValue: Same<
  Effect.Success<ReturnType<OrgsService["invitations"]["get"]>>,
  OrgsModule.ReceivedInvitation
> = true
export const orgsAccept: Same<
  Effect.Error<ReturnType<OrgsService["invitations"]["accept"]>>,
  Errors.NotAllowed | OrgsPost | OrgsModule.InvitationNotFound | OrgsModule.TooManyMembers | OrgsModule.TooManyOrganizations
> = true
export const orgsAcceptValue: Same<
  Effect.Success<ReturnType<OrgsService["invitations"]["accept"]>>,
  OrgsModule.Membership
> = true
export const orgsReject: Same<
  Effect.Error<ReturnType<OrgsService["invitations"]["reject"]>>,
  OrgsPost | OrgsModule.InvitationNotFound
> = true
export const orgsServices: Same<Effect.Services<ReturnType<OrgsService["get"]>>, never> = true

export const keysList: Same<
  Effect.Error<ReturnType<KeysService["list"]>>,
  Errors.InvalidRequest | Errors.Unauthorized | ApiKeysModule.KeyNotFound | Errors.RateLimited
    | Errors.ServerError | Errors.RequestFailed
> = true
export const keysListValue: Same<
  Effect.Success<ReturnType<KeysService["list"]>>,
  ReadonlyArray<ApiKeysModule.Key>
> = true
export const keysCreate: Same<
  Effect.Error<ReturnType<KeysService["create"]>>,
  FeaturePost | Errors.FreshSignInRequired | Errors.SecondStepRequired | Errors.NotAllowed
    | ApiKeysModule.KeyNotFound | ApiKeysModule.TooManyKeys | Errors.RateLimited
> = true
export const keysCreateValue: Same<
  Effect.Success<ReturnType<KeysService["create"]>>,
  ApiKeysModule.CreatedKey
> = true
export const keysSecret: Same<ApiKeysModule.CreatedKey["key"], Redacted.Redacted<string>> = true
export const keysUpdate: Same<
  Effect.Error<ReturnType<KeysService["update"]>>,
  FeaturePost | Errors.FreshSignInRequired | Errors.SecondStepRequired | Errors.NotAllowed
    | ApiKeysModule.KeyNotFound | ApiKeysModule.KeyExpired | Errors.RateLimited
> = true
export const keysUpdateValue: Same<
  Effect.Success<ReturnType<KeysService["update"]>>,
  ApiKeysModule.Key
> = true
export const keysDelete: Same<
  Effect.Error<ReturnType<KeysService["delete"]>>,
  FeaturePost | ApiKeysModule.KeyNotFound | Errors.RateLimited
> = true
export const keysDeleteValue: Same<Effect.Success<ReturnType<KeysService["delete"]>>, void> = true
export const keysUpdateInput: Same<
  Parameters<KeysService["update"]>[0],
  {
    readonly owner?: ApiKeysModule.Owner | null
    readonly id: string
    readonly name?: string | null
    readonly permissions?: ReadonlyArray<string> | null
    readonly endsAt?: DateTime.Utc | null
  }
> = true
// `data` is set by the app's server, so the browser can't send it.
export const keysCreateInput: Same<
  keyof Parameters<KeysService["create"]>[0],
  "owner" | "name" | "permissions" | "endsAt"
> = true
export const keysServices: Same<Effect.Services<ReturnType<KeysService["update"]>>, never> = true

type DeviceAsking = DeviceModule.Asking

export const deviceLook: Same<
  Effect.Error<ReturnType<DeviceService["look"]>>,
  FeaturePost | DeviceModule.UnknownCode | Errors.RateLimited
> = true
export const deviceLookValue: Same<
  Effect.Success<ReturnType<DeviceService["look"]>>,
  DeviceAsking
> = true
export const deviceApprove: Same<
  Effect.Error<ReturnType<DeviceService["approve"]>>,
  FeaturePost | Errors.FreshSignInRequired | Errors.SecondStepRequired | DeviceModule.InvalidData
    | DeviceModule.UnknownCode | Errors.RateLimited
> = true
export const deviceApproveValue: Same<Effect.Success<ReturnType<DeviceService["approve"]>>, void> = true
export const deviceDeny: Same<
  Effect.Error<ReturnType<DeviceService["deny"]>>,
  FeaturePost | Errors.FreshSignInRequired | DeviceModule.UnknownCode | Errors.RateLimited
> = true
export const deviceDenyValue: Same<Effect.Success<ReturnType<DeviceService["deny"]>>, void> = true
export const deviceServices: Same<Effect.Services<ReturnType<DeviceService["look"]>>, never> = true

type TwoFactorService = TwoFactorModule.TwoFactor["Service"]
type RecoveryCodes = ReadonlyArray<Redacted.Redacted<string>>
type TwoFactorPost = FeaturePost | Errors.RateLimited | Errors.FreshSignInRequired

export const twoFactorStatus: Same<
  Effect.Error<TwoFactorService["status"]>,
  Errors.Unauthorized | Errors.RateLimited | Errors.ServerError | Errors.RequestFailed
> = true
export const twoFactorStatusValue: Same<Effect.Success<TwoFactorService["status"]>, TwoFactorModule.Status> = true
export const twoFactorStart: Same<
  Effect.Error<ReturnType<TwoFactorService["start"]>>,
  TwoFactorPost | Errors.SecondStepRequired | Errors.InvalidCredentials | TwoFactorModule.TwoFactorAlreadyOn
> = true
export const twoFactorSecret: Same<TwoFactorModule.Started["secret"], Redacted.Redacted<string>> = true
export const twoFactorOn: Same<
  Effect.Error<ReturnType<TwoFactorService["turnOn"]>>,
  Errors.NotAllowed | TwoFactorPost | Errors.SecondStepRequired | Errors.InvalidAnswer | TwoFactorModule.TwoFactorNotStarted
    | TwoFactorModule.TwoFactorAlreadyOn
> = true
export const twoFactorOnValue: Same<Effect.Success<ReturnType<TwoFactorService["turnOn"]>>, RecoveryCodes> = true
export const twoFactorOff: Same<
  Effect.Error<ReturnType<TwoFactorService["turnOff"]>>,
  Errors.NotAllowed | TwoFactorPost | Errors.InvalidAnswer | TwoFactorModule.TwoFactorNotOn
> = true
export const twoFactorOffValue: Same<Effect.Success<ReturnType<TwoFactorService["turnOff"]>>, void> = true
export const twoFactorCodes: Same<
  Effect.Error<ReturnType<TwoFactorService["newRecoveryCodes"]>>,
  Errors.NotAllowed | TwoFactorPost | Errors.InvalidAnswer | TwoFactorModule.TwoFactorNotOn
> = true
export const twoFactorCodesValue: Same<Effect.Success<ReturnType<TwoFactorService["newRecoveryCodes"]>>, RecoveryCodes> = true
export const twoFactorServices: Same<Effect.Services<ReturnType<TwoFactorService["start"]>>, never> = true

type PasskeysService = PasskeysModule.Passkeys["Service"]
type Browsers = PasskeysModule.PasskeyCancelled | PasskeysModule.PasskeyUnavailable
type PasskeySignedIn = Post | Errors.Unauthorized
type PasskeyFresh = Post | Risky

export const passkeysList: Same<
  Effect.Error<PasskeysService["list"]>,
  Errors.Unauthorized | Errors.RateLimited | Errors.ServerError | Errors.RequestFailed
> = true
export const passkeysListValue: Same<Effect.Success<PasskeysService["list"]>, ReadonlyArray<PasskeysModule.Passkey>> = true
export const passkeysAdd: Same<
  Effect.Error<ReturnType<PasskeysService["add"]>>,
  Errors.NotAllowed | PasskeyFresh | Errors.InvalidCredentials | PasskeysModule.TooManyPasskeys | PasskeysModule.PasskeyRefused | Browsers
    | PasskeysModule.PasskeyAlreadyAdded
> = true
export const passkeysAddValue: Same<Effect.Success<ReturnType<PasskeysService["add"]>>, PasskeysModule.Passkey> = true
export const passkeysRename: Same<
  Effect.Error<ReturnType<PasskeysService["rename"]>>,
  PasskeySignedIn | PasskeysModule.PasskeyNotFound
> = true
export const passkeysRemove: Same<
  Effect.Error<ReturnType<PasskeysService["remove"]>>,
  Errors.NotAllowed | PasskeyFresh | PasskeysModule.PasskeyNotFound
> = true
export const passkeysRemoveValue: Same<Effect.Success<ReturnType<PasskeysService["remove"]>>, void> = true
export const passkeysSignIn: Same<
  Effect.Error<PasskeysService["signIn"]>,
  Post | PasskeysModule.PasskeyRefused | Errors.Blocked | Browsers
> = true
export const passkeysSignInValue: Same<Effect.Success<PasskeysService["signIn"]>, Current> = true
export const passkeysAutofill: Same<PasskeysService["signInFromAutofill"], PasskeysService["signIn"]> = true
export const passkeysFinish: Same<
  Effect.Error<PasskeysService["finishSecondStep"]>,
  Post | Errors.InvalidState | Errors.InvalidAnswer | Browsers
> = true
export const passkeysAgain: Same<
  Effect.Error<PasskeysService["secondStepAgain"]>,
  PasskeySignedIn | Errors.InvalidAnswer | Browsers
> = true
export const passkeysServices: Same<Effect.Services<PasskeysService["signInFromAutofill"]>, never> = true
export const passkeysLayer: Same<Layer.Services<ReturnType<typeof PasskeysModule.Passkeys.layer>>, Auth> = true
export const signInWith: Same<
  ReturnType<typeof withRefusal>,
  Effect.Effect<Current, Errors.InvalidState | Errors.RequestFailed>
> = true
declare const service: Service
declare const refused: Effect.Effect<Current, Errors.InvalidState>
const withRefusal = () => service.signInWith(refused)
