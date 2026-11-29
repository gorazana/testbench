import assert from 'node:assert/strict'
import { cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative } from 'node:path'
import test from 'node:test'
import { materialize, refresh, validateInstallation } from './materialize.mjs'

function fixture(t) {
  const root = mkdtempSync(join(tmpdir(), 'gorazana-materialize-'))
  t.after(() => rmSync(root, { recursive: true, force: true }))
  const app = join(root, 'app'), source = join(root, 'defender')
  for (const directory of [app, source, join(source, 'resources/brand/icons'), join(source, 'http/props'), join(source, '_testbench'), join(source, '.git')]) mkdirSync(directory, { recursive: true })
  writeFileSync(join(source, 'module.json'), JSON.stringify({ key: 'access', defaultGroup: 'identity' }))
  writeFileSync(join(source, 'module.go'), 'package defender\n')
  writeFileSync(join(source, 'go.mod'), 'module github.com/gorazana/defender\n')
  writeFileSync(join(source, 'resources/brand/icons/accounts.svg'), '<svg/>')
  writeFileSync(join(source, 'http/props/page.go'), 'package props\ntype Page struct { Name string }\n')
  return { app, source, target: join(app, 'modules/identity/access') }
}

test('migrates the old root symlink to discoverable real files without a nested Go module', t => {
  const { app, source, target } = fixture(t)
  mkdirSync(join(app, 'modules/identity'), { recursive: true })
  symlinkSync(source, target)
  materialize(app, source)
  assert.equal(lstatSync(target).isDirectory(), true)
  assert.equal(lstatSync(join(target, 'resources/brand/icons')).isDirectory(), true)
  assert.equal(readFileSync(join(target, 'resources/brand/icons/accounts.svg'), 'utf8'), '<svg/>')
  assert.match(readFileSync(join(target, 'http/props/page.go'), 'utf8'), /type Page/)
  for (const path of ['go.mod', '.git', '_testbench']) assert.equal(existsSync(join(target, path)), false)
  assert.equal(existsSync(join(source, 'go.mod')), true)
})

test('refresh picks up checkout edits and removes deleted resources', t => {
  const { app, source, target } = fixture(t)
  materialize(app, source)
  rmSync(join(source, 'resources/brand/icons/accounts.svg'))
  writeFileSync(join(source, 'http/props/page.go'), 'package props\ntype Page struct { Title string }\n')
  refresh(app)
  assert.equal(existsSync(join(target, 'resources/brand/icons/accounts.svg')), false)
  assert.match(readFileSync(join(target, 'http/props/page.go'), 'utf8'), /Title string/)
})

test('refuses unsafe names, symlinked assets and unregistered destination directories', t => {
  const { app, source, target } = fixture(t)
  symlinkSync(join(source, 'module.go'), join(source, 'resources/brand/icons/unsafe.svg'))
  assert.throws(() => materialize(app, source), /unsupported package file/)
  rmSync(join(source, 'resources/brand/icons/unsafe.svg'))
  mkdirSync(target, { recursive: true })
  writeFileSync(join(target, 'keep.txt'), 'owned by the application')
  assert.throws(() => materialize(app, source), /unregistered directory/)
  assert.equal(readFileSync(join(target, 'keep.txt'), 'utf8'), 'owned by the application')
  writeFileSync(join(source, 'module.json'), JSON.stringify({ key: '../escape', defaultGroup: 'identity' }))
  assert.throws(() => materialize(app, source), /valid key/)
  writeFileSync(join(source, 'module.json'), JSON.stringify({ defaultGroup: 'identity' }))
  assert.throws(() => materialize(app, source), /valid key/)
})

test('refuses a symlink in destination parents without touching its target', t => {
  const { app, source } = fixture(t)
  symlinkSync(source, join(app, 'modules'))
  assert.throws(() => materialize(app, source), /parent must be a real directory/)
  assert.equal(existsSync(join(source, 'identity')), false)
})

function appModule(app, replacement, requirePackage = true) {
  writeFileSync(join(app, 'go.mod'), `module example.com/testbench\n\ngo 1.20\n\n${requirePackage ? 'require github.com/gorazana/defender v0.0.0\n' : ''}${replacement}\n`)
}

test('validates the registered checkout against a relative local Go replacement', t => {
  const { app, source } = fixture(t)
  materialize(app, source)
  appModule(app, `replace github.com/gorazana/defender => ${JSON.stringify(relative(app, source))}`)
  const alias = join(dirname(source), 'checkout-link')
  symlinkSync(source, alias)
  assert.deepEqual(validateInstallation(app, alias), {
    key: 'access', group: 'identity', mod: 'github.com/gorazana/defender', source,
  })
})

test('rejects an unregistered or different checkout of the same Go module', t => {
  const { app, source, target } = fixture(t)
  assert.throws(() => validateInstallation(app, source), /not registered/)
  materialize(app, source)
  const alternate = join(dirname(source), 'defender-alternate')
  cpSync(source, alternate, { recursive: true })
  assert.throws(() => validateInstallation(app, alternate), /registered checkout/)
  assert.equal(readFileSync(join(target, 'resources/brand/icons/accounts.svg'), 'utf8'), '<svg/>')
})

test('rejects invalid or changed package identity before touching copied tests', t => {
  const { app, source } = fixture(t)
  materialize(app, source)
  const copiedTests = join(app, 'tests/packages/access')
  mkdirSync(copiedTests, { recursive: true })
  writeFileSync(join(copiedTests, 'keep.txt'), 'keep copied tests')
  for (const key of ['../../..', 'access\n', undefined]) {
    writeFileSync(join(source, 'module.json'), JSON.stringify({ key, defaultGroup: 'identity' }))
    assert.throws(() => validateInstallation(app, source), /valid key/)
  }
  writeFileSync(join(source, 'module.json'), JSON.stringify({ key: 'access', defaultGroup: 'platform' }))
  assert.throws(() => validateInstallation(app, source), /registered identity/)
  writeFileSync(join(source, 'module.json'), JSON.stringify({ key: 'access', defaultGroup: 'identity' }))
  writeFileSync(join(source, 'go.mod'), 'module example.com/different\n')
  assert.throws(() => validateInstallation(app, source), /registered identity/)
  assert.equal(readFileSync(join(copiedTests, 'keep.txt'), 'utf8'), 'keep copied tests')
})

test('rejects missing, remote, version-specific or divergent Go replacements', t => {
  const { app, source } = fixture(t)
  materialize(app, source)
  const alternate = join(dirname(source), 'defender-alternate')
  cpSync(source, alternate, { recursive: true })
  const correct = `replace github.com/gorazana/defender => ${JSON.stringify(source)}`
  for (const replacement of [
    '',
    'replace github.com/gorazana/defender => example.com/other v0.1.0',
    `replace github.com/gorazana/defender v0.0.0 => ${JSON.stringify(source)}`,
    `${correct}\nreplace github.com/gorazana/defender v0.1.0 => ${JSON.stringify(alternate)}`,
  ]) {
    appModule(app, replacement)
    assert.throws(() => validateInstallation(app, source), /unversioned local Go replacement/)
  }
  appModule(app, `replace github.com/gorazana/defender => ${JSON.stringify(alternate)}`)
  assert.throws(() => validateInstallation(app, source), /Go replacement does not match/)
  appModule(app, correct, false)
  assert.throws(() => validateInstallation(app, source), /not required by/)
})
