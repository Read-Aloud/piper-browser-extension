import * as rxjs from "rxjs"
import config from "./config"
import { Estimator, makeSynthesizer } from "./synthesizer"
import { PcmData, PlayAudio } from "./types"
import { lazy, wait } from "./utils"

interface SpeakOptions {
  readonly text: string,
  readonly voiceId: string
  readonly sentenceSilenceSeconds: number
  readonly paragraphSilenceSeconds: number
  //speed the audio is played at, so prefetch can count listening time
  readonly playbackRate?: number
  playAudio: PlayAudio
}

type Synthesizer = ReturnType<typeof makeSynthesizer>

interface Sentence {
  readonly text: string
  readonly startIndex: number
  readonly endIndex: number
  readonly silenceSeconds: number
  getPcmData(): Promise<PcmData>
}

type PlaybackState = rxjs.Observable<"paused"|"resumed">

interface Playing {
  readonly completePromise: Promise<void|boolean>
  pause(): void
  resume(): void
  cancel(): void
  isPaused(): boolean
}


export function makeSpeech(
  synth: Synthesizer,
  opts: SpeakOptions,
  callbacks: {
    onSentence(startIndex: number, endIndex: number): void
  }
) {
  const sentences = makeSentences(synth, opts)
  const playlist = makePlaylist(sentences, opts, synth.estimator, callbacks)
  const control = new rxjs.Subject<"pause"|"resume"|"next"|"forward"|"rewind"|number>()
  return {
    sentenceStartIndicies: sentences.map(sentence => sentence.startIndex),
    play: lazy(() => new Promise<void>((fulfill, reject) => {
      control
        .pipe(
          rxjs.startWith("next" as const),
          rxjs.scan((current: Playing, cmd) => {
            switch (cmd) {
              case "pause": current.pause(); return current
              case "resume": current.resume(); return current
              case "next": return playlist.next()
              case "forward": return playlist.forward(current.isPaused()) ?? current
              case "rewind": return playlist.rewind(current.isPaused()) ?? current
              default: return playlist.seek(cmd, current.isPaused()) ?? current
            }
          }, null!),
          rxjs.distinctUntilChanged(),
          rxjs.switchMap(current => {
            return rxjs.from(current.completePromise)
              .pipe(
                rxjs.finalize(() => current.cancel())
              )
          })
        )
        .subscribe({
          next(isDone) {
            if (isDone) control.complete()
            else control.next("next")
          },
          complete: fulfill,
          error: reject
        })
    })),
    pause() {
      control.next("pause")
    },
    resume() {
      control.next("resume")
    },
    cancel() {
      control.error({name: "CancellationException", message: "Playback cancelled"})
    },
    forward() {
      control.next("forward")
    },
    rewind() {
      control.next("rewind")
    },
    seek(index: number) {
      control.next(index)
    }
  }
}


function makePlaylist(
  sentences: Sentence[],
  opts: SpeakOptions,
  estimator: Estimator,
  callbacks: {
    onSentence(startIndex: number, endIndex: number): void
  }
) {
  let sentenceIndex = -1

  return {
    next(): Playing {
      return makePlaying(async playbackState => {
        if (sentenceIndex + 1 < sentences.length) {
          //advance to next sentence
          sentenceIndex++
          callbacks.onSentence(sentences[sentenceIndex].startIndex, sentences[sentenceIndex].endIndex)
          await playSentence(opts, estimator, sentences, sentenceIndex, playbackState)
        }
        else {
          //end of playlist
          return true
        }
      })
    },

    forward(isPaused: boolean): Playing|undefined {
      if (sentenceIndex + 1 < sentences.length) {
        return makePlaying(async playbackState => {
          //advance to next sentence
          sentenceIndex++
          callbacks.onSentence(sentences[sentenceIndex].startIndex, sentences[sentenceIndex].endIndex)
          await new Promise<void>(f => setTimeout(f, 750))
          await wait(playbackState, "resumed")
          await playSentence(opts, estimator, sentences, sentenceIndex, playbackState)
        }, isPaused)
      }
    },

    rewind(isPaused: boolean): Playing|undefined {
      if (sentenceIndex > 0) {
        return makePlaying(async playbackState => {
          //rewind to previous sentence
          sentenceIndex--
          callbacks.onSentence(sentences[sentenceIndex].startIndex, sentences[sentenceIndex].endIndex)
          await new Promise<void>(f => setTimeout(f, 750))
          await wait(playbackState, "resumed")
          await playSentence(opts, estimator, sentences, sentenceIndex, playbackState)
        }, isPaused)
      }
    },

    seek(index: number, isPaused: boolean): Playing|undefined {
      if (index >= 0 && index < sentences.length) {
        return makePlaying(async playbackState => {
          sentenceIndex = index
          callbacks.onSentence(sentences[sentenceIndex].startIndex, sentences[sentenceIndex].endIndex)
          await playSentence(opts, estimator, sentences, sentenceIndex, playbackState)
        }, isPaused)
      }
    }
  }
}


