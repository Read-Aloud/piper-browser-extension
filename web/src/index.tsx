import * as React from "react"
import * as ReactDOM from "react-dom/client"
import * as rxjs from "rxjs"
import { useImmer } from "use-immer"
import { playAudio } from "./audio"
import config from "./config"
import { advertiseVoices, ensureServiceWorkerIsControlling, isInstalled as checkInstalled, loadVoiceList, messageDispatcher, parseAdvertisedVoiceName, sampler, uninstall } from "./services"
import { makeSpeech } from "./speech"
import { makeSynthesizer, SynthesisStats } from "./synthesizer"
import { LoadState, MyVoice, PcmData, PlayAudio } from "./types"
import { assertNever, immediate, makeWav, printFileSize } from "./utils"

navigator.serviceWorker.register('./sw.js');

ReactDOM.createRoot(document.getElementById("app")!).render(<App />)


function App() {
  const installing = React.useRef(false)
  const [loadState, setLoadState] = React.useState<LoadState|null>(null)
  const [activityLog, setActivityLog] = React.useState("")
  const [showTestForm, setShowTestForm] = React.useState(() => self == top)
  const [showInfoBox, setShowInfoBox] = React.useState(false)
  const [installProgress, setInstallProgress] = useImmer<{ file: string, loaded: number, total: number|null }[]>([])
  const [perf, setPerf] = React.useState({ count: 0, audioSeconds: 0, synthSeconds: 0 })
  const [voiceList, setVoiceList] = React.useState<MyVoice[]|null>(null)
  const [addedVoiceIds, setAddedVoiceIds] = React.useState(loadAddedVoiceIds)
  //voice donations are hit and miss, so they stay out of the voice list until the user adds them
  const availableVoices = React.useMemo(
    () => voiceList?.filter(voice => !isDonation(voice) || addedVoiceIds.includes(voice.id)) ?? null,
    [voiceList, addedVoiceIds]
  )
  const [selectedVoice, setSelectedVoice] = React.useState('')
  const [pauses, setPauses] = React.useState(loadPauses)
  const [test, testUpdater] = useImmer({
    current: null as null|{type: "speaking"}|{type: "synthesizing", percent: number},
    downloadUrl: null as string|null
  })

  const activityLogEl = React.useRef<HTMLTextAreaElement>(null)
  const synthesizer = React.useRef<ReturnType<typeof makeSynthesizer>>(null)
  const speech = React.useRef<ReturnType<typeof makeSpeech>>(null)

  const isInstalled = React.useMemo(() => {
    if (loadState == null) return null
    switch (loadState) {
      case 'not-installed':
      case 'installing': return false
      case 'installed':
      case 'loading':
      case 'loaded':
      case 'in-use': return true
      default: assertNever(loadState)
    }
  }, [
    loadState
  ])

  const loadStateText = React.useMemo(() => {
    if (loadState == null) return null
    switch (loadState) {
      case 'not-installed': return { text: 'Not Installed', statusColor: 'lightgray' }
      case 'installing': return { text: 'Installing', statusColor: 'orange' }
      case "installed": return { text: "Installed", statusColor: 'blue' }
      case "loading": return { text: 'Loading', statusColor: 'orange' }
      case "loaded": return { text: "Ready", statusColor: 'limegreen' }
      case 'in-use': return { text: 'In Use', statusColor: 'red' }
      default: assertNever(loadState)
    }
  }, [
    loadState
  ])


  //startup
  React.useEffect(() => {
    loadVoiceList()
      .then(setVoiceList)
      .catch(reportError)
    ensureServiceWorkerIsControlling().then(() => {
      checkInstalled()
        .then(installed => setLoadState(installed ? 'installed' : 'not-installed'))
        .catch(reportError)
    })
  }, [])

  //Keep added donations in sync with other open pages on this origin.
  React.useEffect(() => {
    const onStorage = (event: StorageEvent) => {
      if (event.key == addedVoicesStorageKey || event.key == null) setAddedVoiceIds(loadAddedVoiceIds())
    }
    addEventListener('storage', onStorage)
    return () => removeEventListener('storage', onStorage)
  }, [])

  React.useEffect(() => {
    if (selectedVoice && availableVoices && !availableVoices.some(voice => `NeuTTS ${voice.id}` == selectedVoice))
      setSelectedVoice('')
  }, [availableVoices, selectedVoice])

  React.useEffect(() => {
    if (isInstalled != null && availableVoices != null)
      advertiseVoices(isInstalled ? availableVoices : [])
  }, [
    isInstalled,
    availableVoices
  ])

  //handle requests
  React.useEffect(() => {
    messageDispatcher.updateHandlers({
      speak: onSpeak,
      synthesize: onSynthesize,
      pause: onPause,
      resume: onResume,
      stop: onStop,
      forward: onForward,
      rewind: onRewind,
      seek: onSeek,
    })
  })

  //auto-scroll activity log
  React.useEffect(() => {
    if (activityLogEl.current)
      activityLogEl.current.scrollTop = activityLogEl.current.scrollHeight
  }, [
    activityLog
  ])



  return (
    <div className="container">
      <div className="text-end text-muted small mt-1 mb-4">
        {isInstalled && !showTestForm && <>
          <span className="link"
            onClick={() => setShowTestForm(true)}>Show test form</span>
          <span className="mx-2">|</span>
        </>}
        <span className="link"
          onClick={() => setShowInfoBox(true)}>What is NeuTTS?</span>
      </div>

      {showTestForm && <div>
        <h2 className="text-muted">Test</h2>
        <form>
          <textarea className="form-control" rows={3} name="text" defaultValue={config.testSpeech} />
          <select className="form-control mt-3" name="voice"
            value={selectedVoice} onChange={event => setSelectedVoice(event.target.value)}>
            <option value="">Select a voice</option>
            {isInstalled && availableVoices?.map(voice =>
              <option key={voice.id} value={`NeuTTS ${voice.id}`}>{voice.label} ({voice.lang})</option>
            )}

          </select>
          <div className="d-flex align-items-center mt-3">
            {test.current == null &&
              <button type="button" className="btn btn-primary" onClick={onTestSpeak}>Speak</button>
            }
            {test.current?.type == "speaking" &&
              <button type="button" className="btn btn-primary" disabled>Speak</button>
            }
            {location.hostname == "localhost" && test.current?.type == "speaking" &&
              <>
                <button type="button" className="btn btn-secondary ms-1" onClick={onPause}>Pause</button>
                <button type="button" className="btn btn-secondary ms-1" onClick={onResume}>Resume</button>
                <button type="button" className="btn btn-secondary ms-1" onClick={onForward}>Forward</button>
                <button type="button" className="btn btn-secondary ms-1" onClick={onRewind}>Rewind</button>
                <button type="button" className="btn btn-secondary ms-1"
                  onClick={() => onSeek({index: Number(prompt())})}>Seek</button>
              </>
            }
            {test.current == null &&
              <button type="button" className="btn btn-secondary ms-1" onClick={onTestSynthesize}>Download</button>
            }
            {test.current?.type == "synthesizing" &&
              <button type="button" className="btn btn-secondary ms-1" disabled>{test.current.percent}%</button>
            }
            {test.current &&
              <button type="button" className="btn btn-secondary ms-1" onClick={onStopTest}>Stop</button>
            }
            {test.downloadUrl &&
              <audio src={test.downloadUrl} controls className="ms-1" />
            }
          </div>
          {perf.count > 0 &&
            <div className="form-text">
              Speed: {(perf.audioSeconds / perf.synthSeconds).toFixed(2)}x real time
              (synthesized {perf.audioSeconds.toFixed(1)}s of audio in {perf.synthSeconds.toFixed(1)}s,
              {" "}{perf.count} sentence{perf.count == 1 ? '' : 's'}).
              Below 1x, playback will have gaps.
              <span className="link ms-2" onClick={() => setPerf({ count: 0, audioSeconds: 0, synthSeconds: 0 })}>reset</span>
            </div>
          }
        </form>
      </div>}

      {activityLog && <div>
        <h2 className="text-muted">Activity Log</h2>
        <textarea className="form-control" disabled rows={4} ref={activityLogEl} value={activityLog} />
      </div>}

      <div>
        <h2 className="text-muted">Install</h2>
        <table className="table table-bordered">
          <thead className="table-light">
            <tr>
              <th>Status</th>
              <th>Options</th>
            </tr>
          </thead>
          <tbody>
            <tr>
              <td>
                <div style={{fontSize: 'larger'}}>
                  {loadStateText && <>
                    <span style={{color: loadStateText.statusColor}}>●</span>
                    <span className="ms-1">{loadStateText.text}</span>
                  </>}
                </div>
                {installProgress.map(({ file, loaded, total }) => <div key={file} className="mt-1">
                  {file} {total
                    ? '[' + printFileSize(total) + '] ' + Math.round(100 * loaded / total) + '%'
                    : printFileSize(loaded)
                  }
                </div>)}
                <div className="mt-4">
                  {!isInstalled && <>
                    <button type="button" className="btn btn-primary"
                      disabled={loadState == null || loadState == 'installing' || voiceList == null}
                      onClick={onInstall}>Install</button>

                  </>}
                  {isInstalled &&
                    <button type="button" className="btn btn-outline-danger"
                      disabled={loadState == 'loading' || loadState == 'in-use'}
                      onClick={onUninstall}>Uninstall</button>
                  }
                </div>
              </td>
              <td valign="top" style={{width: '50%'}}>
                <table className="table table-borderless align-middle mb-0" aria-label="Options">
                  <tbody>
                    {isInstalled && ([
                      ['sentenceSilenceSeconds', 'Pause between sentences'],
                      ['paragraphSilenceSeconds', 'Pause between paragraphs'],
                    ] as const).map(([key, label]) =>
                      <tr key={key}>
                        <th scope="row" className="fw-normal"><label htmlFor={key}>{label}</label></th>
                        <td>
                          <div className="d-flex align-items-center">
                            <input type="number" id={key} className="form-control" style={{width: '6em'}}
                              disabled={loadState == 'in-use'}
                              min={0} max={5} step={0.05} value={pauses[key]}
                              onChange={e => {
                                const value = e.target.valueAsNumber
                                if (isNaN(value) || value < 0 || value > 5) return
                                const next = {...pauses, [key]: value}
                                setPauses(next)
                                savePauses(next)
                              }} />
                            <span className="ms-1">s</span>
                          </div>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </td>
            </tr>
          </tbody>
        </table>
      </div>

      <div>
        <h2 className="text-muted">Voice List</h2>
        {availableVoices && renderVoiceTable(availableVoices, voice => isDonation(voice) &&
          <button type="button" className="btn btn-sm btn-outline-danger ms-2"
            onClick={() => onRemoveDonatedVoice(voice.id)}>Remove</button>
        )}
        <p className="text-muted small">
          A voice reads text best in its own language.
        </p>
      </div>

      <div>
        <h2 className="text-muted">Voice Donations</h2>
        <p className="text-muted small">
          Voices made from recordings donated under CC0 to Kyutai's
          {" "}<a target="_blank" href="https://unmute.sh/voice-donation">Unmute Voice Donation Project</a>.
          Their quality varies, so listen to the sample first. Add a voice to put it in your voice list and make it
          available to Read Aloud. Selections are saved in this browser.
        </p>
        {voiceList && renderVoiceTable(voiceList.filter(isDonation), voice => addedVoiceIds.includes(voice.id)
          ? <button type="button" className="btn btn-sm btn-outline-danger ms-2"
              onClick={() => onRemoveDonatedVoice(voice.id)}>Remove</button>
          : <button type="button" className="btn btn-sm btn-outline-primary ms-2"
              onClick={() => onAddDonatedVoice(voice.id)}>Add voice</button>
        )}
      </div>


      <div className="text-center text-muted small mb-2">
        <span><a target="_blank" href="https://github.com/Read-Aloud/piper-browser-extension/tree/neutts">
          <svg version="1.0" xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 240 240" preserveAspectRatio="xMidYMid meet">
            <g transform="translate(0, 240) scale(0.1, -0.1)" fill="#666666" stroke="none">
              <path d="M970 2301 c-305 -68 -555 -237 -727 -493 -301 -451 -241 -1056 143 -1442 115 -116 290 -228 422 -271 49 -16 55 -16 77 -1 24 16 25 20 25 135 l0 118 -88 -5 c-103 -5 -183 13 -231 54 -17 14 -50 62 -73 106 -38 74 -66 108 -144 177 -26 23 -27 24 -9 37 43 32 130 1 185 -65 96 -117 133 -148 188 -160 49 -10 94 -6 162 14 9 3 21 24 27 48 6 23 22 58 35 77 l24 35 -81 16 c-170 35 -275 96 -344 200 -64 96 -85 179 -86 334 0 146 16 206 79 288 28 36 31 47 23 68 -15 36 -11 188 5 234 13 34 20 40 47 43 45 5 129 -24 214 -72 l73 -42 64 15 c91 21 364 20 446 0 l62 -16 58 35 c77 46 175 82 224 82 39 0 39 -1 55 -52 17 -59 20 -166 5 -217 -8 -30 -6 -39 16 -68 109 -144 121 -383 29 -579 -62 -129 -193 -219 -369 -252 l-84 -16 31 -55 32 -56 3 -223 4 -223 25 -16 c23 -15 28 -15 76 2 80 27 217 101 292 158 446 334 590 933 343 1431 -145 293 -419 518 -733 602 -137 36 -395 44 -525 15z" />
            </g>
          </svg>
        </a> &mdash; </span>
        <span><a target="_blank" href="https://readaloud.app/tos.html" className="muted-link">Terms of Service</a> &mdash; </span>
        <span><a target="_blank" href="https://readaloud.app/privacy.html" className="muted-link">Privacy Policy</a> &mdash; </span>
        <span>&copy; <a target="_blank" href="https://lsdsoftware.com" className="muted-link">LSD Software</a></span>
        <span> &mdash; NeuTTS v{config.appVer}</span>
      </div>

      {showInfoBox &&
        <div className="modal d-block" style={{backgroundColor: "rgba(0,0,0,.5)"}} tabIndex={-1} aria-hidden="true"
          onClick={e => e.target == e.currentTarget && setShowInfoBox(false)}>
          <div className="modal-dialog modal-dialog-centered">
            <div className="modal-content">
              <div className="modal-header">
                <h5 className="modal-title">What is NeuTTS?</h5>
                <button type="button" className="btn-close" aria-label="Close"
                  onClick={() => setShowInfoBox(false)}></button>
              </div>
              <div className="modal-body">
                <p>
                  NeuTTS Mini 1 is a small, multilingual text-to-speech model developed by
                  {" "}<a target="_blank" href="https://huggingface.co/neuphonic/neutts-mini-1">Neuphonic</a>.
                  This page runs it locally in your browser to turn text into speech, in English, French, German,
                  Spanish, Portuguese, Italian, Korean and Chinese.
                </p>
                <p>
                  The model is licensed under the
                  {" "}<a target="_blank" href="https://huggingface.co/ken107/neutts-mini-1/blob/main/LICENSE">NeuTTS Open License 1.1</a>
                  {" "}and runs on Neuphonic's <a target="_blank" href="https://github.com/neuphonic/neutts">open-source engine</a>,
                  built for WebAssembly.
                </p>
                <p>
                  Voices come from Neuphonic and from openly licensed recordings; each has its own license, listed in
                  the voice list. Review the selected voice's terms before using or sharing generated audio.
                  Do not use generated audio to impersonate anyone, or to deceive, defraud, or harm others.
                </p>
              </div>
            </div>
          </div>
        </div>
      }

    </div>
  )


  //controllers

  function reportError(err: unknown) {
    if (err instanceof Error) {
      console.error(err)
      appendActivityLog(String(err))
    }
    else {
      appendActivityLog(JSON.stringify(err))
    }
  }

  function appendActivityLog(text: string) {
    setActivityLog(log => log + text + '\n')
  }

  async function onInstall() {
    if (installing.current || speech.current) return
    installing.current = true
    navigator.storage.persist()
      .then(granted => console.info("Persistent storage:", granted))
      .catch(console.error)

    setLoadState('installing')
    setInstallProgress([])

    rxjs.fromEvent(navigator.serviceWorker, 'message', (e: MessageEvent) => e).pipe(
      rxjs.takeUntil(
        rxjs.defer(async () => {
          const previous = synthesizer.current
          synthesizer.current = null
          if (previous) await previous.dispose()
          synthesizer.current = createSynthesizer()
          return synthesizer.current.readyPromise
            .then(async () => {
              //install the voices, the SW caches them
              //donations added later are downloaded, and cached by the SW, when first used
              await Promise.all(availableVoices!.map(voice => fetch(`${config.repoPath}/${voice.file}`).then(res => {
                if (!res.ok) throw new Error(`Failed to fetch ${res.url} (${res.status})`)
                return res.arrayBuffer()
              })))
            })
            .catch(async err => {
              //A download can fail after the engine is ready; release it before retrying.
              const failed = synthesizer.current
              synthesizer.current = null
              await failed?.dispose().catch(console.error)
              throw err
            })
        })
      )
    ).subscribe({
      next({ data: message }) {
        if (message.type == 'fetch-progress') {
          const { url, loaded, total } = message as { url: string, loaded: number, total: number|null }
          const file = url.split('/').pop()!
          if (!file.endsWith('.gguf')) return
          setInstallProgress(draft => {
            const bucket = draft.find(x => x.file == file)
            if (bucket) bucket.loaded = loaded
            else draft.push({ file, loaded, total })
          })
        }
      },
      complete() {
        installing.current = false
        setPerf({ count: 0, audioSeconds: 0, synthSeconds: 0 })
        setLoadState('loaded')
        setInstallProgress([])
        setShowTestForm(true)
      },
      error(err) {
        installing.current = false
        setInstallProgress([])
        setLoadState('not-installed')
        reportError(err)
      }
    })
  }

  function createSynthesizer() {
    const start = performance.now()
    const synth = makeSynthesizer(config.repoPath, onSynthesized)
    synth.readyPromise
      .then(info => appendActivityLog(
        `Engine ready in ${((performance.now() - start) / 1000).toFixed(1)}s, using ${info.numThreads} of ${info.hardwareConcurrency} threads` +
        (info.crossOriginIsolated ? '' : ' (not cross-origin isolated, multi-threading unavailable)')
      ))
      .catch(() => {})
    return synth
  }

  function onSynthesized({ textLength, audioSeconds, synthSeconds }: SynthesisStats) {
    appendActivityLog(`Synthesized ${textLength} chars: ${audioSeconds.toFixed(1)}s of audio in ${synthSeconds.toFixed(1)}s (${(audioSeconds / synthSeconds).toFixed(2)}x real time)`)
    setPerf(p => ({ count: p.count + 1, audioSeconds: p.audioSeconds + audioSeconds, synthSeconds: p.synthSeconds + synthSeconds }))
  }

  async function onUninstall() {
    if (!confirm("Are you sure you want to uninstall?")) return;
    try {
      if (synthesizer.current) {
        await synthesizer.current.dispose()
        synthesizer.current = null
      }
      await uninstall()
      setLoadState("not-installed")
    }
    catch (err) {
      reportError(err)
    }
  }

  function onSpeak(
    {utterance, voiceName, pitch, rate, volume, externalPlayback}: Record<string, unknown>,
    sender: {send(message: unknown): void}
  ) {
    if (!(
      typeof utterance == "string" &&
      typeof voiceName == "string" &&
      (typeof pitch == "number" || typeof pitch == "undefined") &&
      (typeof rate == "number" || typeof rate == "undefined") &&
      (typeof volume == "number" || typeof volume == "undefined") &&
      (typeof externalPlayback == "boolean" || typeof externalPlayback == "undefined")
    )) {
      throw new Error("Bad args")
    }
    speak({
      text: utterance,
      voiceName,
      playbackRate: rate,
      playAudio(pcmData, appendSilenceSeconds) {
        if (externalPlayback) {
          const wav = makeWav([{pcmData, appendSilenceSeconds}])
          const id = String(Math.random())
          sender.send({to: "neutts-host", type: "request", id, method: "audioPlay", args: {src: wav, rate, volume}})
          const playing = {
            completePromise: messageDispatcher.waitForResponse<void>(id),
            pause() {
              sender.send({to:"neutts-host", type: "notification", method: "audioPause"})
              return {
                resume() {
                  sender.send({to: "neutts-host", type: "notification", method: "audioResume"})
                  return playing
                }
              }
            }
          }
          return playing
        } else {
          return playAudio(pcmData, appendSilenceSeconds, pitch, rate, volume)
        }
      },
      callback(method, args) {
        sender.send({to: "neutts-host", type: "notification", method, args})
      }
    })
  }

  function onSynthesize(
    {text, voiceName, pitch}: Record<string, unknown>,
    sender: {send(message: unknown): void}
  ) {
    if (!(
      typeof text == "string" &&
      typeof voiceName == "string" &&
      (typeof pitch == "number" || typeof pitch == "undefined")
    )) {
      throw new Error("Bad args")
    }
    const chunks = [] as Array<{pcmData: PcmData, appendSilenceSeconds: number}>
    speak({
      text,
      voiceName,
      playAudio(pcmData, appendSilenceSeconds) {
        chunks.push({pcmData, appendSilenceSeconds})
        const playing = {
          completePromise: Promise.resolve(),
          pause: () => ({resume: () => playing})
        }
        return playing
      },
      callback(method, args) {
        if (method == "onEnd") args = {...args, audioBlob: makeWav(chunks)}
        sender.send({to: "neutts-host", type: "notification", method, args})
      }
    })
  }

  function speak({text, voiceName, playbackRate, playAudio, callback}: {
    text: string,
    voiceName: string,
    playbackRate?: number,
    playAudio: PlayAudio,
    callback(method: string, args?: Record<string, unknown>): void
  }) {
    if (installing.current) throw new Error('Model installation in progress')
    if (loadState == null) throw new Error('Service not yet available')
    switch (loadState) {
      case 'not-installed':
      case 'installing': throw new Error('Voices not installed')
      case 'installed': break
      case 'loading': throw new Error('Synthesizer not ready')
      case 'loaded': break
      case 'in-use': break    //will stop current speech
      default: assertNever(loadState)
    }

    const voiceId = parseAdvertisedVoiceName(voiceName)
    appendActivityLog(`Synthesizing '${text.slice(0,50).replace(/\s+/g,' ')}...' using voice ${voiceId}`)

    //create synthesizer if not yet
    if (!synthesizer.current) {
      appendActivityLog(`Initializing, please wait...`)
      synthesizer.current = createSynthesizer()
    }

    //create speech
    speech.current?.cancel()
    const thisSpeech = speech.current = makeSpeech(synthesizer.current, {voiceId, text, ...pauses, playbackRate, playAudio}, {
      onSentence(startIndex, endIndex) {
        notifyCaller("onSentence", {startIndex, endIndex})
      }
    })
    function notifyCaller(method: string, args?: Record<string, unknown>) {
      if (speech.current == thisSpeech)
        callback(method, args)
    }

    immediate(async () => {
      try {
        //wait synthesizer ready
        if ((loadState satisfies 'installed'|'loaded'|'in-use') == 'installed') {
          setLoadState("loading")
          try {
            await synthesizer.current!.readyPromise
            setLoadState("loaded")
          }
          catch (err) {
            synthesizer.current = null
            setLoadState('installed')
            throw err
          }
        }

        //play speech
        try {
          setLoadState('in-use')
          //the first use of a voice downloads it if needed; hold off onStart
          //until it's done so the caller's progress indicator covers it
          await synthesizer.current!.prepareVoice(voiceId)
          if (speech.current != thisSpeech) return
          notifyCaller("onStart", {sentenceStartIndicies: thisSpeech.sentenceStartIndicies})
          await thisSpeech.play()
          notifyCaller("onEnd")
        }
        finally {
          if (speech.current == thisSpeech)
            setLoadState('loaded')
        }
      }
      catch (err: any) {
        if (err.name != "CancellationException") {
          reportError(err)
          notifyCaller("onError", {error: err})
        }
      }
      finally {
        if (speech.current == thisSpeech)
          speech.current = null
      }
    })
  }

  function onPause() {
    speech.current?.pause()
  }

  function onResume() {
    speech.current?.resume()
  }

  function onStop() {
    speech.current?.cancel()
  }

  function onForward() {
    speech.current?.forward()
  }

  function onRewind() {
    speech.current?.rewind()
  }

  function onSeek({index}: Record<string, unknown>) {
    if (typeof index != "number") throw new Error("Bad args")
    speech.current?.seek(index)
  }

  function onAddDonatedVoice(id: string) {
    try {
      const next = loadAddedVoiceIds()
      if (!next.includes(id)) next.push(id)
      saveAddedVoiceIds(next)
      setAddedVoiceIds(next)
    } catch (err) {
      reportError(new Error(`Could not save the added voice: ${err}`))
    }
  }

  function onRemoveDonatedVoice(id: string) {
    try {
      const next = loadAddedVoiceIds().filter(x => x != id)
      saveAddedVoiceIds(next)
      setAddedVoiceIds(next)
    } catch (err) {
      reportError(new Error(`Could not remove the saved voice: ${err}`))
    }
  }

  function onTestSpeak(event: React.MouseEvent<HTMLButtonElement>) {
    const form = (event.target as HTMLButtonElement).form
    if (form?.text.value && form.voice.value) {
      if (test.downloadUrl) {
        URL.revokeObjectURL(test.downloadUrl)
      }
      testUpdater(draft => {
        draft.downloadUrl = null
        draft.current = {type: "speaking"}
      })
      try {
        onSpeak({utterance: form.text.value, voiceName: form.voice.value}, {
          send({method, args}: {method: string, args?: Record<string, unknown>}) {
            console.log(method, args)
            if (method == "onEnd") {
              testUpdater(draft => {
                draft.current = null
              })
            }
          }
        })
      } catch (err) {
        reportError(err)
        testUpdater(draft => {
          draft.current = null
        })
      }
    }
  }

  function onTestSynthesize(event: React.MouseEvent<HTMLButtonElement>) {
    const form = (event.target as HTMLButtonElement).form!
    const text = form.text.value
    const voiceName = form.voice.value
    if (text && voiceName) {
      if (test.downloadUrl) {
        URL.revokeObjectURL(test.downloadUrl)
      }
      testUpdater(draft => {
        draft.downloadUrl = null
        draft.current = {type: "synthesizing", percent: 0}
      })
      onSynthesize({text, voiceName}, {
        send({method, args}: {method: string, args?: Record<string, unknown>}) {
          console.log(method, args)
          if (method == "onEnd") {
            testUpdater(draft => {
              draft.current = null
              if (args?.audioBlob instanceof Blob) {
                draft.downloadUrl = URL.createObjectURL(args.audioBlob)
              }
            })
          }
          else if (method == "onSentence") {
            testUpdater(draft => {
              if (draft.current?.type == "synthesizing" && typeof args?.startIndex == "number") {
                draft.current.percent = Math.round(100 * args.startIndex / text.length)
              }
            })
          }
        }
      })
    }
  }

  function onStopTest() {
    onStop()
    testUpdater(draft => {
      draft.current = null
    })
  }
}


function isDonation(voice: MyVoice) {
  return voice.source == 'Unmute Voice Donation Project'
}

const addedVoicesStorageKey = 'neuttsAddedVoices'

function loadAddedVoiceIds(): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(addedVoicesStorageKey) ?? '[]')
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id == 'string') : []
  } catch { return [] }
}

