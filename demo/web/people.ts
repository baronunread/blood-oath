// The made-up people of this browser. They stay in `sessionStorage`, so a reload keeps them and
// closing the tab forgets them.

export type Person = {
  address: string
  /** `null` when this tab doesn't know it, because it signed up in another. */
  password: string | null
}

export type Saved = {
  people: Person[]
  /** The address of the person the page is about. */
  who: string
  /** The letters whose link was used. */
  used: number[]
  /** For each new address of a change that is on its way: the old one. */
  moving: Record<string, string>
}

const KEY = "blood-oath-demo"

export const empty = (): Saved => ({ people: [], who: "", used: [], moving: {} })

export const load = (): Saved => {
  try {
    return { ...empty(), ...JSON.parse(sessionStorage.getItem(KEY) ?? "{}") as Partial<Saved> }
  } catch {
    return empty()
  }
}

export const save = (saved: Saved) => {
  // A browser can refuse to store. The page then works until it is reloaded.
  try { sessionStorage.setItem(KEY, JSON.stringify(saved)) } catch {}
}

export const forgetAll = () => {
  try { sessionStorage.removeItem(KEY) } catch {}
}

/** `quiet-raven-7f3k2a@demo.blood-oath.dev` is called "quiet raven". */
export const nameOf = (address: string) => address.split("@")[0]!.split("-").slice(0, 2).join(" ")

const words = `
acorn alder almond amber anchor anvil apple apron arrow ash aspen autumn badge bakery bamboo barley
barrel basil basket beacon beetle bell berry birch biscuit blanket blossom bobbin bonfire boulder
bramble branch brass bread breeze brick bridge bronze brook broom bucket bugle butter button cabin
cactus camel canoe canvas caramel carpet cedar cellar chalk cherry chestnut chimney cider cinder
cinnamon citron clay cliff clover cobalt cobble cocoa compass copper coral cotton cradle crane
crayon cricket crumb crystal cupboard currant cushion cypress daisy dapple dawn dingle dolphin donkey
drawer drift drum dune dusk eagle easel ember fable falcon feather fennel fern ferry fiddle fig
finch fjord flagon flannel flint flute forest fossil fountain garden garlic garnet gazebo ginger
glacier globe goblet gourd granite gravel grove gull hamlet hammer harbor harvest hazel heather
hedge helmet hemlock honey hornet iris island ivory jacket jasper jelly juniper kettle keystone
kiln kite ladder lagoon lantern larch lark laurel lemon lichen lilac linen locket lumber magnet
mallet mango maple marble marsh meadow melon mitten molasses mortar moss mulberry mustard nectar
needle nettle nickel noodle nutmeg oasis oatmeal ochre olive onion orchard otter oven paddle paper
parsley pebble pelican pepper pewter pickle pigeon pillow pine plover plum pocket pollen poppy
porridge potter prairie pumpkin quail quarry quartz quill quince radish raft rafter raisin reed
ribbon rivet rocket rosemary saddle saffron sage salmon sandal satchel scarf shale shingle shovel
silver sickle sleet slipper smoke sorrel spindle spool spruce stencil sugar summit sundial swallow
tallow tandem teapot thimble thistle thunder thyme timber tinder toffee torch trellis trout tulip
tumble turnip twig velvet vessel violet walnut wagon wander waffle wheat whistle wicker willow
window winter wool wren yarrow yonder zephyr
`.trim().split(/\s+/)

/** A number below `count`, each as likely as the others. */
const pick = (count: number) => {
  const limit = 2 ** 32 - (2 ** 32 % count)
  const one = new Uint32Array(1)
  do crypto.getRandomValues(one)
  while (one[0]! >= limit)
  return one[0]! % count
}

export const pickOne = <A>(from: ReadonlyArray<A>) => from[pick(from.length)]!

/** Three words and a number, such as `lantern-moss-thimble-47`. */
export const makePassword = () => `${pickOne(words)}-${pickOne(words)}-${pickOne(words)}-${10 + pick(90)}`
