import config from "./config"
import type { ModelConfig, PhonemeType } from "./types"
import { lazy } from "./utils"

export interface Phrase {
  readonly phonemes: string[]
  readonly phonemeIds: number[]
  readonly silenceSeconds: number
}


declare function createPiperPhonemize(module: {
  print(output: string): void
}): Promise<{
  callMain(args: string[]): number
}>

const getLocalPhonemizer = lazy(async () => {
  let results: Array<{text: string, phonemes: string[][]}> = []
  const piperPhonemize = await createPiperPhonemize({
    print(output) {
      results.push(JSON.parse(output))
    }
  })
  return {
    phonemize(texts: string[], lang: string) {
      results = []
      const exitCode = piperPhonemize.callMain([
        "--espeak_data", "/espeak-ng-data",
        "--language", lang,
        "--input", JSON.stringify(texts.map(text => ({text}))),
      ])
      if (exitCode != 0) throw new Error("Piper phonemizer failed with exit code " + exitCode)
      return results
    }
  }
})

async function batchPhonemize(texts: string[], lang: string, phonemeType: PhonemeType) {
  try {
    if (phonemeType == "espeak" && !/^(ru|lb|ar)\b/.test(lang)) {
      const {phonemize} = await getLocalPhonemizer()
      return phonemize(texts, lang)
    }
  }
  catch (err) {
    console.error("Failed to use local phonemizer, falling back to server", err)
  }
  const res = await fetch(config.serviceUrl + "/piper?capabilities=batchPhonemize-1.0", {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({
      method: "batchPhonemize",
      type: phonemeType,
      texts,
      lang
    })
  })
  if (!res.ok) throw new Error("Server return " + res.status)
  return await res.json() as Array<{text: string, phonemes: string[][]}>
}


export function makePhonemizer(modelConfig: ModelConfig) {
  const phonemeType = modelConfig.phoneme_type ?? config.defaults.phonemeType
  const sentenceSilenceSeconds = config.defaults.sentenceSilenceSeconds
  const vowelClusters = makeVowelClusterMerger(modelConfig.vowel_clusters)

  return {
    async batchPhonemize(texts: string[]): Promise<Phrase[][]> {
      const results = await batchPhonemize(texts, modelConfig.espeak.voice, phonemeType)
      if (results.length != texts.length || results.some((x,i) => x.text != texts[i])) throw new Error("Unexpected")

      return results.map(result => {
        const sentences = result.phonemes
          .map(phonemes => ({
            phonemes: vowelClusters ? vowelClusters(phonemes) : phonemes,
            silenceSeconds: sentenceSilenceSeconds
          }))

        //TODO: handle phoneme_silence, i.e. break sentences further into phrases to insert phoneme silence
        const phrases = sentences

        return phrases
          .filter(x => x.phonemes.length)
          .map(({phonemes, silenceSeconds}) => ({
            phonemes,
            phonemeIds: toPhonemeIds(phonemes, modelConfig),
            silenceSeconds
          }))
      })
    }
  }
}


//port of _merge_known_vowel_clusters in piper1-gpl's phonemize_espeak.py:
//voices trained with Piper 1.5+ may list vowel_clusters in their config, and expect
//each cluster (e.g. the diphthong "aɪ") fed to the model as its own phoneme id
export function makeVowelClusterMerger(clusters: ModelConfig["vowel_clusters"]) {
  if (!clusters?.length) return undefined
  const keys = new Set(clusters.map(cluster => cluster.join("\u0000")))
  const maxLen = Math.max(...clusters.map(cluster => cluster.length))

  return function(phonemes: readonly string[]): string[] {
    const out = [] as string[]
    let i = 0
    while (i < phonemes.length) {
      let matchLen = 0
      for (let n = Math.min(maxLen, phonemes.length - i); n > 1; n--) {
        if (keys.has(phonemes.slice(i, i + n).join("\u0000"))) {
          matchLen = n
          break
        }
      }
      if (matchLen) {
        out.push(phonemes.slice(i, i + matchLen).join(""))
        i += matchLen
      }
      else {
        out.push(phonemes[i])
        i++
      }
    }
    return out
  }
}


//produced by Codex from Piper's python code

const PINYIN_GROUP_END_PHONEMES = new Set([
  // tones
  "1", "2", "3", "4", "5",

  // long pauses
  "。", ".", "？", "?", "！", "!",

  // short pauses
  "—", "…", "、", "，", ",", "：", ":", "；", ";",

  // space
  " ",
])

function toPhonemeIds(phonemes: readonly string[], modelConfig: ModelConfig): number[] {
  if (!modelConfig.phoneme_id_map) throw new Error("Missing modelConfig.phoneme_id_map")

  const {bos, eos, pad, addBos, addEos, interspersePad} = config.phonemeIdConfig
  const missing = new Set<string>()
  const phonemeIds = [] as number[]
  const idMap = modelConfig.phoneme_id_map

  const pushMapped = (phoneme: string): boolean => {
    const ids = idMap[phoneme]
    if (!ids) {
      missing.add(phoneme)
      return false
    }

    phonemeIds.push(...ids)
    return true
  }

  if (modelConfig.phoneme_type === "pinyin") {
    if (addBos) pushMapped(bos)

    for (const phoneme of phonemes) {
      if (pushMapped(phoneme) && PINYIN_GROUP_END_PHONEMES.has(phoneme)) {
        pushMapped(pad)
      }
    }

    if (addEos) pushMapped(eos)
  }
  else {
    if (addBos) {
      pushMapped(bos)
      if (interspersePad) pushMapped(pad)
    }

    for (const phoneme of phonemes) {
      if (pushMapped(phoneme) && interspersePad) {
        pushMapped(pad)
      }
    }

    if (addEos) pushMapped(eos)
  }

  if (missing.size) console.warn("Missing mapping for phonemes", missing)
  return phonemeIds
}
