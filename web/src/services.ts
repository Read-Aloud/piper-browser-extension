import { Message, makeDispatcher } from "@lsdsoftware/message-dispatcher"
import config from "./config"
import { MyVoice } from "./types"
import { immediate } from "./utils"


export async function isInstalled(): Promise<boolean> {
  const cache = await caches.open(config.neuttsCacheKey)
  for (const file of config.installables) {
    if (!await cache.match(`${config.repoPath}/${file}`)) return false
  }
  return true
}


export async function uninstall(): Promise<void> {
  await caches.delete(config.neuttsCacheKey)
}


//the curated voice list, maps voice ids to their .mtv files and transcripts
const voiceRegistry = new Map<string, MyVoice>()

export function getVoice(voiceId: string) {
  const voice = voiceRegistry.get(voiceId)
  if (!voice) throw new Error(`Unknown voice: ${voiceId}`)
  return voice
}

//the voice list is hosted next to the page, so it can be edited without a rebuild
export async function loadVoiceList(): Promise<MyVoice[]> {
  //revalidate, the host serves it with a long max-age
  const res = await fetch('voices.json', { cache: 'no-cache' })
  if (!res.ok) throw new Error(`Failed to load voices.json (${res.status})`)
  const { voices } = await res.json() as { voices: MyVoice[] }
  for (const voice of voices) voiceRegistry.set(voice.id, voice)
  return voices
}

export function sampleUrl(voice: MyVoice) {
  return voice.sample ? `${config.samplesRepoPath}/${voice.sample}` : null
}


export function advertiseVoices(voiceList: readonly MyVoice[]) {
  (parent ?? opener)?.postMessage(<Message>{
    type: "notification",
    to: "neutts-host",
    method: "advertiseVoices",
    args: {
      voices: voiceList.map(voice => ({
        voiceName: `NeuTTS ${voice.id}`,
        lang: voice.lang,
        eventTypes: ["start", "sentence", "end", "error"]
      }))
    }
  }, "*")
}


export function parseAdvertisedVoiceName(name: string): string {
  const [_, voiceId] = name.split(" ")
  return voiceId
}


export const sampler = immediate(() => {
  const audio = new Audio()
  audio.crossOrigin = "anonymous"
  audio.autoplay = true
  return {
    play(voice: MyVoice) {
      const url = sampleUrl(voice)
      if (url) audio.src = url
    },
    stop() {
      audio.pause()
    }
  }
})


export const messageDispatcher = immediate(() => {
  const dispatcher = makeDispatcher<{send(msg: unknown): void}>("neutts-service", {})
  addEventListener("message", event => {
    const send = (msg: unknown) => event.source!.postMessage(msg, {targetOrigin: event.origin})
    dispatcher.dispatch(event.data, {send}, send)
  })
  return dispatcher
})


/**
 * Waits until the Service Worker is active AND controlling the page.
 * This ensures that any fetch() request made after this promise resolves
 * will be intercepted by the Service Worker.
 */
export async function ensureServiceWorkerIsControlling(): Promise<ServiceWorkerRegistration> {
  // 1. First, wait for the Service Worker to be 'active' (ready).
  const registration = await navigator.serviceWorker.ready;

  // 2. Check if the Service Worker is already controlling this page.
  // On a reload, this will likely be true immediately.
  if (navigator.serviceWorker.controller) {
    return registration;
  }

  // 3. If it is active but not yet controlling, we must wait for the 'controllerchange' event,
  // which fires when clients.claim() finishes executing in the Service Worker. That happens on
  // its own on first load (the SW claims on activate), but a hard reload (Shift+Reload) bypasses
  // an already-active SW, so we ask it to claim us.
  return new Promise((resolve) => {
    const onControllerChange = () => {
      navigator.serviceWorker.removeEventListener('controllerchange', onControllerChange);
      resolve(registration);
    };
    navigator.serviceWorker.addEventListener('controllerchange', onControllerChange);
    registration.active?.postMessage({ type: 'claim' });
  });
}
