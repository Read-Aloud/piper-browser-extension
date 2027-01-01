export interface MyVoice {
  readonly id: string
  readonly label: string
  //ISO 639-1 language of the voice's recording, also the language its text is read in
  readonly lang: string
  //path of the .mtv file, relative to the repo
  readonly file: string
  //transcript of the recording the voice was made from, needed to open it
  readonly transcript: string
  //path of a synthesized sample, relative to the repo
  readonly sample?: string
  readonly license: string
  readonly source: string
  readonly sourceUrl: string
}

export type LoadState = "not-installed"|"installing"|"installed"|"loading"|"loaded"|"in-use"

export interface PcmData {
  readonly samples: Float32Array
  readonly sampleRate: number
  readonly numChannels: number
}

export interface PlayAudio {
  (pcmData: PcmData, appendSilenceSeconds: number): AudioPlaying
}

interface AudioPlaying {
  readonly completePromise: Promise<void>
  pause(): {
    resume(): AudioPlaying
  }
}
