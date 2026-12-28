// Small helpers for the page. Text from the server only ever goes into `textContent`.

export const at = <E extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as E

export type Child = Node | string | false | undefined

/** An element with its attributes and children. A string child becomes text, never markup. */
export const make = <K extends keyof HTMLElementTagNameMap>(
  tag: K,
  attributes: Record<string, string | boolean> = {},
  ...children: ReadonlyArray<Child>
): HTMLElementTagNameMap[K] => {
  const element = document.createElement(tag)
  for (const [name, value] of Object.entries(attributes)) {
    if (value !== false) element.setAttribute(name, value === true ? "" : value)
  }
  element.append(...children.filter((child): child is Node | string => child !== false && child !== undefined))
  return element
}

export const say = (text: string, bad = false) => {
  const line = at("say")
  line.textContent = text
  line.classList.toggle("bad", bad)
}

export type Failure = { readonly _tag: string; readonly retryAfterSeconds?: number }

export const explain = (error: Failure) => {
  switch (error._tag) {
    case "InvalidCredentials": return "Wrong address or password."
    case "InvalidToken": return "This link is wrong, used or expired."
    case "Unauthorized": return "Sign in first."
    case "WeakPassword": return "Use 8 to 128 characters."
    case "EmailTaken": return "This address already has an account."
    case "InvalidAnswer": return "That code is wrong or already used."
    case "InvalidState": return "That took too long or too many tries. Sign in again."
    case "SecondStepRequired": return "Answer your second step again, then retry."
    case "FreshSignInRequired": return "Sign out and in again first."
    case "RateLimited": return `Too many attempts. Try again in ${error.retryAfterSeconds} seconds.`
    case "InvalidRequest": return "Check what you typed."
    case "Blocked": return "This account is blocked."
    case "NotAllowed": return "You are not allowed to do that."
    case "SessionNotFound": return "That session has ended already."
    case "OrganizationNotFound": return "There is no such organization, or you are not in it."
    case "MemberNotFound": return "That person is not a member."
    case "SlugTaken": return "That URL name is taken."
    case "AlreadyMember": return "That address is already a member."
    case "LastOwner": return "An organization needs an owner."
    case "TooManyOrganizations": return "You have too many organizations. Delete one first."
    case "TooManyMembers": return "This organization is full."
    case "TooManyInvitations": return "Too many open invitations."
    case "InvitationNotFound": return "This invitation is not for you, or is used or expired."
    case "KeyNotFound": return "There is no such key, or you may not touch it."
    case "TooManyKeys": return "You have too many keys. Delete one first."
    case "TwoFactorAlreadyOn": return "Two-factor is on already."
    case "TwoFactorNotOn": return "Two-factor is off."
    case "TwoFactorNotStarted": return "That took too long. Turn it on again."
    case "PasskeyCancelled": return "No passkey was used. Try again."
    case "PasskeyUnavailable": return "Passkeys are not available in this browser."
    case "PasskeyAlreadyAdded": return "This device already has a passkey for you."
    case "PasskeyRefused": return "This passkey can't be used here."
    case "PasskeyNotFound": return "There is no such passkey."
    case "TooManyPasskeys": return "You have 25 passkeys. Remove one first."
    case "RequestFailed": return "Can't reach the server. Try again."
    default: return `That didn't work (${error._tag}).`
  }
}

/** How long ago, in words. */
export const ago = (time: number) => {
  const minutes = Math.floor((Date.now() - time) / 60_000)
  if (minutes < 1) return "Now"
  if (minutes < 60) return `${minutes} ${minutes === 1 ? "minute" : "minutes"} ago`
  const hours = Math.floor(minutes / 60)
  return `${hours} ${hours === 1 ? "hour" : "hours"} ago`
}
