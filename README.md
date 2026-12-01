# Gorazana test bench

> **Archival notice:** The maintained implementation is
> [`github.com/gorazana/core/testbench`](https://github.com/gorazana/core/tree/main/testbench),
> available through `gorazana testbench` (`init`, `add`, `test`, `serve`, `reset`).
> Follow [Core's bench guide](https://github.com/gorazana/core/blob/main/README.md#test-on-a-bench)
> for current package development. This repository is retained for historical
> reference; the instructions below describe the legacy `./testbench` scripts.

A bare Gorazana core application (Goravel 1.18 plus `gorazana/core`, no
modules) for developing and testing one package against the real core.

```bash
./testbench init                      # latest core; or --core ../core for a local checkout
./testbench add ../tenancy ../defender ../my-package   # dependencies first
./testbench test ../my-package        # go vet + go test, _testbench feature tests, Vitest
./testbench serve                     # http://127.0.0.1:3000
./testbench reset
```

- `add` copies ordinary package files into `app/modules/<group>/<key>` (for
  React pages, resource validation and discovery), and links the original
  checkout into `app/go.mod` with a `replace` directive. The copied tree excludes
  the nested `go.mod`, `go.sum`, `.git`, `node_modules` and `_testbench`. It registers its descriptor in `app/bootstrap/modules.go`, then
  regenerates types and glyphs, builds and migrates.
- A package keeps feature tests that boot an application under
  `_testbench/` and imports the app as `app/...`; `test` copies them into
  `app/tests/packages/<key>` with the app's module path.
- Packages are made with `go run github.com/gorazana/core/cmd/gorazana new-package <key> --group <group>`.
- Most packages use tenant storage and need `gorazana/tenancy` (and
  `gorazana/defender` for sign-in) added first.

Requires Go 1.26.11, Node 22, `tygo` (`go install github.com/gzuidhof/tygo@latest`).

Before `test` and `serve`, registered package snapshots are refreshed and types,
routes and glyphs regenerated. Go tests and runtime imports use the original
package checkout. Package assets must be ordinary files, without symlinks.

`test` first verifies that its checkout matches the registered package and the
app's local Go replacement. It builds production frontend assets before running
the Go and React gates, so a fresh `init`, `add`, `test` sequence needs no prior
`serve`. The script disables outer Go workspaces to keep those replacements
authoritative.

Run the materialization regression tests with `node --test materialize.test.mjs`.

Core v0.1.0 references a Vitest setup file and web manifest that its installer
does not publish. Testbench supplies the original catalogue-aware Vitest setup
and a valid host manifest when those files are absent. It preserves existing
host files. Frontend test workers default to two (`TESTBENCH_WORKERS` overrides).

For a browser sign-in smoke test after seeding a disposable account and starting
`./testbench serve`, run `node login-smoke.mjs` with `TESTBENCH_EMAIL` and
`TESTBENCH_PASSWORD` set; `TESTBENCH_URL` defaults to `http://127.0.0.1:3000`.
