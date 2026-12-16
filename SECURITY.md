# Security

## Reporting a problem

<!-- contact -->
Report it privately at https://github.com/WritChain/writ/security/advisories/new, or write to [@WritChain](https://x.com/WritChain) on X and ask for a private channel. Please do not open a public issue for it.
<!-- /contact -->

A good report names the file and line, what an attacker needs, and what they get. A failing test in the style of `test/unit` is the fastest way to a fix.

## What matters most

1. Anything that lets coins appear, be spent twice, or be spent by someone else.
2. Two honest nodes that disagree about the same chain.
3. A proof the light client accepts for something that is not on the chain.
4. A message or request that stops a node or fills its disk.
5. Anything on the site that could reach the words of a wallet.

## How things stand

- The code is new. Its tests cover the rules, reorganisations, storage, the peer protocol and the light client, and no outside review has taken place yet.
- Curves, hashes and signatures come from the noble libraries, bundled in `lib/vendor`. Hash-based signatures are made by this project's own WebAssembly code, and noble verifies each one before it is used.
- Wallet words stay in the browser's local storage. With a password they are kept encrypted (PBKDF2-SHA-256, AES-256-GCM). A page under a name is shown in a sandboxed frame without scripts.
- The site allows scripts from its own origin only, and cannot be framed.
