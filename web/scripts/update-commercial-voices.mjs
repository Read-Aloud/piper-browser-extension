// Regenerates src/commercial-voices.json from COMMERCIAL_USE.md in the Piper
// repo, the list of voices whose whole training chain permits commercial use.
// Runs automatically before build-release (see package.json), so deploy-prod
// always ships the current list.
//
// Usage: node web/scripts/update-commercial-voices.mjs
//
// The file is free-form Markdown. Voices are read from the rows of its tables
// whose first column is headed "Voice"; the "Not on this list" section is
// skipped. Because the result is shown to users as a licensing claim, anything
// unexpected stops the build instead of being dropped silently:
//   - a row in a Voice table whose first cell isn't a backticked voice key
//   - a document with no Voice tables at all, or no "Not on this list" section
//   - a fetch failure
// Listed voices that aren't in the catalog's voices.json yet (for example a new
// quality not published to Hugging Face) are kept and reported as a warning.

import { writeFile } from "node:fs/promises"
import { pathToFileURL } from "node:url"

export const sourceUrl = "https://github.com/OHF-Voice/piper1-gpl/blob/main/docs/COMMERCIAL_USE.md"
const rawUrl = "https://raw.githubusercontent.com/OHF-Voice/piper1-gpl/main/docs/COMMERCIAL_USE.md"
const voicesUrl = "https://huggingface.co/rhasspy/piper-voices/resolve/main/voices.json"
const outFile = new URL("../src/commercial-voices.json", import.meta.url)

const voiceKeyRe = /^`([a-z]{2,3}_[A-Z]{2}-[^`\s]+-(?:x_low|low|medium|high))`/u

export function parseCommercialUse(markdown) {
  const voices = new Set()
  const errors = []
  let section = ""
  let inVoiceTable = false
  let sawVoiceTable = false
  let sawExclusions = false
  const lines = markdown.normalize("NFC").split(/\r?\n/)
  lines.forEach((line, i) => {
    const heading = line.match(/^#{1,6}\s+(.*)$/)
    if (heading) {
      section = heading[1].trim()
      if (/^not on this list/i.test(section)) sawExclusions = true
      inVoiceTable = false
      return
    }
    if (!line.trim().startsWith("|")) {
      inVoiceTable = false
      return
    }
    const cells = line.trim().replace(/^\||\|$/g, "").split("|").map(c => c.trim())
    if (cells.every(c => /^:?-+:?$/.test(c))) return // separator row
    const prev = lines[i - 1]?.trim() ?? ""
    if (!prev.startsWith("|")) {
      // header row of a new table
      inVoiceTable = /^voice$/i.test(cells[0])
      if (inVoiceTable) sawVoiceTable = true
      return
    }
    if (!inVoiceTable) return
    if (/^not on this list/i.test(section)) {
      errors.push(`line ${i + 1}: Voice table under "${section}"; not sure whether it lists allowed voices`)
      return
    }
    const key = cells[0].match(voiceKeyRe)?.[1]
    if (key) voices.add(key)
    else errors.push(`line ${i + 1}: can't read a voice key from ${JSON.stringify(cells[0])}`)
  })
  if (!sawVoiceTable) errors.push("no table with a \"Voice\" column found; the file's format may have changed")
  if (!sawExclusions) errors.push("no \"Not on this list\" section found; the file's format may have changed")
  if (voices.size == 0) errors.push("no voices found")
  return { voices: [...voices].sort(), errors }
}

async function fetchText(url) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`${res.status} ${url}`)
  return res.text()
}

if (process.argv[1] && import.meta.url == pathToFileURL(process.argv[1]).href) {
  const [markdown, voicesJson] = await Promise.all([fetchText(rawUrl), fetchText(voicesUrl)])
  const { voices, errors } = parseCommercialUse(markdown)
  if (errors.length) {
    console.error(`COMMERCIAL_USE.md could not be read reliably (${sourceUrl}):`)
    for (const e of errors) console.error("  " + e)
    console.error("Fix the parser in web/scripts/update-commercial-voices.mjs before deploying.")
    process.exit(1)
  }
  const catalog = new Set(Object.keys(JSON.parse(voicesJson)).map(k => k.normalize("NFC")))
  const unknown = voices.filter(k => !catalog.has(k))
  await writeFile(outFile, JSON.stringify({ source: sourceUrl, voices }, null, 2) + "\n")
  console.log(`Wrote ${voices.length} commercial-use voices to ${outFile.pathname}`)
  if (unknown.length) console.warn(`Warning: listed but not in voices.json, so not shown: ${unknown.join(", ")}`)
}
