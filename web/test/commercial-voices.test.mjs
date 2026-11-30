import assert from "node:assert/strict"
import { test } from "node:test"
import { parseCommercialUse } from "../scripts/update-commercial-voices.mjs"

const doc = `# Commercial use

| Voice | Dataset license |
| ----- | --------------- |
| \`nl_BE-rdh-medium\` (the base itself) | CC0 |
| \`pt_PT-tugão-medium\` | CC0 |

## Voices trained from scratch

| Voice | Dataset license | Notes |
| ----- | --------------- | ----- |
| \`en_GB-cori-high\` | Public domain | |

## What the licenses ask of you

| License | What it asks |
| ------- | ------------ |
| CC0, public domain | Nothing. |

## Not on this list

* \`en_US-amy-medium\` has no documented license.
`

test("reads voice keys from Voice tables only", () => {
  const { voices, errors } = parseCommercialUse(doc)
  assert.deepEqual(errors, [])
  assert.deepEqual(voices, ["en_GB-cori-high", "nl_BE-rdh-medium", "pt_PT-tugão-medium"])
})

test("fails on a row it can't read", () => {
  const { errors } = parseCommercialUse(doc.replace("| `en_GB-cori-high` |", "| Cori (high) |"))
  assert.equal(errors.length, 1)
  assert.match(errors[0], /can't read a voice key/)
})

test("fails when the format changes", () => {
  assert.ok(parseCommercialUse(doc.replaceAll("| Voice |", "| Model |")).errors.some(e => /no table/.test(e)))
  assert.ok(parseCommercialUse(doc.replace("## Not on this list", "## Excluded")).errors.some(e => /Not on this list/.test(e)))
})

test("fails on a Voice table inside the exclusions", () => {
  const { errors } = parseCommercialUse(doc + "\n| Voice | Why |\n| - | - |\n| `en_US-amy-medium` | no license |\n")
  assert.match(errors[0], /under "Not on this list"/)
})
