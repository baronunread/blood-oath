import { argon2Sync, scryptSync } from "node:crypto"
const p = "correct horse battery", s = Buffer.from("0123456789abcdef"), maxmem = 2 ** 28
const t = (n, f) => { const a = performance.now(); for (let i = 0; i < 30; i++) f(); console.log(n, Math.round((performance.now() - a) / 30 * 1000), "us") }
for (let i = 0; i < 3; i++) {
  t("node argon2id 19MiB t2", () => argon2Sync("argon2id", { message: p, nonce: s, parallelism: 1, tagLength: 32, memory: 19456, passes: 2 }))
  t("node scrypt 2^14 r16 p1", () => scryptSync(p, s, 64, { N: 2 ** 14, r: 16, p: 1, maxmem }))
  t("node scrypt 2^15 r8 p3", () => scryptSync(p, s, 64, { N: 2 ** 15, r: 8, p: 3, maxmem }))
}
