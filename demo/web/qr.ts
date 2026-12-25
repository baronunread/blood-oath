// A QR code (ISO/IEC 18004), only what an `otpauth:` address needs: bytes, error correction level M,
// versions 1 to 13. So the secret of two-factor goes to no other service and needs no library.

/** For each version: error correction bytes in a block, and the number of blocks. */
const levels: ReadonlyArray<readonly [number, number]> = [
  [10, 1], [16, 1], [26, 1], [18, 2], [24, 2], [16, 4], [18, 4], [22, 4], [22, 5], [26, 5], [30, 5], [22, 8], [22, 9],
]

/** How many bytes a version holds, of data and error correction together. */
const capacity = (version: number) => {
  let modules = (16 * version + 128) * version + 64
  if (version >= 2) {
    const aligned = Math.floor(version / 7) + 2
    modules -= (25 * aligned - 10) * aligned - 55
    if (version >= 7) modules -= 36
  }
  return modules >> 3
}

/** Multiplication in GF(256) with the polynomial of QR codes. */
const times = (x: number, y: number) => {
  let z = 0
  for (let i = 7; i >= 0; i--) z = (z << 1) ^ ((z >>> 7) * 0x11d) ^ (((y >>> i) & 1) * x)
  return z
}

/** The Reed-Solomon bytes of one block. */
const correction = (data: ReadonlyArray<number>, length: number) => {
  const divisor = [...Array<number>(length - 1).fill(0), 1]
  for (let i = 0, root = 1; i < length; i++, root = times(root, 2)) {
    for (let j = 0; j < length; j++) divisor[j] = times(divisor[j]!, root) ^ (divisor[j + 1] ?? 0)
  }
  const rest = Array<number>(length).fill(0)
  for (const byte of data) {
    const factor = byte ^ rest.shift()!
    rest.push(0)
    divisor.forEach((c, i) => { rest[i]! ^= times(c, factor) })
  }
  return rest
}

/** Data and error correction bytes of all blocks, in the order they are drawn. */
const codewords = (bytes: Uint8Array) => {
  const fits = (version: number) => {
    const [length, blocks] = levels[version - 1]!
    return bytes.length + (version < 10 ? 2 : 3) <= capacity(version) - length * blocks
  }
  const version = levels.findIndex((_, i) => fits(i + 1)) + 1
  if (version === 0) throw new Error("too long for a QR code")
  const [length, count] = levels[version - 1]!
  const room = capacity(version) - length * count

  const bits: number[] = []
  const put = (value: number, size: number) => { for (let i = size - 1; i >= 0; i--) bits.push((value >>> i) & 1) }
  put(4, 4)
  put(bytes.length, version < 10 ? 8 : 16)
  for (const byte of bytes) put(byte, 8)
  put(0, Math.min(4, room * 8 - bits.length))
  put(0, (8 - (bits.length % 8)) % 8)
  for (let pad = 0xec; bits.length < room * 8; pad ^= 0xec ^ 0x11) put(pad, 8)
  const data = Array.from({ length: room }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((byte, bit) => (byte << 1) | bit, 0))

  // The last blocks hold one byte more than the first ones.
  const short = Math.floor(room / count)
  const longFrom = count - (room % count)
  let from = 0
  const blocks = Array.from({ length: count }, (_, i) => data.slice(from, from += short + (i < longFrom ? 0 : 1)))
  const checks = blocks.map((block) => correction(block, length))
  const columns = (of: number[][], size: number) =>
    Array.from({ length: size }, (_, i) => of.flatMap((block) => i < block.length ? [block[i]!] : [])).flat()
  return { version, all: [...columns(blocks, short + 1), ...columns(checks, length)] }
}

