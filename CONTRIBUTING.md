# Contributing

Thank you for helping. Issues and pull requests are welcome, in English or Turkish.

## Before you start

- Read `CLAUDE.md` (working rules) and `docs/SECURITY.md`. The rules are strict on purpose:
  content never leaves the device, network calls only in `apps/extension/src/background/transport.ts`,
  no `eval`, no `innerHTML`, every boundary parsed with Zod, no new browser permission without an ADR.
- For anything larger than a bug fix, open an issue first so we can agree on the approach.
- Never put real personal data, keys or tokens in code, tests or issues. Use only the generated
  test vectors in `docs/DETECTORS.md`.

## Pull requests

1. Write the test first, then the code.
2. `pnpm lint && pnpm typecheck && pnpm test` must be green; run `pnpm test:e2e` when you touch the
   extension.
3. User-facing text goes into both `locales/tr.json` and `locales/en.json`.
4. Small commits with Conventional Commit messages (`feat(extension): ...`, `fix(api): ...`).

## License of contributions

The project is licensed under the GNU Affero General Public License v3.0 (`LICENSE`).

The maintainer also offers the software under separate commercial terms (see the README). To keep
that possible, every contribution comes with the following grant. By submitting a pull request you
confirm that:

1. the contribution is your own work, or you have the right to submit it;
2. you license it under the AGPL-3.0; and
3. you additionally grant the project maintainer (github.com/korkmazgozC) a perpetual, worldwide,
   non-exclusive, royalty-free, irrevocable licence to use, modify, sublicense and distribute your
   contribution under other licence terms, including commercial ones.

You keep the copyright in your contribution. If you cannot agree to point 3, say so in the pull
request before it is merged.
