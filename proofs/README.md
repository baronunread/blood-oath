# proofs

Our sign-in rules as small models, checked by Blood's own checker (`pkg/verify`). It tries every order in which the steps can happen and looks for one that breaks the rule.

| File | Rule | What happens without it |
|---|---|---|
| `link.blood` | A request goes ahead only if its own delete removed the link | One reset link changes the password twice |
| `password.blood` | A session carries the version read together with the password hash | An old password still opens the account after a change |
| `unlink.blood` | Lock the user's row before counting sign-in methods | Two tabs remove both, and nobody can sign in |
| `confirm.blood` | The confirmation link works only with the password chosen at sign-up | A thief gets into an account with your address |
| `github.blood` | The returned state must match a cookie in the same browser | You end up inside the thief's account |
| `block.blood` | Blocking raises the version that a session carries | A sign-in on its way gets past the block |
| `device.blood` | A device gets an approval only if its own delete removed the request | One approval signs in two devices |
| `owner.blood` | Lock the organization's row before counting its owners | Two owners leave at once, and nobody owns it |
| `passkey.blood` | A passkey's challenge is deleted, and only while it has not run out, before the answer is checked | One answer opens two sessions, or counts after five minutes |
| `second_step.blood` | The code is used up in the transaction that opens the session, and the open step keeps the version read with the password hash | One code opens two sessions, or an old password still opens the account |
| `two_factor.blood` | Find two-factor off and turn it on in one step, for the secret the code was checked against, and look at the session again there | Someone is shown recovery codes that don't work, or a session that has ended turns it on |

Each model has a switch that removes its rule. The tests need both answers: proved with the rule, and broken without it.

```sh
blood test
```

**What this does not prove.** These are models of the design, not the finished code. They cover only the steps written in them, with two or three requests at a time. Once the code exists, `verify.refine` can run it against the same models.

[blood-oath.dev](https://blood-oath.dev) runs this checker in the reader's browser. `chart.blood` also hands out each rule's whole map, with the rule and without it, and the site draws it as veins. The tests hold the map to the number of situations and steps the checker counted.

```sh
blood build proofs --cdylib --target wasm32-unknown-unknown -o oath.wasm   # needs wasm-ld
```
