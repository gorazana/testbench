# Gorazana test bench

A bare Gorazana core application (Goravel 1.18 plus `gorazana/core`, no
modules) for developing and testing one package against the real core.

```bash
./testbench init                      # latest core; or --core ../core for a local checkout
./testbench add ../tenancy ../defender ../my-package   # dependencies first
./testbench test ../my-package        # go vet + go test, _testbench feature tests, Vitest
./testbench serve                     # http://127.0.0.1:3000
./testbench reset
```

- `add` links each package checkout into `app/modules/<group>/<key>` (for the
  React pages and discovery) and into `app/go.mod` with a `replace`
  directive, registers its descriptor in `app/bootstrap/modules.go`, then
  regenerates types and glyphs, builds and migrates.
- A package keeps feature tests that boot an application under
  `_testbench/` and imports the app as `app/...`; `test` copies them into
  `app/tests/packages/<key>` with the app's module path.
- Packages are made with `go run github.com/gorazana/core/cmd/gorazana new-package <key> --group <group>`.
- Most packages use tenant storage and need `gorazana/tenancy` (and
  `gorazana/defender` for sign-in) added first.

Requires Go 1.26.11, Node 22, `tygo` (`go install github.com/gzuidhof/tygo@latest`).
