const appVer = '5'
const neuttsVer = '1'

export default {
  appVer,
  appCacheKey: `app-${appVer}`,

  neuttsCacheKey: `neutts-${neuttsVer}`,
  //NeuTTS Mini 1 weights (Neuphonic, NeuTTS Open License 1.1), text data and voices,
  //pinned to a commit so cached files stay consistent
  repoPath: 'https://huggingface.co/ken107/neutts-mini-1/resolve/287fb3dedb86d73a9668d99baf4272de333a30a9',
  //samples are re-rendered without touching the model, so they have their own pin (moving repoPath makes installed copies download again)
  samplesRepoPath: 'https://huggingface.co/ken107/neutts-mini-1/resolve/69092a8bada4d5fcf1298e69050462b5c96a3f95',

  installables: [
    'neutts-backbone-q8_0.gguf',
    'neutts-decoder-q8_0.gguf',
  ],
  //the text front-end's data, written beside the model files in the engine's file system
  dataFiles: [
    'base/acronyms.txt',
    'english/acronyms.txt',
    'french/acronyms.txt',
    'german/acronyms.txt',
    'spanish/acronyms.txt',
    'portuguese/acronyms.txt',
    'korean/acronyms.txt',
  ],
  //the Chinese front-end's dictionary, fetched the first time a Chinese voice is used
  chineseDataFile: 'zh_g2p.bin',

  //prefetch keeps this much playback (in seconds of listening time) synthesized ahead, and at least the next sentence
  prefetch: {
    minLeadSeconds: 6,
    maxLeadSeconds: 30,
    //the lead must cover this many times the expected time to synthesize the next sentence
    safety: 2,
    //seconds of audio per character before a voice has been measured
    defaultSecondsPerChar: 0.065,
    cjkSecondsPerChar: 0.2,
  },

  //at most this many threads; more don't help on the machines tested
  maxThreads: 4,

  //defaults for the pause settings in the Options section
  paragraphSilenceSeconds: 1.05,
  sentenceSilenceSeconds: .5,

  testSpeech: "It is a period of civil war. Rebel spaceships, striking from a hidden base, have won their first victory against the evil Galactic Empire. During the battle, Rebel spies managed to steal secret plans to the Empire's ultimate weapon, the DEATH STAR, an armored space station with enough power to destroy an entire planet. Pursued by the Empire's sinister agents, Princess Leia races home aboard her starship, custodian of the stolen plans that can save her people and restore freedom to the galaxy...",
}