function saveAddedVoiceIds(ids: readonly string[]) {
  //Let the caller report storage errors instead of pretending the selection was saved.
  localStorage.setItem(addedVoicesStorageKey, JSON.stringify(ids))
}

function renderVoiceTable(voices: readonly MyVoice[], action?: (voice: MyVoice) => React.ReactNode) {
  return (
    <div className="table-responsive">
      <table className="table table-bordered">
        <thead className="table-light">
          <tr>
            <th>Voice</th>
            <th>Language</th>
            <th>Source</th>
          </tr>
        </thead>
        <tbody>
        {voices.map(voice =>
          <tr key={voice.id}>
            <td>
              <span className="me-1">{voice.label}</span>
              {voice.sample && <span className="link" onClick={() => sampler.play(voice)}>sample</span>}
              {action?.(voice)}
            </td>
            <td>{languageName(voice.lang)}</td>
            <td className="align-top">
              <a target="_blank" href={voice.sourceUrl}>{voice.source}</a>
              <span className="ms-1">({voice.license})</span>
            </td>
          </tr>
        )}
        </tbody>
      </table>
    </div>
  )
}

function languageName(lang: string) {
  try {
    return new Intl.DisplayNames(['en'], { type: 'language' }).of(lang) ?? lang
  } catch { return lang }
}


//pause settings persist in localStorage, which may be unavailable
function loadPauses() {
  const defaults = {
    sentenceSilenceSeconds: config.sentenceSilenceSeconds,
    paragraphSilenceSeconds: config.paragraphSilenceSeconds,
  }
  try {
    const saved = JSON.parse(localStorage.getItem('pauses') ?? 'null')
    if (saved && typeof saved.sentenceSilenceSeconds == 'number' && typeof saved.paragraphSilenceSeconds == 'number')
      return {sentenceSilenceSeconds: saved.sentenceSilenceSeconds, paragraphSilenceSeconds: saved.paragraphSilenceSeconds}
  }
  catch {}
  return defaults
}

function savePauses(pauses: ReturnType<typeof loadPauses>) {
  try {
    localStorage.setItem('pauses', JSON.stringify(pauses))
  }
  catch {}
}
