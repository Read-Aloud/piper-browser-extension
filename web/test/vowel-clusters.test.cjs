const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const {test} = require('node:test')
const ts = require('typescript')

function loadPhonemizer() {
  const exports = {}
  const source = fs.readFileSync(path.join(__dirname, '../src/phonemizer.ts'), 'utf8')
  const {outputText} = ts.transpileModule(source, {
    compilerOptions: {module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2020},
  })
  vm.runInNewContext(outputText, {
    exports, require: () => ({default: {}, lazy: fn => fn}), console,
  })
  return exports
}

const {makeVowelClusterMerger} = loadPhonemizer()

test('no merger without vowel_clusters', () => {
  assert.equal(makeVowelClusterMerger(undefined), undefined)
  assert.equal(makeVowelClusterMerger([]), undefined)
})

test('merges diphthongs like Piper 1.5', () => {
  const merge = makeVowelClusterMerger([["a","ɪ"], ["a","ʊ"], ["e","ɪ"], ["o","ʊ"], ["ɔ","ɪ"]])
  // "sky town" as espeak-ng writes it, one codepoint per entry
  assert.deepEqual(
    [...merge([..."skˈaɪ tˈaʊn"])],
    ["s", "k", "ˈ", "aɪ", " ", "t", "ˈ", "aʊ", "n"],
  )
  // a stress mark between the letters is not a cluster
  assert.deepEqual([...merge(["a", "ˈ", "ɪ", "ɪ"])], ["a", "ˈ", "ɪ", "ɪ"])
})

test('longest cluster wins', () => {
  const merge = makeVowelClusterMerger([["a","ɪ"], ["a","ɪ","ə"]])
  assert.deepEqual([...merge(["a","ɪ","ə","a","ɪ"])], ["aɪə", "aɪ"])
})