function makeSentences(
  synth: Synthesizer,
  opts: SpeakOptions
) {
  /**
   * Hebrew       ׃
   * East Asian   。．
   * Burmese      ။
   * Tibetan      །
   * Arabic       ۔؟
   * Dravidian    ।॥
   */
  const tokens = opts.text.split(/([.?!۔؟]\s+|[\n׃。．။།।॥]\s*)/)

  const sentences = []
  for (let i = 0; i < tokens.length; i += 2) {
    if (/\b(\w|[A-Z][a-z]|Dept|[Ee]tc|Gov|Inc|Ltd|Mrs|Rev|Sra|vs)\.\s+$/.test(sentences[sentences.length-1]))
      sentences[sentences.length-1] += tokens[i] + (tokens[i+1] ?? '')
    else
      sentences.push(tokens[i] + (tokens[i+1] ?? ''))
  }

  const indices = [0]
  for (let i = 0; i < sentences.length; i++)
    indices.push(indices[i] + sentences[i].length)

  return sentences.map<Sentence>((text, i) => {
    return {
      text,
      startIndex: indices[i],
      endIndex: indices[i+1],
      silenceSeconds: /\n\s*$/.test(text) ? opts.paragraphSilenceSeconds : opts.sentenceSilenceSeconds,
      getPcmData: lazy(() => synth.synthesize(text, opts.voiceId))
    }
  })
}


function makePlaying(
  synthesizeAndPlay: (playbackState: PlaybackState) => Promise<void|boolean>,
  isPaused = false
): Playing {
  const playbackState = new rxjs.BehaviorSubject<"paused"|"resumed">(isPaused ? "paused" : "resumed")
  return {
    completePromise: synthesizeAndPlay(playbackState.asObservable()),
    pause() {
      playbackState.next("paused")
    },
    resume() {
      playbackState.next("resumed")
    },
    cancel() {
      playbackState.error({name: "CancellationException", message: "Playback cancelled"})
    },
    isPaused() {
      return playbackState.getValue() == "paused"
    }
  }
}


async function playSentence(
  opts: SpeakOptions,
  estimator: Estimator,
  sentences: Sentence[],
  sentenceIndex: number,
  playbackState: PlaybackState,
) {
  prefetch(opts, estimator, sentences, sentenceIndex, playbackState)
    .catch(err => err.name != "CancellationException" && console.error(err))

  const pcmData = await sentences[sentenceIndex].getPcmData()
  await wait(playbackState, "resumed")

  let playing = opts.playAudio(pcmData, sentences[sentenceIndex].silenceSeconds)
  try {
    while (await Promise.race([wait(playbackState, "paused"), playing.completePromise]) == "paused") {
      const paused = playing.pause()
      await wait(playbackState, "resumed")
      playing = paused.resume()
    }
  }
  finally {
    playing.pause()
  }
}


//Refills at each sentence boundary: keeps synthesizing ahead while the listening time already synthesized
//(this sentence included) is shorter than needed to synthesize the next one with a margin, within a floor and a cap.
//Listening time is (audio + pause) / playback rate, so faster playback prefetches more audio.
async function prefetch(
  opts: SpeakOptions,
  estimator: Estimator,
  sentences: Sentence[],
  sentenceIndex: number,
  playbackState: PlaybackState
) {
  const rate = opts.playbackRate && opts.playbackRate > 0 ? opts.playbackRate : 1
  const listeningSeconds = (sentence: Sentence, pcmData: PcmData) =>
    (pcmData.samples.length / pcmData.numChannels / pcmData.sampleRate + sentence.silenceSeconds) / rate
  const { minLeadSeconds, maxLeadSeconds, safety } = config.prefetch

  //wait until the current sentence has been synthesized before prefetching
  let lead = listeningSeconds(sentences[sentenceIndex], await sentences[sentenceIndex].getPcmData())
  await wait(playbackState, "resumed")

  for (let i = sentenceIndex + 1; i < sentences.length; i++) {
    //always the next sentence; further ones while the lead is short
    if (i > sentenceIndex + 1) {
      const nextAudioSeconds = sentences[i].text.length * estimator.secondsPerChar(opts.voiceId)
      const target = Math.min(maxLeadSeconds, Math.max(minLeadSeconds, safety * estimator.rtf() * nextAudioSeconds))
      if (lead >= target) break
    }
    lead += listeningSeconds(sentences[i], await sentences[i].getPcmData())
    await wait(playbackState, "resumed")
  }
}
