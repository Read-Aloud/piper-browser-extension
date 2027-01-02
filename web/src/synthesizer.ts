import { makeDispatcher } from "@lsdsoftware/message-dispatcher"
import config from "./config"
import { getVoice } from "./services"
import { PcmData } from "./types"


//one worker per synthesizer: the engine's threads go away with it on dispose
function makeWorker() {
  const worker = new Worker(new URL("inference-worker.ts", import.meta.url))
  const dispatcher = makeDispatcher("neutts-service", {})
  worker.addEventListener("message", event => dispatcher.dispatch(event.data, null, worker.postMessage))
  return {
    request<T>(method: string, args: Record<string, unknown> = {}, transfer: Transferable[] = []) {
      const id = String(Math.random())
      worker.postMessage({to: "neutts-worker", type: "request", id, method, args}, {transfer})
      return dispatcher.waitForResponse<T>(id)
    },
    terminate() {
      worker.terminate()
    }
  }
}


export interface EngineInfo {
  sampleRate: number
  numThreads: number
  hardwareConcurrency: number
  crossOriginIsolated: boolean
}

export interface SynthesisStats {
  textLength: number
  audioSeconds: number
  synthSeconds: number
}

export function makeSynthesizer(repoPath: string, onSynthesized?: (stats: SynthesisStats) => void) {
  //created on first use, so it starts after the page is controlled by the service worker and its fetches get cached
  const worker = makeWorker()
  const readyPromise = worker.request<EngineInfo>("initialize", { repoPath })

  let chinesePromise: Promise<void>|undefined
  function ensureChinese() {
    if (!chinesePromise) {
      chinesePromise = fetchBytes(`${repoPath}/data/${config.chineseDataFile}`)
        .then(data => worker.request<void>("addChineseData", {data}, [data.buffer]))
      chinesePromise.catch(() => chinesePromise = undefined)
    }
    return chinesePromise
  }

  //voices are opened in the engine on first use
  const addedVoices = new Map<string, Promise<void>>()
  function ensureVoice(voiceId: string) {
    let promise = addedVoices.get(voiceId)
    if (!promise) {
      const voice = getVoice(voiceId)
      promise = readyPromise
        .then(() => voice.lang == 'zh' ? ensureChinese() : undefined)
        .then(() => fetchBytes(`${repoPath}/${voice.file}`))
        .then(file => worker.request<void>("addVoice", {voiceId, file, transcript: voice.transcript, lang: voice.lang}, [file.buffer]))
      promise.catch(() => addedVoices.delete(voiceId))
      addedVoices.set(voiceId, promise)
    }
    return promise
  }

  return {
    readyPromise,
    prepareVoice: ensureVoice,
    async synthesize(text: string, voiceId: string) {
      await ensureVoice(voiceId)
      const {synthMs, ...pcmData} = await worker.request<PcmData & {synthMs: number}>("infer", {text, voiceId})
      const stats: SynthesisStats = {
        textLength: text.length,
        audioSeconds: pcmData.samples.length / pcmData.numChannels / pcmData.sampleRate,
        synthSeconds: synthMs / 1000
      }
      console.debug("Synthesized", stats, text)
      if (pcmData.samples.length) onSynthesized?.(stats)
      return pcmData as PcmData
    },
    async dispose() {
      try {
        await readyPromise
        await worker.request("dispose")
      }
      finally {
        worker.terminate()
      }
    }
  }
}


async function fetchBytes(url: string) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to fetch ${url} (${res.status})`)
  return new Uint8Array(await res.arrayBuffer())
}
