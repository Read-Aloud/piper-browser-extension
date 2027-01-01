import { makeDispatcher } from "@lsdsoftware/message-dispatcher"
import config from "./config"
import { PcmData } from "./types"
import { makeMutex } from "./utils"

//the engine: NeuTTS's C++ runtime built for WebAssembly (engine/ in this repo), served beside the page
const engineUrl = new URL('neutts/neutts.js', self.location.href.replace(/[^/]*$/, '')).href
declare function importScripts(...urls: string[]): void
declare function createNeutts(moduleArg: Record<string, unknown>): Promise<NeuttsModule>
importScripts(engineUrl)

interface NeuttsModule {
  FS: {
    mkdir(path: string): void
    writeFile(path: string, data: Uint8Array): void
    unlink(path: string): void
  }
  wasmMemory: WebAssembly.Memory
  ccall(name: string, returnType: string|null, argTypes: string[], args: unknown[]): any
  _malloc(size: number): number
  _free(ptr: number): void
}

const sampleRate = 24000
const numThreads = Math.max(1, Math.min(config.maxThreads, navigator.hardwareConcurrency || 1))

console.info('Using', numThreads, 'of', navigator.hardwareConcurrency, 'threads')


class TransferableResult {
  constructor(public result: unknown, public transfer: Transferable[]) {}
}

const dispatcher = makeDispatcher("neutts-worker", {initialize, addVoice, addChineseData, infer, dispose})

addEventListener("message", event => {
  dispatcher.dispatch(event.data, null, res => {
    if (res.result instanceof TransferableResult) {
      const {result, transfer} = res.result
      res.result = result
      postMessage(res, {transfer})
    }
    else {
      postMessage(res)
    }
  })
})


let engine: NeuttsModule | undefined
const voices = new Map<string, { ptr: number, lang: string }>()
const mutex = makeMutex()

function lastError(m: NeuttsModule) {
  return m.ccall('nt_error', 'string', [], [])
}

async function fetchBytes(url: string) {
  const res = await fetch(url)
  if (!res.ok) throw new Error(`Failed to fetch ${url} (${res.status})`)
  return new Uint8Array(await res.arrayBuffer())
}

async function initialize(args: Record<string, unknown>) {
  if (engine) {
    throw new Error('Already initialized')
  }
  const repoPath = typeof args.repoPath == 'string' ? args.repoPath : config.repoPath

  const [m, backbone, decoder, ...data] = await Promise.all([
    createNeutts({
      locateFile: (path: string) => new URL(path, engineUrl).href,
      //pthreads load the engine script too, not this worker's bundle
      mainScriptUrlOrBlob: engineUrl,
    }),
    ...config.installables.map(file => fetchBytes(`${repoPath}/${file}`)),
    ...config.dataFiles.map(file => fetchBytes(`${repoPath}/data/${file}`)),
  ])
  m.FS.mkdir('/m')
  m.FS.mkdir('/m/data')
  m.FS.mkdir('/v')
  m.FS.writeFile('/m/backbone.gguf', backbone)
  m.FS.writeFile('/m/decoder.gguf', decoder)
  config.dataFiles.forEach((file, i) => {
    const dir = file.slice(0, file.lastIndexOf('/'))
    try { m.FS.mkdir(`/m/data/${dir}`) } catch {}
    m.FS.writeFile(`/m/data/${file}`, data[i])
  })

  const status = m.ccall('nt_open', 'number', ['string', 'string', 'string', 'number'],
    ['/m/backbone.gguf', '/m/decoder.gguf', '/m/data', numThreads])
  if (status != 0) throw new Error(`Failed to load the model: ${lastError(m)}`)
  //the engine has read the weights into its own memory
  m.FS.unlink('/m/backbone.gguf')
  m.FS.unlink('/m/decoder.gguf')
  engine = m

  return {
    sampleRate,
    numThreads,
    hardwareConcurrency: navigator.hardwareConcurrency,
    crossOriginIsolated: self.crossOriginIsolated
  }
}

async function addVoice(args: Record<string, unknown>) {
  if (!engine) {
    throw new Error('Not initialized')
  }
  const { voiceId, file, transcript, lang } = args
  if (typeof voiceId != 'string' || !(file instanceof Uint8Array)
    || typeof transcript != 'string' || typeof lang != 'string') {
    throw new Error('Bad args')
  }
  if (voices.has(voiceId)) return

  const path = `/v/${voiceId.replace(/[^\w.-]/g, '_')}.mtv`
  engine.FS.writeFile(path, file)
  const ptr: number = engine.ccall('nt_voice_open', 'number', ['string', 'string', 'string'], [path, transcript, lang])
  engine.FS.unlink(path)
  if (!ptr) throw new Error(`Failed to open voice ${voiceId}: ${lastError(engine)}`)
  voices.set(voiceId, { ptr, lang })
}

//the Chinese front-end reads its dictionary the first time Chinese text is read
async function addChineseData(args: Record<string, unknown>) {
  if (!engine) {
    throw new Error('Not initialized')
  }
  const { data } = args
  if (!(data instanceof Uint8Array)) throw new Error('Bad args')
  engine.FS.writeFile(`/m/data/${config.chineseDataFile}`, data)
}

async function infer(args: Record<string, unknown>) {
  if (!engine) {
    throw new Error('Not initialized')
  }
  const { text, voiceId } = args
  if (typeof text != 'string' || typeof voiceId != 'string') {
    throw new Error('Bad args')
  }
  const voice = voices.get(voiceId)
  if (!voice) throw new Error(`Voice not added: ${voiceId}`)
  const m = engine

  //nothing to read (e.g. the empty last sentence after a trailing 。 or a blank line): return no audio
  if (!/[\p{L}\p{N}]/u.test(text)) {
    return new TransferableResult({ samples: new Float32Array(0), sampleRate, numChannels: 1, synthMs: 0 }, [])
  }

  //time only the synthesis itself, not the wait for the mutex
  const { samples, synthMs } = await mutex.runExclusive(async () => {
    const start = performance.now()
    const nPtr = m._malloc(4)
    try {
      const ptr: number = m.ccall('nt_synthesize', 'number', ['number', 'string', 'string', 'number', 'number'],
        [voice.ptr, text, voice.lang, 42, nPtr])
      const n = new Int32Array(m.wasmMemory.buffer, nPtr, 1)[0]
      if (!ptr) throw new Error(`Synthesis failed: ${lastError(m)}`)
      //copy out of the engine's (shared) memory
      const samples = new Float32Array(m.wasmMemory.buffer, ptr, n).slice()
      m.ccall('nt_free', null, ['number'], [ptr])
      return { samples, synthMs: performance.now() - start }
    }
    finally {
      m._free(nPtr)
    }
  })
  const pcmData: PcmData & { synthMs: number } = {
    samples,
    sampleRate,
    numChannels: 1,
    synthMs
  }
  return new TransferableResult(pcmData, [pcmData.samples.buffer])
}

async function dispose() {
  if (!engine) {
    throw new Error('Not initialized')
  }
  for (const { ptr } of voices.values()) engine.ccall('nt_voice_close', null, ['number'], [ptr])
  voices.clear()
  engine.ccall('nt_close', null, [], [])
  engine = undefined
}
