import { assert, test } from 'orca/testing'
import { innermost, normalize } from './folders'

test('reads every way to write a Windows folder as one', () => {
  for (const path of ['C:\\Work\\Kites', 'c:/work/kites/', '/c/Work/kites', 'C:/work/./kites', 'C:\\work\\sails\\..\\kites']) {
    assert.equal(normalize(path, true), 'c:/work/kites')
  }
})

test('leaves case and /c/ alone elsewhere', () => {
  assert.equal(normalize('/c/Work/', false), '/c/Work')
  assert.equal(normalize('/', false), '/')
})

test('picks the innermost folder, and not one that only starts the same', () => {
  const places = ['/work', '/work/kites', '/work/kit'].map((path) => ({ id: path, path }))
  assert.equal(innermost(places, '/work/kites/src')?.path, '/work/kites')
  assert.equal(innermost(places, '/work/kitesurf')?.path, '/work')
  assert.equal(innermost(places, '/other'), undefined)
})

test('always picks the same one of two workspaces on one folder', () => {
  const places = [{ id: 'b', path: '/work' }, { id: 'a', path: '/work/' }]
  assert.deepEqual([innermost(places, '/work')?.id, innermost(places.reverse(), '/work')?.id], ['a', 'a'])
})