/** The modules of the code for `text`, row by row. `true` is dark. */
export const qr = (text: string): boolean[][] => {
  const { version, all } = codewords(new TextEncoder().encode(text))
  const size = 17 + 4 * version
  const grid = Array.from({ length: size }, () => Array<boolean>(size).fill(false))
  const fixed = Array.from({ length: size }, () => Array<boolean>(size).fill(false))
  const set = (x: number, y: number, dark: boolean) => {
    grid[y]![x] = dark
    fixed[y]![x] = true
  }
  const square = (cx: number, cy: number, radius: number, dark: (ring: number) => boolean) => {
    for (let y = -radius; y <= radius; y++) {
      for (let x = -radius; x <= radius; x++) {
        if (cx + x >= 0 && cx + x < size && cy + y >= 0 && cy + y < size) set(cx + x, cy + y, dark(Math.max(Math.abs(x), Math.abs(y))))
      }
    }
  }

  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0)
    set(i, 6, i % 2 === 0)
  }
  for (const [x, y] of [[3, 3], [size - 4, 3], [3, size - 4]] as const) square(x, y, 4, (ring) => ring !== 2 && ring !== 4)
  if (version > 1) {
    const count = Math.floor(version / 7) + 2
    const step = Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2
    const places = [6]
    for (let place = version * 4 + 10; places.length < count; place -= step) places.splice(1, 0, place)
    const last = places.length - 1
    places.forEach((x, i) => places.forEach((y, j) => {
      // Not where the three big squares are.
      if (!(i === 0 && j === 0) && !(i === 0 && j === last) && !(i === last && j === 0)) square(x, y, 2, (ring) => ring !== 1)
    }))
  }
  if (version >= 7) {
    let rest = version
    for (let i = 0; i < 12; i++) rest = (rest << 1) ^ ((rest >>> 11) * 0x1f25)
    const bits = (version << 12) | rest
    for (let i = 0; i < 18; i++) {
      const dark = ((bits >>> i) & 1) === 1
      set(size - 11 + (i % 3), Math.floor(i / 3), dark)
      set(Math.floor(i / 3), size - 11 + (i % 3), dark)
    }
  }
  // Level M and mask 0, written twice. A code may use any of eight masks, so this one takes the first.
  const format = 0x5412
  const bit = (i: number) => ((format >>> i) & 1) === 1
  for (let i = 0; i < 6; i++) set(8, i, bit(i))
  set(8, 7, bit(6))
  set(8, 8, bit(7))
  set(7, 8, bit(8))
  for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i))
  for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i))
  for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i))
  set(8, size - 8, true)

  // The bytes go up and down in columns of two, from the right.
  let next = 0
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5
    for (let step = 0; step < size; step++) {
      for (const x of [right, right - 1]) {
        const y = ((right + 1) & 2) === 0 ? size - 1 - step : step
        if (fixed[y]![x]) continue
        const data = next < all.length * 8 && ((all[next >> 3]! >>> (7 - (next & 7))) & 1) === 1
        // The mask breaks up large areas of one colour.
        grid[y]![x] = data !== ((x + y) % 2 === 0)
        next++
      }
    }
  }
  return grid
}

/** The code as an SVG, dark on white with the quiet border that scanners need. */
export const qrImage = (text: string) => {
  const grid = qr(text)
  const size = grid.length + 8
  const element = (tag: string, attributes: Record<string, string>) => {
    const made = document.createElementNS("http://www.w3.org/2000/svg", tag)
    for (const [name, value] of Object.entries(attributes)) made.setAttribute(name, value)
    return made
  }
  const image = element("svg", { class: "qr", viewBox: `0 0 ${size} ${size}`, role: "img", "aria-label": "QR code for your authenticator app" })
  const dark = grid.flatMap((row, y) => row.flatMap((on, x) => on ? [`M${x + 4} ${y + 4}h1v1h-1z`] : [])).join("")
  image.append(
    element("rect", { width: String(size), height: String(size), fill: "#fff" }),
    element("path", { d: dark, fill: "#000", "shape-rendering": "crispEdges" }),
  )
  return image
}
